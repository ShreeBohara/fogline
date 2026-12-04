//! Exercises derived from an immutable source file, its real tests and Git history.
//! Only the prompt is public over the wire. Test commands never come from a client.
use std::ops::Range;

use fogline_core::files::{FileEntry, Files};
use fogline_core::repo::Repository;
use fogline_core::{
    git,
    structure::{self, Callable, TestCase},
};
use serde::Serialize;

#[path = "catalog.rs"]
mod catalog;
pub(crate) use catalog::{Starter, starters};
#[path = "discovery.rs"]
mod discovery;
#[path = "historical.rs"]
mod historical;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Runner {
    Pytest,
    Vitest,
    Jest,
}

#[derive(Clone, Debug, Serialize)]
pub struct TestRun {
    pub runner: Runner,
    pub cwd: String,
    pub path: String,
    pub selector: Option<String>,
    pub isolated: bool,
}

impl TestRun {
    pub(super) fn pinned_test<'a>(&self, files: &'a Files) -> Result<&'a FileEntry, String> {
        let path = if self.cwd == "." {
            self.path.clone()
        } else {
            format!("{}/{}", self.cwd, self.path)
        };
        files
            .entries
            .binary_search_by(|entry| entry.git_path().cmp(path.as_bytes()))
            .map(|i| &files.entries[i])
            .map_err(|_| "The selected test is missing from the pinned tree.".into())
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Prompt {
    pub kind: String,
    pub path: String,
    pub symbol: String,
    pub start: usize,
    pub end: usize,
    pub instruction: String,
    pub snippet: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context: Option<String>,
    pub choices: Vec<String>,
    pub hint: String,
}

#[derive(Clone, Debug)]
pub struct Edit {
    pub path: String,
    pub contents: Vec<u8>,
}

#[derive(Debug)]
pub struct Mission {
    pub prompt: Prompt,
    pub test: TestRun,
    pub test_line: usize,
    assertion: Option<Range<usize>>,
    base: Edit,
    region: Range<usize>,
    // For Parsons these are statement ranges including original indentation and
    // newline bytes. Display text can be trimmed without changing source.
    replacements: Vec<String>,
    solution: Vec<usize>,
    probe: Edit,
}

pub(super) const MAX_ASSERTION_BYTES: usize = 2048;

impl Mission {
    pub fn baseline(&self) -> Edit {
        self.base.clone()
    }

    /// Internal benchmark only. This value must never enter a prompt, a hint or a receipt.
    pub fn solution(&self) -> &[usize] {
        &self.solution
    }

    /// Recover the assertion the test ran, including the submitted literal.
    pub fn passing_assertion(&self, edit: &Edit) -> Option<String> {
        let span = self.assertion.as_ref()?;
        let trailing = self.base.contents.len().checked_sub(span.end)?;
        let end = edit.contents.len().checked_sub(trailing)?;
        let bytes = edit.contents.get(span.start..end)?;
        if bytes.len() > MAX_ASSERTION_BYTES {
            return None;
        }
        std::str::from_utf8(bytes).ok().map(str::to_owned)
    }

    pub fn coverage_control(&self) -> &Edit {
        &self.probe
    }

    pub fn attempt(&self, answer: &[usize]) -> Result<Edit, String> {
        if answer.len() != self.solution.len() {
            return Err("Choose the requested number of options.".into());
        }
        let mut seen = vec![false; self.replacements.len()];
        let mut result = self.base.clone();
        let mut change = String::new();
        for &index in answer {
            let used = seen.get_mut(index).ok_or("Unknown option.")?;
            if *used {
                return Err("Use each option once.".into());
            }
            *used = true;
            change.push_str(&self.replacements[index]);
        }
        result.contents.splice(self.region.clone(), change.bytes());
        Ok(result)
    }

    pub fn control(&self) -> Edit {
        let mut wrong = self.solution.clone();
        if wrong.len() > 1 {
            wrong.swap(0, 1);
        } else {
            wrong[0] = (wrong[0] + 1) % self.replacements.len();
        }
        self.attempt(&wrong)
            .expect("generator supplied a complete control answer")
    }
}

const MAX_BLOB: u64 = 384 * 1024;
fn git_bytes(repo: &Repository, args: &[&str]) -> Result<Vec<u8>, String> {
    use std::io::Read;
    use std::process::Stdio;
    let mut child = git::command()
        .current_dir(&repo.root)
        .env("GIT_ALLOW_PROTOCOL", "")
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    let read = child
        .stdout
        .take()
        .expect("piped git stdout")
        .take(MAX_BLOB + 1)
        .read_to_end(&mut bytes);
    if read.is_err() || bytes.len() as u64 > MAX_BLOB {
        let _ = child.kill();
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    if !status.success() || read.is_err() || bytes.len() as u64 > MAX_BLOB {
        return Err("The pinned Git input is unavailable or too large.".into());
    }
    Ok(bytes)
}

fn source(repo: &Repository, file: &FileEntry) -> Result<String, String> {
    if file.flags.bits() != 0 || file.raw_path.is_some() || file.bytes > MAX_BLOB || file.lines <= 0
    {
        return Err("This file is unavailable for exercises.".into());
    }
    let blob = git_bytes(repo, &["cat-file", "blob", &file.blob_id])?;
    if blob.len() as u64 != file.bytes {
        return Err("Pinned file size changed.".into());
    }
    String::from_utf8(blob).map_err(|_| "This source is not UTF-8.".into())
}

#[cfg(test)]
pub fn generate(
    repo: &Repository,
    files: &Files,
    file_id: usize,
    line: usize,
    kind: Option<&str>,
) -> Result<Mission, String> {
    candidates(repo, files, file_id, line, kind)?
        .next()
        .ok_or_else(|| "No matching named project test was found.".to_string())?
}

/// Searches at most 48 test files and yields at most three complete candidates.
/// The next test blob is read only after the caller requests another candidate.
pub fn candidates<'a>(
    repo: &'a Repository,
    files: &'a Files,
    file_id: usize,
    line: usize,
    kind: Option<&str>,
) -> Result<impl Iterator<Item = Result<Mission, String>> + 'a, String> {
    if !matches!(kind, None | Some("parsons" | "predict" | "refix")) {
        return Err("Unknown exercise kind.".into());
    }
    let entry = files.entries.get(file_id).ok_or("Unknown file.")?;
    let runner = match entry.language {
        Some("Python") => Runner::Pytest,
        Some("TypeScript"|"JavaScript") => Runner::Vitest,
        _ => return Err("Exercises currently require Python, JavaScript or TypeScript and a matching project test.".into()),
    };
    if discovery::is_test(&entry.path, runner) {
        return Err("Choose an implementation function.".into());
    }
    let text = source(repo, entry)?;
    let func = structure::callables(entry, &text)
        .into_iter()
        .filter(|f| f.symbol.start <= line && line <= f.symbol.end && !f.statements.is_empty())
        .min_by_key(|f| f.declaration.len())
        .ok_or("Choose a line inside a function with a body.")?;
    let wrappers = structure::local_callers(entry, &text, &func.symbol.name);
    let search = discovery::search(repo, files, entry, &func, runner, wrappers);
    let probe = coverage_probe(entry, &text, &func, runner)?;
    let kind = kind.map(str::to_owned);
    Ok(search.map(move |located| {
        build(
            repo,
            entry,
            &text,
            &func,
            located,
            kind.as_deref(),
            probe.clone(),
        )
    }))
}

fn build(
    repo: &Repository,
    entry: &FileEntry,
    text: &str,
    func: &Callable,
    located: Located,
    kind: Option<&str>,
    probe: Edit,
) -> Result<Mission, String> {
    let mut prompt = Prompt {
        kind: String::new(),
        path: entry.path.clone(),
        symbol: func.symbol.name.clone(),
        start: func.symbol.start,
        end: func.symbol.end,
        instruction: String::new(),
        snippet: String::new(),
        context: None,
        choices: vec![],
        hint: String::new(),
    };
    let recipe = match kind {
        Some("parsons") => parsons(text, func, &mut prompt)?,
        Some("predict") => prediction(&located, &mut prompt)?,
        Some("refix") => historical::recipe(repo, entry, text, func, &mut prompt)?,
        None => prediction(&located, &mut prompt).or_else(|_| parsons(text, func, &mut prompt))?,
        Some(_) => return Err("Unknown exercise kind.".into()),
    };
    if prompt.kind == "predict" {
        let function = &text[func.declaration.clone()];
        let focus = recipe.focus.iter().find(|name| {
            name.as_str() != func.symbol.name
                && !recipe.parts.iter().any(|choice| {
                    choice
                        .split(|c: char| !c.is_alphanumeric() && c != '_')
                        .any(|token| token == name.as_str())
                })
                && !matches!(
                    name.as_str(),
                    "self" | "expect" | "value" | "result" | "None"
                )
                && function
                    .split(|c: char| !c.is_alphanumeric() && c != '_')
                    .any(|token| token == name.as_str())
        });
        let row = focus
            .and_then(|name| {
                function.lines().skip(1).position(|line| {
                    line.split(|c: char| !c.is_alphanumeric() && c != '_')
                        .any(|t| t == name.as_str())
                })
            })
            .map_or(0, |r| r + 1);
        let implementation = excerpt(&entry.path, func.symbol.start, function, row, 17);
        prompt.context = Some(implementation);
        if let Some(name) = focus {
            prompt.hint = format!(
                "Trace `{name}` through {}. Which part of that value does the assertion read?",
                func.symbol.name
            );
        } else if recipe
            .focus
            .iter()
            .any(|n| n == "read_text" || n == "read_bytes")
        {
            prompt.hint =
                "Follow the path passed to the writer and the later read from that same path."
                    .into();
        }
    } else if prompt.kind == "refix" {
        let regression = &located.text[located.case.extent.clone()];
        let test_line = 1 + located.text[..located.case.extent.start]
            .bytes()
            .filter(|&b| b == b'\n')
            .count();
        let shown = excerpt(&located.full_path, test_line, regression, 0, 17);
        prompt.context = Some(shown);
        prompt.snippet = format!(
            "{}:{}–{}\n{}",
            entry.path, func.symbol.start, func.symbol.end, prompt.snippet
        );
    } else {
        prompt.snippet = format!(
            "{}:{}–{}\n{}",
            entry.path, func.symbol.start, func.symbol.end, prompt.snippet
        );
    }
    let (edit_path, edit_text) = if prompt.kind == "predict" {
        (&located.full_path, located.text.as_ref())
    } else {
        (&entry.path, text)
    };
    let Recipe {
        region,
        mut parts,
        order,
        focus: _,
    } = recipe;
    // A stable shuffle lets a restored mission accept the same choice ordinals.
    // The order does not leak a fixed index for all single-choice questions.
    let seed = repo
        .head
        .bytes()
        .chain(entry.path.bytes())
        .chain(func.symbol.name.bytes())
        .fold(17usize, |h, b| {
            h.wrapping_mul(31).wrapping_add(usize::from(b))
        });
    let n = parts.len();
    let offset = if order { 1 + seed % (n - 1) } else { seed % n };
    parts.rotate_left(offset);
    prompt.choices = parts.iter().map(|s| s.trim_end().to_owned()).collect();
    let solution = if order {
        (0..n).map(|i| (i + n - offset) % n).collect()
    } else {
        vec![(n - offset) % n]
    };
    let assertion = located
        .case
        .expectations
        .iter()
        .find(|e| prompt.kind == "predict" && e.expected == region)
        .map(|e| e.assertion.clone());
    let test_offset = assertion
        .as_ref()
        .map_or(located.case.extent.start, |r| r.start);
    let test_line = 1 + located.text[..test_offset]
        .bytes()
        .filter(|&b| b == b'\n')
        .count();
    Ok(Mission {
        test_line,
        assertion,
        prompt,
        test: located.run,
        base: Edit {
            path: edit_path.clone(),
            contents: edit_text.as_bytes().to_vec(),
        },
        region,
        replacements: parts,
        solution,
        probe,
    })
}

fn coverage_probe(
    entry: &FileEntry,
    text: &str,
    func: &Callable,
    runner: Runner,
) -> Result<Edit, String> {
    let mut body = text.to_string();
    let start = func.statements.first().ok_or("Empty function.")?.start;
    if func.expression_body {
        body.replace_range(
            func.statements[0].clone(),
            "(() => {throw new Error('FOGLINE_COVERAGE_PROBE')})()",
        );
        return Ok(Edit {
            path: entry.path.clone(),
            contents: body.into_bytes(),
        });
    }
    let marker = match runner {
        Runner::Pytest => "raise AssertionError('FOGLINE_COVERAGE_PROBE'); ",
        Runner::Vitest | Runner::Jest => "throw new Error('FOGLINE_COVERAGE_PROBE'); ",
    };
    // A separate line preserves compound statements (Python forbids "raise; if").
    let line_start = text[..start].rfind('\n').map_or(0, |i| i + 1);
    let indent = &text[line_start..start];
    let probe = if indent.trim().is_empty() {
        format!("{}\n{indent}", marker.trim_end())
    } else {
        marker.to_owned()
    };
    body.insert_str(start, &probe);
    Ok(Edit {
        path: entry.path.clone(),
        contents: body.into_bytes(),
    })
}

struct Recipe {
    region: Range<usize>,
    parts: Vec<String>,
    order: bool,
    focus: Vec<String>,
}

fn parsons(text: &str, func: &Callable, prompt: &mut Prompt) -> Result<Recipe, String> {
    let mut best = None;
    for (i, pair) in func.statements.windows(2).enumerate() {
        let (a, b) = (&pair[0], &pair[1]);
        let Some(span_a) = whole_lines(text, a) else {
            continue;
        };
        let Some(span_b) = whole_lines(text, b) else {
            continue;
        };
        if span_a.end > span_b.start
            || span_b.end - span_a.start > 1300
            || !text[span_a.end..span_b.start].trim().is_empty()
        {
            continue;
        }
        let first = &text[a.clone()];
        if first.starts_with(['\'', '"']) || first.starts_with("return ") {
            continue;
        }
        let second = &text[b.clone()];
        let declaration = first
            .trim_start_matches("const ")
            .trim_start_matches("let ");
        let lhs = declaration.split([' ', ':', '=']).next().unwrap_or("");
        let uses_previous = !lhs.is_empty()
            && second
                .split(|c: char| !c.is_alphanumeric() && c != '_')
                .any(|token| token == lhs);
        let rank = if uses_previous {
            3
        } else if second.starts_with("return ") {
            2
        } else {
            1
        };
        if best.as_ref().is_none_or(|(_, _, _, score)| rank > *score) {
            best = Some((i, span_a, span_b, rank));
        }
    }
    let (i, first, second, _) =
        best.ok_or("No short sequence of complete statements can be reordered here.")?;
    let mut bounds = vec![first.start, second.start];
    let mut end = second.end;
    // Include more context when it is both contiguous and short enough to
    // rearrange. The wrong control always swaps the first dependent pair.
    for next in func.statements.iter().skip(i + 2).take(2) {
        let Some(span) = whole_lines(text, next) else {
            break;
        };
        if end > span.start
            || !text[end..span.start].trim().is_empty()
            || span.end - first.start > 1400
        {
            break;
        }
        bounds.push(span.start);
        end = span.end;
    }
    bounds.push(end);
    let chunks = bounds
        .windows(2)
        .map(|ends| text[ends[0]..ends[1]].to_string())
        .collect();
    let range = first.start..end;
    prompt.kind = "parsons".into();
    prompt.instruction = format!(
        "Put these statements back in an order that passes the test for {}.",
        func.symbol.name
    );
    let prefix = &text[func.declaration.start..first.start];
    let suffix = &text[end.min(func.declaration.end)..func.declaration.end];
    let mut start = prefix.lines().rev().take(12).collect::<Vec<_>>();
    start.reverse();
    prompt.snippet = format!(
        "{}\n    […]\n{}",
        start.join("\n"),
        suffix.lines().take(12).collect::<Vec<_>>().join("\n")
    );
    prompt.hint = "Follow the values each statement reads and produces.".into();
    Ok(Recipe {
        region: range,
        parts: chunks,
        order: true,
        focus: vec![],
    })
}

/// Include the original indentation, line ending and any trailing comment.
/// Statements sharing a physical line cannot be safely moved independently.
fn whole_lines(text: &str, statement: &Range<usize>) -> Option<Range<usize>> {
    let start = text[..statement.start].rfind('\n').map_or(0, |p| p + 1);
    let end = statement.end + text[statement.end..].find('\n')? + 1;
    let tail = text[statement.end..end].trim();
    if !text[start..statement.start].trim().is_empty()
        || !(tail.is_empty() || tail.starts_with('#') || tail.starts_with("//"))
    {
        return None;
    }
    Some(start..end)
}

struct Located {
    full_path: String,
    run: TestRun,
    text: std::sync::Arc<str>,
    case: TestCase,
}

fn prediction(test: &Located, prompt: &mut Prompt) -> Result<Recipe, String> {
    let mut expectations: Vec<_> = test.case.expectations.iter().collect();
    // Prefer the assertion containing the actual call when the test covers
    // several functions. A separate container probe verifies execution.
    expectations.sort_by_key(|e| {
        !test.text[e.assertion.start..e.expected.start]
            .split(|c: char| !c.is_alphanumeric() && c != '_' && c != '$')
            .any(|name| name == prompt.symbol)
    });
    for expectation in expectations {
        let expected = &expectation.expected;
        let literal = &test.text[expected.clone()];
        let Some(other) = alternative(literal) else {
            continue;
        };
        let mut masked = test.text[test.case.extent.start..expectation.assertion.end].to_string();
        masked.replace_range(
            expected.start - test.case.extent.start..expected.end - test.case.extent.start,
            "<?>",
        );
        let start_line = 1 + test.text[..test.case.extent.start]
            .bytes()
            .filter(|&b| b == b'\n')
            .count();
        let row = test.text[test.case.extent.start..expectation.assertion.start]
            .bytes()
            .filter(|&b| b == b'\n')
            .count();
        let shown = excerpt(&test.full_path, start_line, &masked, row, 15);
        if !shown.contains("<?>") {
            continue;
        }
        prompt.kind = "predict".into();
        prompt.snippet = shown;
        prompt.instruction = format!(
            "Which value belongs at <?> in this test of {}?",
            prompt.symbol
        );
        prompt.hint =
            "Trace the inputs through the function, then compare the result with each choice."
                .into();
        return Ok(Recipe {
            region: expected.clone(),
            parts: vec![literal.to_owned(), other],
            order: false,
            focus: expectation.observed_names.clone(),
        });
    }
    Err("This test has no supported literal expectation to predict.".into())
}

/// Keep complete physical lines and label every gap. The caller supplies the
/// line of the observed expression or source declaration to keep in view.
fn excerpt(path: &str, start: usize, source: &str, focus: usize, budget: usize) -> String {
    use std::fmt::Write;
    let lines: Vec<_> = source.lines().collect();
    let mut out = format!("{path}:{start}–{}", start + lines.len().saturating_sub(1));
    let window = budget.saturating_sub(2);
    let left = focus
        .saturating_sub(window / 2)
        .min(lines.len().saturating_sub(window));
    let mut skipped = None;
    for (i, line) in lines.iter().enumerate() {
        if lines.len() > budget && i >= 2 && !(left..left + window).contains(&i) {
            skipped.get_or_insert(i);
            continue;
        }
        if let Some(from) = skipped.take() {
            let _ = write!(out, "\n… lines {}–{} …", start + from, start + i - 1);
        }
        if line.chars().count() > 320 {
            let _ = write!(
                out,
                "\n… line {} has {} characters …",
                start + i,
                line.chars().count()
            );
        } else {
            out.push('\n');
            out.push_str(line);
        }
    }
    if let Some(from) = skipped {
        let _ = write!(
            out,
            "\n… lines {}–{} …",
            start + from,
            start + lines.len() - 1
        );
    }
    out
}

fn alternative(literal: &str) -> Option<String> {
    match literal {
        "True" => Some("False".into()),
        "False" => Some("True".into()),
        "true" => Some("false".into()),
        "false" => Some("true".into()),
        _ if literal.starts_with('[') && literal.ends_with(']') => {
            let inner = literal[1..literal.len() - 1].trim();
            if inner.is_empty() {
                return Some("[0]".into());
            }
            // For a simple literal list, an off-by-one result resembles the
            // actual output. Nested or escaped syntax gets a valid empty list.
            if !inner.contains(['[', ']', '{', '}', '\\'])
                && let Some((head, last)) = inner.rsplit_once(',')
                && last.trim().starts_with(['\'', '"'])
                && last.trim().ends_with(['\'', '"'])
                && head.matches('\'').count().is_multiple_of(2)
                && head.matches('"').count().is_multiple_of(2)
            {
                return Some(format!("[{head}]"));
            }
            Some("[]".into())
        }
        _ if literal.starts_with('{') && literal.ends_with('}') && literal != "{}" => {
            Some("{}".into())
        }
        _ if literal.starts_with(['\'', '"']) && literal.len() >= 2 => {
            let quote = literal.chars().next()?;
            let inner = literal.strip_prefix(quote)?.strip_suffix(quote)?;
            if inner.contains('\\') || inner.contains(quote) {
                return Some(format!("{quote}{quote}"));
            }
            let alternative = if let Some((head, _)) = inner.rsplit_once(' ') {
                head.to_owned()
            } else if let Some(c) = inner.chars().next() {
                let toggled = if c.is_lowercase() {
                    c.to_uppercase().to_string()
                } else {
                    c.to_lowercase().to_string()
                };
                if toggled == c.to_string() {
                    String::new()
                } else {
                    format!("{toggled}{}", &inner[c.len_utf8()..])
                }
            } else {
                "0".into()
            };
            Some(format!("{quote}{alternative}{quote}"))
        }
        _ => literal
            .parse::<i64>()
            .ok()?
            .checked_add(1)
            .map(|n| n.to_string()),
    }
}

#[cfg(test)]
#[path = "benchmark.rs"]
mod benchmark;
