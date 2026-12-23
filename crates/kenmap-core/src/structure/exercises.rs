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

/// One statement of a block.
pub struct Step {
    pub range: Range<usize>,
    pub link: Link,
}

/// What ties a statement to the next one in its block, the weakest first.
/// This is a hint for choosing statements, not a proof: only a run of the
/// project's test shows that their order matters.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Link {
    /// The next one mentions nothing that this one sets or changes.
    None,
    /// The next one mentions something that this one changes, as in
    /// `rows.append(row)`. Two such changes can often trade places.
    Changes,
    /// The next one mentions a name that this one gives a value, as in
    /// `rows = []`. Moved up, it would run without that value.
    Sets,
}

/// The blocks of statements in one function: its body, then the blocks inside
/// its branches, loops and callbacks. A function declared inside it is an
/// exercise of its own, so its blocks are left out. Links are looked up only
/// between statements of up to `longest` bytes, which bounds the work on
/// deeply nested input.
pub fn blocks(
    file: &FileEntry,
    source: &str,
    function: &Range<usize>,
    longest: usize,
) -> Vec<Vec<Step>> {
    let mut blocks = Vec::new();
    // Where the last function declared inside this one ends. A function is
    // visited before everything in it.
    let mut inner_end = function.start;
    visit(file, source, |node| {
        let range = node.byte_range();
        if range.start < inner_end || range.end > function.end {
            return;
        }
        if range != *function
            && symbol(node, source).is_some_and(|s| matches!(s.kind, "function" | "method"))
        {
            inner_end = range.end;
            return;
        }
        if !matches!(node.kind(), "block" | "statement_block") {
            return;
        }
        let statements: Vec<Node<'_>> = node
            .named_children(&mut node.walk())
            .filter(|statement| !statement.is_extra())
            .collect();
        let link = |i: usize| {
            let (this, Some(next)) = (statements[i], statements.get(i + 1)) else {
                return Link::None;
            };
            if this.byte_range().len() > longest || next.byte_range().len() > longest {
                return Link::None;
            }
            names_set(this, source)
                .into_iter()
                .filter(|(name, _)| mentions(text(*next, source), name))
                .map(|(_, link)| link)
                .max()
                .unwrap_or(Link::None)
        };
        blocks.push(
            statements
                .iter()
                .enumerate()
                .map(|(i, statement)| Step {
                    range: statement.byte_range(),
                    link: link(i),
                })
                .collect(),
        );
    });
    blocks
}

/// The names a statement gives a value, in its assignments, imports and
/// definitions, and those whose value it changes: with `+=`, through
/// `row[key] = value`, or by calling a method only for its effect. JavaScript
/// runs a function declaration before the statements around it, wherever it
/// stands, so that sets nothing the next statement has to wait for.
fn names_set<'a>(statement: Node<'_>, source: &'a str) -> Vec<(&'a str, Link)> {
    let mut names = Vec::new();
    // Functions handed to a call, as in `rows.forEach((row) => …)`, most
    // likely run at once. Any other is only defined here, and what is inside
    // it runs later, if at all.
    let mut handed_over = Vec::new();
    let mut later_end = 0;
    walk(statement, |node| {
        if node.start_byte() < later_end {
            return false;
        }
        match node.kind() {
            "arguments" => {
                handed_over.extend(node.named_children(&mut node.walk()).map(|a| a.id()));
            }
            "function_definition"
            | "class_definition"
            | "function_declaration"
            | "generator_function_declaration"
            | "method_definition"
            | "arrow_function"
            | "function_expression"
            | "generator_function"
                if !handed_over.contains(&node.id()) =>
            {
                later_end = node.end_byte();
            }
            _ => {}
        }
        let targets: Vec<Node<'_>> = match node.kind() {
            "assignment"
            | "augmented_assignment"
            | "for_statement"
            | "assignment_expression"
            | "augmented_assignment_expression"
            | "for_in_statement" => node.child_by_field_name("left").into_iter().collect(),
            "variable_declarator"
            | "named_expression"
            | "function_definition"
            | "class_definition"
            | "class_declaration"
            | "import_statement"
            | "import_from_statement" => node
                .children_by_field_name("name", &mut node.walk())
                .collect(),
            "lexical_declaration" if node != statement => node
                .named_children(&mut node.walk())
                .filter_map(|declared| declared.child_by_field_name("name"))
                .collect(),
            "as_pattern" => node.child_by_field_name("alias").into_iter().collect(),
            "update_expression" => node.child_by_field_name("argument").into_iter().collect(),
            "expression_statement" => node
                .named_child(0)
                .and_then(|call| call.child_by_field_name("function"))
                .and_then(|method| method.child_by_field_name("object"))
                .into_iter()
                .collect(),
            _ => return false,
        };
        let link = match node.kind() {
            // Only the statement itself uses these: the variable of a loop or
            // a `with`, and a `let` inside a branch. If the next statement
            // has the same name, it gives it a value of its own.
            "for_statement" | "for_in_statement" | "as_pattern" | "lexical_declaration" => {
                Link::None
            }
            "augmented_assignment"
            | "augmented_assignment_expression"
            | "update_expression"
            | "expression_statement" => Link::Changes,
            _ => Link::Sets,
        };
        let mut targets: Vec<_> = targets.into_iter().map(|target| (target, link)).collect();
        while let Some((target, link)) = targets.pop() {
            match target.kind() {
                "identifier"
                | "shorthand_property_identifier_pattern"
                | "attribute"
                | "member_expression" => names.push((text(target, source), link)),
                // `row[key] = value` changes `row`.
                "subscript" | "subscript_expression" => {
                    targets.extend(target.named_child(0).map(|row| (row, Link::Changes)));
                }
                _ => targets.extend(
                    target
                        .named_children(&mut target.walk())
                        .map(|part| (part, link)),
                ),
            }
        }
        false
    });
    let own: Vec<_> = names
        .iter()
        .filter(|(_, link)| *link == Link::None)
        .map(|(name, _)| *name)
        .collect();
    names.retain(|(name, _)| !own.contains(name));
    names
}

/// Whether the code contains this name as a whole word, and not as a property
/// of something else.
fn mentions(code: &str, name: &str) -> bool {
    let part = |c: char| c.is_alphanumeric() || matches!(c, '_' | '$');
    !name.is_empty()
        && code.match_indices(name).any(|(at, _)| {
            let before = &code[..at];
            !before.ends_with(part)
                && (!before.ends_with('.') || before.ends_with("..."))
                && !code[at + name.len()..].starts_with(part)
        })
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
    fn a_link_says_how_a_statement_leads_to_the_next() {
        use Link::{Changes, None, Sets};
        let first_link = |language, path: &str, text: &str| {
            let file = input(language, path, text);
            let function = callables(&file, text).swap_remove(0).declaration;
            let body = blocks(&file, text, &function, 1400).swap_remove(0);
            assert_eq!(body.len(), 2, "{text}");
            assert_eq!(body[1].link, None, "nothing follows the last statement");
            body[0].link
        };
        for (first, second, link) in [
            ("row = read()", "return row", Sets),
            ("row: Row = read()", "return row", Sets),
            ("row = read()", "return rows", None),
            ("row = read()", "return other.row", None),
            ("a, (b, *c) = read()", "return c", Sets),
            ("total += 1", "return total", Changes),
            ("rows[key] = 1", "return rows", Changes),
            ("rows[key] = 1", "return key", None),
            ("self.total = 1", "return self.total", Sets),
            ("self.total = 1", "return self.count", None),
            ("rows.append(1)", "return rows", Changes),
            ("print(rows)", "return rows", None),
            ("if ready:\n        row = 1", "return row", Sets),
            (
                "for row in read():\n        rows.add(row)",
                "return rows",
                Changes,
            ),
            // One name it gives a value outweighs another that it changes.
            (
                "if ready:\n        rows.add(1)\n        row = 1",
                "return rows, row",
                Sets,
            ),
            // Each of these has its own `row`, so they can trade places.
            (
                "for row in rows:\n        row.save()",
                "for row in others:\n        row.save()",
                None,
            ),
            (
                "with rows.next() as row:\n        print(row)",
                "with others.next() as row:\n        print(row)",
                None,
            ),
            (
                "with open(path) as f:\n        text = f.read()",
                "return text",
                Sets,
            ),
            ("from json import loads as parse", "return parse(row)", Sets),
            ("import json", "return json.loads(row)", Sets),
            ("if (row := read()):\n        pass", "return row", Sets),
            ("def load():\n        pass", "return load()", Sets),
            ("def load():\n        row = 1", "return row", None),
            ("class Row:\n        size = 1", "return Row()", Sets),
            ("class Row:\n        size = 1", "return size", None),
        ] {
            let text = format!("def f():\n    {first}\n    {second}\n");
            let found = first_link("Python", "a.py", &text);
            assert_eq!(found, link, "{first} / {second}");
        }
        for (first, second, link) in [
            ("const row: Row = read();", "return row;", Sets),
            ("const row = read();", "return [...row];", Sets),
            ("const row = read();", "return $row;", None),
            ("const row = read();", "return { row };", Sets),
            ("const { a, b: [c], ...rest } = read();", "return c;", Sets),
            (
                "const { a, b: [c], ...rest } = read();",
                "return rest;",
                Sets,
            ),
            ("let i = 0, j = 1;", "return j;", Sets),
            ("i++;", "return i;", Changes),
            ("this.total = 1;", "return this.total;", Sets),
            ("rows[key] ??= 1;", "return rows;", Changes),
            (
                "for (const row of read()) out.push(row);",
                "return out;",
                Changes,
            ),
            ("const load = () => 1;", "return load();", Sets),
            // JavaScript runs this declaration first, wherever it stands.
            ("function load() {}", "return load();", None),
            // Each loop and each branch has its own `i` or `row`.
            (
                "for (let i = 0; i < 2; i++) go(i);",
                "for (let i = 0; i < 9; i++) stop(i);",
                None,
            ),
            (
                "for (const row of rows) row.save();",
                "for (const row of others) row.save();",
                None,
            ),
            (
                "if (a) { const row = read(); log(row); }",
                "if (b) { const row = read(); log(row); }",
                None,
            ),
            ("if (a) { row = read(); }", "return row;", Sets),
            // A callback runs with the call it is handed to, but a function
            // that is only defined here runs later.
            (
                "rows.forEach((row) => { total += row; });",
                "return total;",
                Changes,
            ),
            ("const reset = () => { total = 0; };", "return total;", None),
            ("function reset() { total = 0; }", "return total;", None),
            ("console.log(row);", "return row;", None),
        ] {
            let text = format!("function f() {{\n  {first}\n  {second}\n}}\n");
            let found = first_link("TypeScript", "a.ts", &text);
            assert_eq!(found, link, "{first} / {second}");
        }
    }

    #[test]
    fn blocks_are_those_of_one_function_outermost_first() {
        let found = |file: &FileEntry, text: &str, name: &str, longest| -> Vec<Vec<String>> {
            let function = callables(file, text)
                .into_iter()
                .find(|f| f.symbol.name == name)
                .expect("the function");
            blocks(file, text, &function.declaration, longest)
                .iter()
                .map(|block| {
                    let show = |s: &Step| format!("{:?}: {}", s.link, &text[s.range.clone()]);
                    block.iter().map(show).collect()
                })
                .collect()
        };
        let text = "def other():\n    a = 1\n\ndef f(rows):\n    out = []\n    for row in rows:\n        # why\n        row = row + 1\n        out.append(row)\n    return out\n";
        let file = input("Python", "a.py", text);
        assert_eq!(
            found(&file, text, "f", 1400),
            [
                vec![
                    "Sets: out = []",
                    "Changes: for row in rows:\n        # why\n        row = row + 1\n        out.append(row)",
                    "None: return out",
                ],
                vec!["Sets: row = row + 1", "None: out.append(row)"],
            ]
        );
        // Longer statements are listed but not searched for names.
        let short = found(&file, text, "f", 7);
        assert!(short.iter().flatten().all(|step| step.starts_with("None")));

        // A named function is an exercise of its own, wherever it stands. Its
        // statements would otherwise be asked, and graded, twice in one day.
        let text = "def f(rows):\n    def g(row):\n        n = row + 1\n        return n\n    if rows:\n        kept = g(rows)\n        return kept\n";
        let file = input("Python", "a.py", text);
        assert_eq!(
            found(&file, text, "f", 1400)[1..],
            [vec!["Sets: kept = g(rows)", "None: return kept"]]
        );
        assert_eq!(
            found(&file, text, "g", 1400),
            [vec!["Sets: n = row + 1", "None: return n"]]
        );
        // One without a name can only be practised as part of the whole.
        let text = "const f = (rows) => {\n  const g = (row) => {\n    return row;\n  };\n  return rows.map((row) => {\n    const n = g(row);\n    return n;\n  });\n};\n";
        let file = input("TypeScript", "a.ts", text);
        assert_eq!(
            found(&file, text, "f", 1400)[1..],
            [vec!["Sets: const n = g(row);", "None: return n;"]]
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
