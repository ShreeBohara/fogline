//! A prediction masks only an expected value that compares an observation of
//! the selected function. Merely calling the function elsewhere in a test
//! does not establish that relationship.
use super::{Expectation, field, text};
use std::collections::HashSet;
use tree_sitter::Node;

/// Every value the test compares a result with at the top of its body,
/// whatever function the result comes from. An exercise for another function
/// can hide any of them.
pub(super) fn compared(test: Node<'_>, src: &str) -> Vec<Expectation> {
    let Some(body) = test.child_by_field_name("body").or_else(|| {
        let args = test.child_by_field_name("arguments")?;
        args.named_child(1)?.child_by_field_name("body")
    }) else {
        return vec![];
    };
    let mut result = vec![];
    for statement in body.named_children(&mut body.walk()) {
        let node = if matches!(
            statement.kind(),
            "expression_statement" | "lexical_declaration" | "variable_declaration"
        ) && statement.named_child_count() == 1
        {
            statement.named_child(0).unwrap_or(statement)
        } else {
            statement
        };
        if let Some((_, expected)) = operands(node, src) {
            result.push(Expectation {
                assertion: node.byte_range(),
                expected: expected.byte_range(),
                observed_names: vec![],
            });
        }
    }
    result
}

pub(super) fn in_test(
    test: Node<'_>,
    src: &str,
    target: &str,
    writes_path: bool,
) -> Vec<Expectation> {
    let Some(body) = test.child_by_field_name("body").or_else(|| {
        let args = test.child_by_field_name("arguments")?;
        args.named_child(1)?.child_by_field_name("body")
    }) else {
        return vec![];
    };
    let mut bindings = HashSet::<String>::new();
    let mut outputs = HashSet::<String>::new();
    let mut result = vec![];
    for statement in body.named_children(&mut body.walk()) {
        let node = if matches!(
            statement.kind(),
            "expression_statement" | "lexical_declaration" | "variable_declaration"
        ) {
            if statement.named_child_count() != 1 {
                bindings.clear();
                outputs.clear();
                continue;
            }
            statement.named_child(0).unwrap_or(statement)
        } else {
            statement
        };
        if let Some((actual, expected)) = operands(node, src) {
            if observes(actual, src, target, &bindings, &outputs, 0) {
                result.push(Expectation {
                    assertion: node.byte_range(),
                    expected: expected.byte_range(),
                    observed_names: observed_names(actual, src),
                });
            }
            continue;
        }
        let lhs = node
            .child_by_field_name("left")
            .or_else(|| node.child_by_field_name("name"));
        let rhs = node
            .child_by_field_name("right")
            .or_else(|| node.child_by_field_name("value"));
        if matches!(
            node.kind(),
            "assignment" | "assignment_expression" | "variable_declarator"
        ) && let Some(lhs) = lhs
        {
            let depends = rhs.is_some_and(|r| observes(r, src, target, &bindings, &outputs, 0));
            let mut names = vec![];
            if lhs.kind() == "identifier" {
                names.push(text(lhs, src));
            } else if matches!(
                lhs.kind(),
                "pattern_list" | "tuple_pattern" | "array_pattern"
            ) {
                names.extend(
                    lhs.named_children(&mut lhs.walk())
                        .filter(|n| n.kind() == "identifier")
                        .map(|n| text(n, src)),
                );
            } else {
                // An assignment through an attribute/index can invalidate an observation.
                bindings.clear();
                outputs.clear();
            }
            for name in names {
                bindings.remove(name);
                outputs.remove(name);
                if depends {
                    bindings.insert(name.to_owned());
                }
            }
        } else if writes_path
            && is_target_call(node, src, target)
            && let Some(path) = node
                .child_by_field_name("arguments")
                .and_then(|a| a.named_child(0))
            && path.kind() == "identifier"
        {
            outputs.insert(text(path, src).to_owned());
        } else if !node.is_extra() && !matches!(node.kind(), "string" | "assert_statement") {
            // Unsupported branches and arbitrary mutating calls break a
            // straight-line proof. A later direct call can start a new one.
            bindings.clear();
            outputs.clear();
        }
    }
    result
}

fn is_target_call(node: Node<'_>, src: &str, target: &str) -> bool {
    if !matches!(node.kind(), "call" | "call_expression") {
        return false;
    }
    let Some(callee) = node.child_by_field_name("function") else {
        return false;
    };
    let name = match callee.kind() {
        "identifier" => Some(text(callee, src)),
        "attribute" => field(callee, "attribute", src),
        "member_expression" => field(callee, "property", src),
        _ => None,
    };
    name == Some(target)
}

fn observes(
    node: Node<'_>,
    src: &str,
    target: &str,
    bindings: &HashSet<String>,
    outputs: &HashSet<String>,
    depth: usize,
) -> bool {
    if depth > 40 {
        return false;
    }
    let child = |n: Node<'_>| observes(n, src, target, bindings, outputs, depth + 1);
    if is_target_call(node, src, target) {
        return true;
    }
    match node.kind() {
        "identifier" => bindings.contains(text(node, src)),
        "await" | "await_expression" | "parenthesized_expression" => {
            node.named_child(0).is_some_and(child)
        }
        "member_expression" | "attribute" | "subscript" | "subscript_expression" => node
            .child_by_field_name("object")
            .or_else(|| node.child_by_field_name("value"))
            .is_some_and(child),
        "binary_expression" => {
            let (Some(left), Some(right)) = (
                node.child_by_field_name("left"),
                node.child_by_field_name("right"),
            ) else {
                return false;
            };
            let op = src[left.end_byte()..right.start_byte()].trim();
            match op {
                "in" => matches!(left.kind(), "string" | "number") && child(right),
                "&&" | "||" => child(left) && child(right),
                _ => false,
            }
        }
        "call" | "call_expression" => {
            let Some(callee) = node.child_by_field_name("function") else {
                return false;
            };
            if matches!(
                text(callee, src),
                "len" | "sorted" | "json.loads" | "JSON.stringify" | "str" | "tuple" | "list"
            ) {
                return node
                    .child_by_field_name("arguments")
                    .and_then(|args| args.named_child(0))
                    .is_some_and(child);
            }
            let receiver = callee.child_by_field_name("object");
            let member = field(callee, "attribute", src).or_else(|| field(callee, "property", src));
            match (receiver, member) {
                (Some(obj), Some("read_text" | "read_bytes")) => outputs.contains(text(obj, src)),
                (
                    Some(obj),
                    Some("split" | "strip" | "lower" | "upper" | "toLowerCase" | "toUpperCase"),
                ) => child(obj),
                _ => false,
            }
        }
        _ => false,
    }
}

fn operands<'a>(node: Node<'a>, src: &str) -> Option<(Node<'a>, Node<'a>)> {
    let (actual, mut expected) = match node.kind() {
        "assert_statement" => {
            let cmp = node.named_child(0)?;
            if cmp.kind() != "comparison_operator" || cmp.named_child_count() != 2 {
                return None;
            }
            let (lhs, rhs) = (cmp.named_child(0)?, cmp.named_child(1)?);
            if !matches!(src[lhs.end_byte()..rhs.start_byte()].trim(), "==" | "is") {
                return None;
            }
            (lhs, rhs)
        }
        "call" | "call_expression" => {
            let callee = node.child_by_field_name("function")?;
            let args = node.child_by_field_name("arguments")?;
            let member =
                field(callee, "property", src).or_else(|| field(callee, "attribute", src))?;
            if matches!(member, "assertEqual" | "assertIs") {
                (args.named_child(0)?, args.named_child(1)?)
            } else if matches!(
                member,
                "toBe" | "toEqual" | "toStrictEqual" | "toHaveLength"
            ) {
                let expect_call = callee.child_by_field_name("object")?;
                if field(expect_call, "function", src)? != "expect" {
                    return None;
                }
                (
                    expect_call
                        .child_by_field_name("arguments")?
                        .named_child(0)?,
                    args.named_child(0)?,
                )
            } else {
                return None;
            }
        }
        _ => return None,
    };
    if expected.kind() == "parenthesized_expression" {
        expected = expected.named_child(0)?;
    }
    if expected.end_byte() - expected.start_byte() > 400 {
        return None;
    }
    matches!(
        expected.kind(),
        "string"
            | "concatenated_string"
            | "integer"
            | "float"
            | "number"
            | "true"
            | "false"
            | "list"
            | "array"
            | "dictionary"
            | "object"
    )
    .then_some((actual, expected))
}

fn observed_names(expr: Node<'_>, src: &str) -> Vec<String> {
    let mut queue = vec![expr];
    let mut names = Vec::new();
    let mut visited = 0;
    while let Some(node) = queue.pop() {
        visited += 1;
        if visited > 96 {
            break;
        }
        match node.kind() {
            "identifier" | "property_identifier" => {
                let name = text(node, src);
                if name.len() >= 2 && !names.iter().any(|x| x == name) {
                    names.push(name.to_owned());
                }
            }
            "string" | "template_string" | "concatenated_string" => {}
            _ => queue.extend(node.named_children(&mut node.walk())),
        }
    }
    names
}
