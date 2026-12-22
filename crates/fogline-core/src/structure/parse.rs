//! Extract small facts from grammar fields. Source slices live only while
//! indexing. Import spellings are used for resolution and never serialized.
use tree_sitter::{Language, Node, Parser};

use super::{Error, Symbol};
use crate::files::FileEntry;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Grammar {
    JavaScript,
    TypeScript,
    Tsx,
    Python,
    Go,
    Rust,
    Java,
}

impl Grammar {
    pub fn for_file(file: &FileEntry) -> Option<Self> {
        Some(match file.language? {
            "JavaScript" => Self::JavaScript,
            "TypeScript" if file.path.rsplit('.').next()?.eq_ignore_ascii_case("tsx") => Self::Tsx,
            "TypeScript" => Self::TypeScript,
            "Python" => Self::Python,
            "Go" => Self::Go,
            "Rust" => Self::Rust,
            "Java" => Self::Java,
            _ => return None,
        })
    }

    pub(super) fn language(self) -> Language {
        match self {
            Self::JavaScript => tree_sitter_javascript::LANGUAGE,
            Self::TypeScript => tree_sitter_typescript::LANGUAGE_TYPESCRIPT,
            Self::Tsx => tree_sitter_typescript::LANGUAGE_TSX,
            Self::Python => tree_sitter_python::LANGUAGE,
            Self::Go => tree_sitter_go::LANGUAGE,
            Self::Rust => tree_sitter_rust::LANGUAGE,
            Self::Java => tree_sitter_java::LANGUAGE,
        }
        .into()
    }
}

#[derive(Clone)]
pub(super) struct Request {
    pub line: usize,
    pub module: String,
    /// Python's from-list, Java's wildcard, or Rust's inline module ancestors.
    pub members: Vec<String>,
}

#[derive(Clone)]
pub(super) struct Parsed {
    pub symbols: Vec<Symbol>,
    pub imports: Vec<Request>,
    pub partial: bool,
    pub package: Option<String>,
    pub top_types: Vec<String>,
}

impl Default for Parsed {
    fn default() -> Self {
        Self {
            symbols: vec![],
            imports: vec![],
            partial: true,
            package: None,
            top_types: vec![],
        }
    }
}

pub(super) fn text<'a>(node: Node<'_>, source: &'a str) -> &'a str {
    source.get(node.byte_range()).unwrap_or("")
}

pub(super) fn field<'a>(node: Node<'_>, name: &str, source: &'a str) -> Option<&'a str> {
    Some(text(node.child_by_field_name(name)?, source))
}

pub(super) fn unquote(value: &str) -> Option<&str> {
    let first = value.chars().next()?;
    if !matches!(first, '\'' | '"' | '`') || value.len() < 2 {
        return None;
    }
    let inner = value.strip_prefix(first)?.strip_suffix(first)?;
    (!inner.contains('\\')).then_some(inner)
}

pub(super) fn parse(parser: &mut Parser, grammar: Grammar, source: &str) -> Result<Parsed, Error> {
    parser
        .set_language(&grammar.language())
        .map_err(|_| Error::Grammar)?;
    let Some(tree) = parser.parse(source, None) else {
        return Ok(Parsed::default());
    };
    let mut parsed = Parsed {
        partial: tree.root_node().has_error(),
        ..Default::default()
    };
    let mut cursor = tree.walk();
    // Inline module ranges nest. Track their names as the cursor advances,
    // so every Rust declaration doesn't have to rediscover all its parents.
    let mut modules: Vec<(usize, &str)> = Vec::new();
    loop {
        let node = cursor.node();
        if node.is_named() && !node.is_error() && !node.is_missing() {
            if let Some(symbol) = symbol(node, source) {
                if grammar == Grammar::Java && node.parent().is_some_and(|p| p.kind() == "program")
                {
                    parsed.top_types.push(symbol.name.clone());
                }
                parsed.symbols.push(symbol);
            }
            if grammar == Grammar::Rust {
                while modules
                    .last()
                    .is_some_and(|(end, _)| *end <= node.start_byte())
                {
                    modules.pop();
                }
            }
            imports(node, source, grammar, &modules, &mut parsed);
            if grammar == Grammar::Rust
                && node.kind() == "mod_item"
                && let Some(body) = node.child_by_field_name("body")
                && let Some(name) = field(node, "name", source)
            {
                modules.push((body.end_byte(), name));
            }
        }
        if cursor.goto_first_child() {
            continue;
        }
        loop {
            if cursor.goto_next_sibling() {
                break;
            }
            if !cursor.goto_parent() {
                return Ok(parsed);
            }
        }
    }
}

pub(super) fn symbol(node: Node<'_>, source: &str) -> Option<Symbol> {
    let kind = match node.kind() {
        "function_declaration"
        | "generator_function_declaration"
        | "function_definition"
        | "function_item"
        | "function_signature_item"
        | "function_signature" => "function",
        "method_declaration"
        | "method_definition"
        | "constructor_declaration"
        | "compact_constructor_declaration"
        | "annotation_type_element_declaration"
        | "method_signature"
        | "abstract_method_signature" => "method",
        "class_declaration" | "abstract_class_declaration" | "class_definition" => "class",
        "trait_item" => "trait",
        "struct_item" | "record_declaration" => "struct",
        "enum_item" | "enum_declaration" => "enum",
        "interface_declaration" | "annotation_type_declaration" => "interface",
        "type_item" | "type_alias" | "type_alias_declaration" | "type_spec" => "type",
        "macro_definition" => "macro",
        "mod_item" | "internal_module" => "module",
        "variable_declarator"
            if node.child_by_field_name("value").is_some_and(|v| {
                matches!(
                    v.kind(),
                    "arrow_function" | "function_expression" | "generator_function"
                )
            }) =>
        {
            "function"
        }
        _ => return None,
    };
    let name_node = node.child_by_field_name("name")?;
    // Computed method names and destructuring patterns may contain arbitrary
    // code or strings. Only the grammar's identifier tokens may leave here.
    if !matches!(
        name_node.kind(),
        "identifier"
            | "property_identifier"
            | "private_property_identifier"
            | "field_identifier"
            | "type_identifier"
    ) {
        return None;
    }
    let name = text(name_node, source);
    if name.is_empty() || name.len() > 256 {
        return None;
    }
    let start = node.start_position().row + 1;
    let mut last = node;
    if matches!(node.kind(), "class_definition" | "function_definition") {
        // Python's indented blocks can include standalone trailing comments.
        // End the reading range on the declaration's final syntax token.
        while let Some(child) = (0..last.child_count())
            .rev()
            .filter_map(|i| last.child(i))
            .find(|child| !child.is_extra())
        {
            last = child;
        }
    }
    let end = last.end_position();
    Some(Symbol {
        name: name.into(),
        kind,
        start,
        end: start.max(end.row + usize::from(end.column != 0)),
    })
}

fn imports(
    node: Node<'_>,
    source: &str,
    grammar: Grammar,
    modules: &[(usize, &str)],
    parsed: &mut Parsed,
) {
    let line = node.start_position().row + 1;
    let mut push = |module: &str, members: Vec<String>| {
        parsed.imports.push(Request {
            line,
            module: module.into(),
            members,
        });
    };
    match (grammar, node.kind()) {
        (Grammar::Python, "import_statement" | "import_from_statement") => {
            let mut cursor = node.walk();
            let names: Vec<_> = node
                .children_by_field_name("name", &mut cursor)
                .filter_map(|name| {
                    let name = if name.kind() == "aliased_import" {
                        name.child_by_field_name("name")?
                    } else {
                        name
                    };
                    Some(text(name, source).to_owned())
                })
                .collect();
            if let Some(module) = field(node, "module_name", source) {
                push(module, names);
            } else {
                for name in names {
                    push(&name, vec![])
                }
            }
        }
        (
            Grammar::JavaScript | Grammar::TypeScript | Grammar::Tsx,
            "import_statement" | "export_statement" | "import_require_clause",
        ) => {
            if let Some(module) = field(node, "source", source).and_then(unquote) {
                push(module, vec![])
            }
        }
        (Grammar::JavaScript | Grammar::TypeScript | Grammar::Tsx, "call_expression") => {
            if matches!(field(node, "function", source), Some("require" | "import"))
                && let Some(args) = node.child_by_field_name("arguments")
                && args.named_child_count() == 1
                && let Some(arg) = args.named_child(0)
                && arg.kind() == "string"
                && let Some(module) = unquote(text(arg, source))
            {
                push(module, vec![])
            }
        }
        (Grammar::Go, "import_spec") => {
            if let Some(module) = field(node, "path", source).and_then(unquote) {
                push(module, vec![])
            }
        }
        (Grammar::Java, "package_declaration" | "import_declaration") => {
            let mut cursor = node.walk();
            let mut children = node.named_children(&mut cursor);
            if let Some(name) =
                children.find(|n| matches!(n.kind(), "identifier" | "scoped_identifier"))
            {
                let module = text(name, source).replace(char::is_whitespace, "");
                if node.kind() == "package_declaration" {
                    parsed.package = Some(module)
                } else {
                    let wildcard = children.any(|child| child.kind() == "asterisk");
                    push(&module, if wildcard { vec!["*".into()] } else { vec![] })
                }
            }
        }
        (Grammar::Rust, "use_declaration" | "mod_item") => {
            let scope = || modules.iter().map(|(_, name)| (*name).to_owned()).collect();
            if node.kind() == "mod_item" {
                if node.child_by_field_name("body").is_none()
                    && let Some(name) = field(node, "name", source)
                {
                    // An attribute may redirect even the ordinary module path.
                    let has_attribute = node.prev_named_sibling().is_some_and(|n| {
                        n.kind() == "attribute_item" && text(n, source).contains("path")
                    });
                    if !has_attribute {
                        push(&format!("self::{name}"), scope())
                    }
                }
            } else if let Some(argument) = node.child_by_field_name("argument") {
                for name in rust_uses(argument, source) {
                    push(&name, scope())
                }
            }
        }
        _ => {}
    }
}

fn rust_uses(root: Node<'_>, source: &str) -> Vec<String> {
    let mut result = Vec::new();
    let mut pending = vec![(root, String::new())];
    while let Some((node, prefix)) = pending.pop() {
        match node.kind() {
            "use_as_clause" => {
                if let Some(path) = node.child_by_field_name("path") {
                    pending.push((path, prefix))
                }
            }
            "scoped_use_list" => {
                if let (Some(path), Some(list)) = (
                    field(node, "path", source),
                    node.child_by_field_name("list"),
                ) {
                    pending.push((list, format!("{prefix}{path}::")));
                }
            }
            "use_list" => {
                let mut cursor = node.walk();
                let list: Vec<_> = node.named_children(&mut cursor).collect();
                pending.extend(list.into_iter().rev().map(|child| (child, prefix.clone())));
            }
            "self" if !prefix.is_empty() => result.push(prefix.trim_end_matches("::").into()),
            "use_wildcard" => {
                let path = node
                    .named_child(0)
                    .map(|child| text(child, source))
                    .unwrap_or("");
                result.push(format!("{prefix}{path}").trim_end_matches("::").into())
            }
            "identifier" | "scoped_identifier" | "self" | "super" | "crate" => result
                .push(format!("{prefix}{}", text(node, source)).replace(char::is_whitespace, "")),
            _ => {}
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inline_module_scopes_end_before_sibling_imports() -> Result<(), Error> {
        let names: Vec<_> = (0..128).map(|i| format!("level{i}")).collect();
        let mut source: String = names
            .iter()
            .map(|name| format!("mod {name} {{\n"))
            .collect();
        source.push_str("mod leaf;\n");
        source.push_str(&"}\n".repeat(names.len()));
        source.push_str("mod next { use self::other; }\nmod last;\n");
        let parsed = parse(&mut Parser::new(), Grammar::Rust, &source)?;
        assert!(!parsed.partial);
        assert_eq!(parsed.symbols.len(), names.len() + 3);
        assert_eq!(parsed.imports.len(), 3);
        assert_eq!(parsed.imports[0].members, names);
        assert_eq!(parsed.imports[1].members, ["next"]);
        assert!(parsed.imports[2].members.is_empty());
        Ok(())
    }
}
