//! Syntactic locations used to prepare and grade a code-reading exercise.
use super::parse::{Grammar, field, symbol, text, unquote};
use super::{MAX_PARSE_BYTES, Symbol};
use crate::files::FileEntry;
#[path = "observations.rs"]
mod observations;
use std::ops::Range;
use tree_sitter::{Node, Parser};

pub struct Callable {
    pub symbol: Symbol,
    pub declaration: Range<usize>,
    pub statements: Vec<Range<usize>>,
    pub expression_body: bool,
    /// Python tests ordinarily instantiate the class instead of calling __init__ by name.
    pub constructor_class: Option<String>,
}

pub struct TestCase {
    pub name: String,
    pub qualified_name: String,
    pub jest_name: String,
    pub extent: Range<usize>,
    pub expectations: Vec<Expectation>,
    /// Every value the test compares a result with, including results of
    /// other functions.
    pub compared: Vec<Expectation>,
    pub calls_local_caller: bool,
}

pub struct Expectation {
    pub assertion: Range<usize>,
    pub expected: Range<usize>,
    pub observed_names: Vec<String>,
}

/// Walk iteratively so arbitrarily nested repository input does not consume
/// the Rust stack. Positions are byte offsets in the exact supplied blob.
fn visit(file: &FileEntry, source: &str, mut use_node: impl FnMut(Node<'_>)) {
    if source.len() > MAX_PARSE_BYTES as usize {
        return;
    }
    let Some(grammar) = Grammar::for_file(file) else {
        return;
    };
    let mut parser = Parser::new();
    if parser.set_language(&grammar.language()).is_err() {
        return;
    }
    let Some(tree) = parser.parse(source, None) else {
        return;
    };
    walk(tree.root_node(), |node| {
        use_node(node);
        false
    });
}

fn walk(root: Node<'_>, mut matches: impl FnMut(Node<'_>) -> bool) -> bool {
    let mut cursor = root.walk();
    loop {
        if matches(cursor.node()) {
            return true;
        }
        if cursor.goto_first_child() {
            continue;
        }
        loop {
            if cursor.goto_next_sibling() {
                break;
            }
            if !cursor.goto_parent() {
                return false;
            }
        }
    }
}

fn callee_name<'a>(call: Node<'_>, source: &'a str) -> Option<&'a str> {
    if !matches!(call.kind(), "call" | "call_expression") {
        return None;
    }
    let callee = call.child_by_field_name("function")?;
    match callee.kind() {
        "identifier" => Some(text(callee, source)),
        "attribute" => field(callee, "attribute", source),
        "member_expression" => field(callee, "property", source),
        _ => None,
    }
}

/// A local wrapper is a search hint. Only a later instrumented test run can
/// prove that a specific receiver and branch actually reach the chosen body.
pub fn local_callers(file: &FileEntry, source: &str, target: &str) -> Vec<String> {
    let mut names = Vec::new();
    visit(file, source, |node| {
        if names.len() >= 4 || callee_name(node, source) != Some(target) {
            return;
        }
        let callee = node
            .child_by_field_name("function")
            .expect("call with callee");
        if let Some(receiver) = callee.child_by_field_name("object")
            && !matches!(text(receiver, source), "self" | "this" | "cls")
        {
            return;
        }
        let mut owner = node.parent();
        while let Some(parent) = owner {
            if let Some(s) = symbol(parent, source)
                && matches!(s.kind, "function" | "method")
            {
                if s.name != target && !names.contains(&s.name) {
                    names.push(s.name);
                }
                break;
            }
            owner = parent.parent();
        }
    });
    names
}

pub fn callables(file: &FileEntry, source: &str) -> Vec<Callable> {
    let mut result = Vec::new();
    visit(file, source, |node| {
        let Some(body) = node.child_by_field_name("body").or_else(|| {
            node.child_by_field_name("value")?
                .child_by_field_name("body")
        }) else {
            return;
        };
        let Some(symbol) = symbol(node, source) else {
            return;
        };
        if !matches!(symbol.kind, "function" | "method") || body.has_error() {
            return;
        }
        let expression_body = !matches!(body.kind(), "block" | "statement_block");
        let statements = if expression_body {
            vec![body.byte_range()]
        } else {
            body.named_children(&mut body.walk())
                .filter(|statement| !statement.is_extra())
                .map(|statement| statement.byte_range())
                .collect()
        };
        let constructor_class = if symbol.name == "__init__" && file.language == Some("Python") {
            let definition = node
                .parent()
                .filter(|p| p.kind() == "decorated_definition")
                .unwrap_or(node);
            definition
                .parent()
                .and_then(|body| body.parent())
                .filter(|class| class.kind() == "class_definition")
                .and_then(|class| field(class, "name", source))
                .map(str::to_owned)
        } else {
            None
        };
        result.push(Callable {
            constructor_class,
            symbol,
            declaration: node.byte_range(),
            statements,
            expression_body,
        });
    });
    result
}

pub fn test_cases(
    file: &FileEntry,
    source: &str,
    target: &str,
    writes_first_path: bool,
    local_callers: &[String],
) -> Vec<TestCase> {
    let mut cases = Vec::new();
    visit(file, source, |n| {
        if let Some(name) = test_name(n, source) {
            let (qualified_name, jest_name) = if n.kind() == "call_expression" {
                let Some(components) = suite_and_test(n, source, &name) else {
                    return;
                };
                (components.join(" > "), components.join(" "))
            } else {
                (name.clone(), name.clone())
            };
            cases.push(TestCase {
                name,
                qualified_name,
                jest_name,
                extent: n.byte_range(),
                expectations: observations::in_test(n, source, target, writes_first_path),
                compared: observations::compared(n, source),
                calls_local_caller: !local_callers.is_empty()
                    && walk(n, |call| {
                        callee_name(call, source)
                            .is_some_and(|name| local_callers.iter().any(|c| c == name))
                    }),
            });
        }
    });
    cases
}
fn test_name(n: Node<'_>, source: &str) -> Option<String> {
    if n.kind() == "function_definition" {
        let name = field(n, "name", source)?;
        if !name.starts_with("test_") {
            return None;
        }
        let mut owner = n.parent()?;
        if owner.kind() == "decorated_definition" {
            owner = owner.parent()?;
        }
        let class = match owner.kind() {
            "module" => None,
            "block" => {
                let class = owner.parent()?;
                if class.kind() != "class_definition" {
                    return None;
                }
                Some(field(class, "name", source)?)
            }
            _ => return None,
        };
        return Some(match class {
            Some(c) => format!("{c}::{name}"),
            None => name.to_string(),
        });
    }
    if n.kind() == "call_expression" && matches!(field(n, "function", source)?, "it" | "test") {
        let name = n.child_by_field_name("arguments")?.named_child(0)?;
        return unquote(text(name, source)).map(str::to_owned);
    }
    None
}

// Full Vitest task names omit the file and join enclosing static suites
// with " > ". A dynamically constructed suite name cannot be selected by
// source alone, so leave it for the project's own runner.
fn suite_and_test(node: Node<'_>, source: &str, name: &str) -> Option<Vec<String>> {
    let mut components = vec![name.to_owned()];
    let mut ancestor = node.parent();
    while let Some(parent) = ancestor {
        if parent.kind() == "call_expression"
            && let Some(callee) = field(parent, "function", source)
            && matches!(callee.split('.').next(), Some("describe" | "suite"))
        {
            if !matches!(callee, "describe" | "suite") {
                return None;
            }
            let title = parent.child_by_field_name("arguments")?.named_child(0)?;
            components.push(unquote(text(title, source))?.to_owned());
        }
        ancestor = parent.parent();
    }
    components.reverse();
    Some(components)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::classify::Flags;

    fn input(language: &'static str, path: &str, text: &str) -> FileEntry {
        FileEntry {
            path: path.into(),
            blob_id: String::new(),
            raw_path: None,
            bytes: text.len() as u64,
            lines: text.lines().count() as i64,
            language: Some(language),
            flags: Flags::default(),
        }
    }

    #[test]
    fn class_construction_refers_to_the_enclosing_python_initializer() {
        let text = "class Invoice:\n    def __init__(self, value):\n        self.value = value\n\nclass Credit:\n    def __init__(self):\n        pass\n\ndef __init__():\n    pass\n";
        let constructors: Vec<_> = callables(&input("Python", "billing.py", text), text)
            .into_iter()
            .map(|c| c.constructor_class)
            .collect();
        assert_eq!(
            constructors,
            [Some("Invoice".into()), Some("Credit".into()), None]
        );
    }

    #[test]
    fn predicts_only_a_result_from_the_selected_call() {
        let text = "def test_pair():\n    value = selected()\n    assert 1 == 1\n    assert value == 6\n    value = 0\n    assert value == 0\n";
        let cases = test_cases(
            &input("Python", "test_value.py", text),
            text,
            "selected",
            false,
            &[],
        );
        assert_eq!(cases.len(), 1);
        let values: Vec<_> = cases[0]
            .expectations
            .iter()
            .map(|e| &text[e.expected.clone()])
            .collect();
        assert_eq!(values, ["6"]);
    }

    #[test]
    fn requires_readback_of_the_same_output_path() {
        let text = "def test_file():\n    selected(path, 'hello')\n    assert other.read_text() == 'constant'\n    assert path.read_text() == 'hello'\n";
        let cases = test_cases(
            &input("Python", "test_write.py", text),
            text,
            "selected",
            true,
            &[],
        );
        assert_eq!(cases[0].expectations.len(), 1);
        assert_eq!(&text[cases[0].expectations[0].expected.clone()], "'hello'");
    }

    #[test]
    fn distinguishes_duplicate_titles_and_drops_unrelated_assertions() {
        let text = "describe('a', ()=>{describe('b',()=>{it('reading',()=>{selected();expect(42).toBe(42);});});});\nit('reading',()=>{const got=selected();expect(got).toEqual([3]);});";
        let cases = test_cases(
            &input("TypeScript", "value.test.ts", text),
            text,
            "selected",
            false,
            &[],
        );
        assert_eq!(cases.len(), 2);
        assert_eq!(cases[0].qualified_name, "a > b > reading");
        assert!(cases[0].expectations.is_empty());
        assert_eq!(cases[1].qualified_name, "reading");
        assert_eq!(&text[cases[1].expectations[0].expected.clone()], "[3]");
    }
}
