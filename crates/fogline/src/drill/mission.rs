//! Exercises derived from an immutable source file, its real tests and Git history.
//! Only the prompt is public over the wire. Test commands never come from a client.
//!
//! Guessing must rarely pass. A prediction is typed, not chosen, so there is no
//! pair of choices to pick between. A past bug is repaired by editing its
//! code. Statements to order are shown in a fresh uniformly random order, so
//! their positions say nothing about the answer. The daily limit in
//! `attempts` then stops a wrong answer from being followed by another guess.
use std::collections::VecDeque;
use std::ops::Range;

use fogline_core::files::{FileEntry, Files};
use fogline_core::repo::Repository;
use fogline_core::{
    git,
    structure::{self, Callable, Expectation, Link, TestCase},
};
use serde::Serialize;

#[path = "catalog.rs"]
mod catalog;
pub(crate) use catalog::{Starter, starters};
#[path = "discovery.rs"]
mod discovery;
#[path = "historical.rs"]
mod historical;
use super::literal::{self, Syntax};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Runner {
    Pytest,
    Vitest,
    Jest,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize)]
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

/// Text from the repository (paths, names, code, commit IDs) travels only in
/// its own fields, which every screen shows as code. `instruction` and `hint`
/// are Fogline's own words and never contain repository text, so a hostile
/// function name cannot pose as Fogline speaking.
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
    /// Statements to order, in a fresh random order. Empty for other kinds.
    pub choices: Vec<String>,
    /// A past bug's lines as they were before the fix, for the learner to edit.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub draft: Option<String>,
    /// The commit that fixed that bug.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fix: Option<String>,
    pub hint: String,
    /// A name from the test whose value the hint suggests following.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trace: Option<String>,
}

/// An order lists the shown statements by their position on screen, starting
/// at 0. A text is a typed value or typed code.
#[derive(Clone, Debug, serde::Deserialize)]
#[serde(untagged)]
pub enum Answer {
    Order(Vec<usize>),
    Text(String),
}

/// Typed code may be longer than the lines it replaces, within reason.
const MAX_CODE_BYTES: usize = 8192;

const ONE_ANSWER: &str = "You have one graded answer for this function today.";

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Edit {
    pub path: String,
    pub contents: Vec<u8>,
}

#[derive(Debug)]
pub struct Mission {
    pub prompt: Prompt,
    pub test: TestRun,
    pub test_line: usize,
    /// Digest of the function's path, name and code. The daily answer limit
    /// applies to it, whichever exercise kind or test is chosen.
    pub(super) function: String,
    /// Other tests in the same file that call the function. An answer that
    /// edits the function must pass them too. Empty for predictions, whose
    /// answer is a value in the selected test.
    pub(super) others: Vec<String>,
    assertion: Option<Range<usize>>,
    base: Edit,
    region: Range<usize>,
    form: Form,
    probe: Edit,
}

#[derive(Debug)]
enum Form {
    /// Statements in source order, each with its indentation and newline, so
    /// display text can be trimmed without changing the source. `shown[p]` is
    /// the statement displayed at position `p`.
    Order {
        statements: Vec<String>,
        shown: Vec<usize>,
    },
    /// A literal typed in place of the hidden expected value. The decoy is a
    /// near miss that the test must reject before the exercise is offered.
    Value {
        hidden: String,
        decoy: String,
        syntax: Syntax,
    },
    /// Lines typed in place of the repaired lines. The draft, the lines before
    /// the fix, must fail the regression test before the exercise is offered.
    Code { repair: String, draft: String },
}

pub(super) const MAX_ASSERTION_BYTES: usize = 2048;

impl Mission {
    #[cfg(test)]
    pub fn baseline(&self) -> Edit {
        self.base.clone()
    }

    /// Internal benchmark only. This value must never enter a prompt, a hint or a receipt.
    #[cfg(test)]
    pub fn solution(&self) -> Answer {
        match &self.form {
            Form::Order { shown, .. } => Answer::Order(
                (0..shown.len())
                    .map(|statement| {
                        shown
                            .iter()
                            .position(|&s| s == statement)
                            .expect("every statement is shown")
                    })
                    .collect(),
            ),
            Form::Value { hidden, .. } => Answer::Text(hidden.clone()),
            Form::Code { repair, .. } => Answer::Text(repair.clone()),
        }
    }

    /// Recover the assertion the test ran, including the submitted literal.
    /// The assertion a typed value passed, with that value shown as <?>.
    /// The Evidence panel shows which assertion passed, and a later review
    /// of the same exercise cannot be answered by reading it there.
    pub fn passing_assertion(&self, edit: &Edit) -> Option<String> {
        let span = self.assertion.as_ref()?;
        let trailing = self.base.contents.len().checked_sub(span.end)?;
        let end = edit.contents.len().checked_sub(trailing)?;
        let mut bytes = edit.contents.get(span.start..end)?.to_vec();
        let typed =
            (edit.contents.len() + self.region.len()).checked_sub(self.base.contents.len())?;
        let from = self.region.start.checked_sub(span.start)?;
        let to = from.checked_add(typed).filter(|&to| to <= bytes.len())?;
        bytes.splice(from..to, *b"<?>");
        if bytes.len() > MAX_ASSERTION_BYTES {
            return None;
        }
        String::from_utf8(bytes).ok()
    }

    pub fn coverage_control(&self) -> &Edit {
        &self.probe
    }

    /// The test file or source file with the answer in place. An answer in
    /// the wrong form or with invalid content is refused here, before it can
    /// use the day's graded answer.
    pub fn attempt(&self, answer: &Answer) -> Result<Edit, String> {
        let change = match (&self.form, answer) {
            (Form::Order { statements, shown }, Answer::Order(order)) => {
                if order.len() != statements.len() {
                    return Err("Put every statement in the order once.".into());
                }
                let mut seen = vec![false; statements.len()];
                let mut change = String::new();
                for &position in order {
                    let used = seen.get_mut(position).ok_or("Unknown statement.")?;
                    if *used {
                        return Err("Use each statement once.".into());
                    }
                    *used = true;
                    change.push_str(&statements[shown[position]]);
                }
                change
            }
            (Form::Value { syntax, .. }, Answer::Text(text)) => {
                let value = text.trim();
                literal::check(value, *syntax)?;
                value.to_owned()
            }
            (Form::Code { repair, .. }, Answer::Text(text)) => {
                let code = text.replace("\r\n", "\n");
                if code.trim().is_empty()
                    || code.len() > MAX_CODE_BYTES
                    || code
                        .chars()
                        .any(|c| c != '\n' && c != '\t' && literal::is_hidden_control(c))
                {
                    return Err("Type the repaired lines, up to 8 KB of plain text.".into());
                }
                // Keep the line structure of the lines being replaced.
                let mut code = code.trim_end_matches('\n').to_owned();
                if repair.ends_with('\n') {
                    code.push('\n');
                }
                code
            }
            _ => return Err("That answer does not fit this exercise.".into()),
        };
        Ok(self.with(&change))
    }

    fn with(&self, change: &str) -> Edit {
        let mut result = self.base.clone();
        result.contents.splice(self.region.clone(), change.bytes());
        result
    }

    /// Wrong answers the test must reject before the exercise is offered. For
    /// an order, that is every swap of two neighbouring statements, so no
    /// near-correct order passes. Otherwise it is the decoy or the draft.
    pub fn controls(&self) -> Vec<Edit> {
        match &self.form {
            Form::Order { statements, .. } => (1..statements.len())
                .map(|i| {
                    let mut order: Vec<&str> = statements.iter().map(String::as_str).collect();
                    order.swap(i - 1, i);
                    self.with(&order.concat())
                })
                .collect(),
            Form::Value { decoy, .. } => vec![self.with(decoy)],
            Form::Code { draft, .. } => vec![self.with(draft)],
        }
    }

    #[cfg(test)]
    pub fn control(&self) -> Edit {
        self.controls().swap_remove(0)
    }

    /// Show the statements in a new uniformly random order. Every order is
    /// equally likely, the original one included, so a script that picks by
    /// position finds the original one time in n!, which is 24 for four.
    pub(super) fn reshuffle(&mut self) -> Result<(), String> {
        if let Form::Order { statements, shown } = &mut self.form {
            for i in (1..shown.len()).rev() {
                shown.swap(i, below(i + 1)?);
            }
            let texts = outdented(statements);
            self.prompt.choices = shown.iter().map(|&s| texts[s].clone()).collect();
        }
        Ok(())
    }
}

/// A uniformly random number below `n`. Rejection sampling avoids the bias of
/// a plain remainder.
fn below(n: usize) -> Result<usize, String> {
    let n = n as u64;
    let biased = (u64::MAX % n + 1) % n;
    loop {
        let mut bytes = [0; 8];
        getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
        let value = u64::from_le_bytes(bytes);
        if value >= biased {
            return Ok((value % n) as usize);
        }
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

/// Searches at most 48 test files for at most three tests of the function.
/// Each test has a turn before any has a second one, and is read only when its
/// first turn comes. For an ordering it has up to `MAX_ORDERS` turns: the
/// statements most likely to have only one right order come first.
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
    let mut tests = discovery::search(repo, files, entry, &func, runner, wrappers).fuse();
    let probe = coverage_probe(entry, &text, &func, runner)?;
    let orders = runs(entry, &text, &func).into_iter().map(Ask::Order);
    let asks: Vec<Ask> = match kind {
        Some("predict") => vec![Ask::Value],
        Some("refix") => vec![Ask::Repair],
        Some(_) => orders.collect(),
        // With each test, the map's own button prefers a value to predict.
        None => std::iter::once(Ask::Value).chain(orders).collect(),
    };
    let any_kind = kind.is_none();
    let mut waiting = VecDeque::new();
    Ok(std::iter::from_fn(move || {
        let (test, mut turn) =
            (tests.next().map(|test| (test, 0))).or_else(|| waiting.pop_front())?;
        let build = |turn: usize| {
            let ask = asks.get(turn).ok_or(NO_ORDER)?;
            build(repo, entry, &text, &func, &test, ask, probe.clone())
        };
        let mut candidate = build(turn);
        turn += 1;
        if any_kind && turn == 1 && candidate.is_err() {
            // No value to predict: use this turn for its statements.
            candidate = build(turn);
            turn += 1;
        }
        if turn < asks.len() {
            waiting.push_back((test, turn));
        }
        Some(candidate)
    }))
}

/// What an exercise asks for.
enum Ask {
    Order(Run),
    Value,
    Repair,
}

fn build(
    repo: &Repository,
    entry: &FileEntry,
    text: &str,
    func: &Callable,
    located: &Located,
    ask: &Ask,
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
        draft: None,
        fix: None,
        hint: String::new(),
        trace: None,
    };
    let syntax = match located.run.runner {
        Runner::Pytest => Syntax::Python,
        Runner::Vitest | Runner::Jest => Syntax::JavaScript,
    };
    let function = &text[func.declaration.clone()];
    let recipe = match ask {
        Ask::Order(run) => ordering(text, func, run, &mut prompt),
        Ask::Value => prediction(located, syntax, function, &mut prompt)?,
        Ask::Repair => historical::recipe(repo, entry, text, func, &mut prompt)?,
    };
    if let Form::Value { hidden, decoy, .. } = &recipe.form {
        let focus = recipe.focus.iter().find(|name| {
            name.as_str() != func.symbol.name
                && ![hidden, decoy].iter().any(|value| {
                    value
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
            prompt.hint = "Follow the name below from the test into the function. Which part of its value does the assertion read?".into();
            prompt.trace = Some(name.clone());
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
        form,
        focus: _,
    } = recipe;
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
    let function = super::state::digest(
        [
            "function",
            &entry.path,
            &func.symbol.name,
            &text[func.declaration.clone()],
        ]
        .join("\0")
        .as_bytes(),
    );
    let others = if prompt.kind == "predict" {
        vec![]
    } else {
        located.others.clone()
    };
    let mut mission = Mission {
        test_line,
        assertion,
        others,
        prompt,
        test: located.run.clone(),
        function,
        base: Edit {
            path: edit_path.clone(),
            contents: edit_text.as_bytes().to_vec(),
        },
        region,
        form,
        probe,
    };
    mission.reshuffle()?;
    Ok(mission)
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
    form: Form,
    focus: Vec<String>,
}

/// Statements in an ordering exercise. They have 24 orders, so a guess finds
/// the original one time in 24. Three statements have six orders, too few.
const ORDERED: usize = 4;

/// How much code an ordering may show for rearranging.
const MAX_ORDER_BYTES: usize = 1400;

/// How many runs of statements to try with one test. Each takes up to three
/// more container runs, and a person waits for the answer.
const MAX_ORDERS: usize = 3;

const NO_ORDER: &str = "No run of four distinct statements can be reordered here.";

/// Four neighbouring statements of one block, each on lines of its own.
struct Run {
    /// Where each statement starts, with its indentation, and where the last
    /// one ends.
    bounds: [usize; ORDERED + 1],
    /// How many of the statements lead to the next one, and how many of those
    /// do so by setting a name it uses. With all three, no two neighbours can
    /// be expected to trade places.
    links: (usize, usize),
}

/// The runs of statements an ordering exercise tries, those with the most
/// links first. Of those with as many, the one that sets the most names comes
/// first, and then the last in the function: a test checks what a function
/// ends with more often than what it starts with. The last of `MAX_ORDERS`
/// runs has no statement in common with the first, if there is such a run.
fn runs(entry: &FileEntry, text: &str, func: &Callable) -> Vec<Run> {
    let mut runs = Vec::new();
    for block in structure::blocks(entry, text, &func.declaration, MAX_ORDER_BYTES) {
        let mut lines: Vec<_> = block
            .iter()
            .map(|step| whole_lines(text, &step.range))
            .collect();
        // Blank lines stay with the statement above them.
        for i in 1..lines.len() {
            if let [Some(above), Some(below)] = &mut lines[i - 1..=i]
                && above.end < below.start
                && text[above.end..below.start].trim().is_empty()
            {
                above.end = below.start;
            }
        }
        for (steps, lines) in block.windows(ORDERED).zip(lines.windows(ORDERED)) {
            let [Some(a), Some(b), Some(c), Some(d)] = lines else {
                continue;
            };
            // Anything else between two of them, such as a comment, could end
            // up beside the wrong statement.
            let touching = a.end == b.start && b.end == c.start && c.end == d.start;
            // Identical statements could trade places without changing the
            // code, so they would have more than one right order.
            let mut distinct: Vec<&str> = steps.iter().map(|s| &text[s.range.clone()]).collect();
            distinct.sort_unstable();
            distinct.dedup();
            if !touching
                || d.end - a.start > MAX_ORDER_BYTES
                || distinct.len() < ORDERED
                || text[steps[0].range.clone()].starts_with(['\'', '"'])
            {
                continue;
            }
            let with = |weakest: Link| {
                let links = steps[..ORDERED - 1].iter().map(|step| step.link);
                links.filter(|&link| link >= weakest).count()
            };
            runs.push(Run {
                bounds: [a.start, b.start, c.start, d.start, d.end],
                links: (with(Link::Changes), with(Link::Sets)),
            });
        }
    }
    runs.sort_by_key(|run| std::cmp::Reverse((run.links, run.bounds[0])));
    // The best runs often overlap. If the test never gets to that part of the
    // function, it accepts every swap there, and only a run from another part
    // can help.
    let last = MAX_ORDERS - 1;
    let apart = (last..runs.len()).find(|&i| {
        runs[i].bounds[ORDERED] <= runs[0].bounds[0] || runs[0].bounds[ORDERED] <= runs[i].bounds[0]
    });
    if let Some(apart) = apart {
        runs.swap(last, apart);
    }
    runs.truncate(MAX_ORDERS);
    runs
}

fn ordering(text: &str, func: &Callable, run: &Run, prompt: &mut Prompt) -> Recipe {
    let statements: Vec<String> = run
        .bounds
        .windows(2)
        .map(|ends| text[ends[0]..ends[1]].to_string())
        .collect();
    let region = run.bounds[0]..run.bounds[ORDERED];
    prompt.kind = "parsons".into();
    prompt.instruction =
        format!("Put these statements in the order that makes the project test pass. {ONE_ANSWER}");
    let prefix = &text[func.declaration.start..region.start];
    let suffix = &text[region.end.min(func.declaration.end)..func.declaration.end];
    let mut start = prefix.lines().rev().take(12).collect::<Vec<_>>();
    start.reverse();
    let indent = indentation(&statements[0]);
    prompt.snippet = format!(
        "{}\n{indent}[…]\n{}",
        start.join("\n"),
        suffix.lines().take(12).collect::<Vec<_>>().join("\n")
    );
    prompt.hint = "Follow the values each statement reads and produces.".into();
    Recipe {
        region,
        form: Form::Order {
            shown: (0..statements.len()).collect(),
            statements,
        },
        focus: vec![],
    }
}

/// The spaces and tabs a line starts with.
fn indentation(line: &str) -> &str {
    &line[..line.len() - line.trim_start_matches([' ', '\t']).len()]
}

/// The statements as an exercise shows them: without the indentation that all
/// their lines share. Statements from deep inside a function would otherwise
/// start halfway across a phone's screen.
fn outdented(statements: &[String]) -> Vec<String> {
    let lines = || {
        let all = statements.iter().flat_map(|s| s.lines());
        all.filter(|line| !line.trim().is_empty())
    };
    let least = lines().map(indentation).min_by_key(|i| i.len());
    // With tabs in one line and spaces in another, they share nothing.
    let shared = least
        .filter(|&i| lines().all(|line| line.starts_with(i)))
        .unwrap_or_default();
    statements
        .iter()
        .map(|s| {
            let lines = s.trim_end().lines();
            let lines = lines.map(|line| line.strip_prefix(shared).unwrap_or(line));
            lines.collect::<Vec<_>>().join("\n")
        })
        .collect()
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
    /// Selectors of the other tests in this file that call the function.
    others: Vec<String>,
    run: TestRun,
    text: std::sync::Arc<str>,
    case: TestCase,
}

/// Every value this test checks can be copied from what the learner sees.
pub(super) const ANSWER_ON_SCREEN: &str = "Each value this test checks can be read off the screen: in the test, its name or the function.";

/// Shown in place of the value an earlier check of the same function expects.
const HIDDEN: &str = "<hidden>";

fn prediction(
    test: &Located,
    syntax: Syntax,
    function: &str,
    prompt: &mut Prompt,
) -> Result<Recipe, String> {
    // The value must be one a person can type: a short literal, and not one
    // a guess or a count would get right, such as true, 2 or "null".
    let typable = |e: &Expectation| {
        let literal = &test.text[e.expected.clone()];
        !literal::guessable(literal)
            && literal.chars().count() <= literal::MAX_HIDDEN_CHARS
            && literal::check(literal, syntax).is_ok()
    };
    // The learner sees the test with the value masked, the test's name and
    // the function. A value that can be copied from them is not hidden.
    let extent = &test.case.extent;
    let names = [
        test.case.qualified_name.as_str(),
        test.case.jest_name.as_str(),
        test.run.selector.as_deref().unwrap_or_default(),
    ];
    let copyable = |e: &Expectation, function: &str| {
        let mut case = test.text[extent.clone()].to_string();
        case.replace_range(
            e.expected.start - extent.start..e.expected.end - extent.start,
            "<?>",
        );
        let literal = &test.text[e.expected.clone()];
        literal::on_screen(literal, &[&case, function, names[0], names[1], names[2]])
    };
    // An exercise shows every line of its test above its own hidden value.
    // It hides only the values of earlier checks of its own function, so
    // any value checked before the last one another exercise could hide is
    // on screen there. That exercise may be for another function, whose
    // code is not known here: only the test counts for it.
    let last = test
        .case
        .compared
        .iter()
        .filter(|e| typable(e) && !copyable(e, ""))
        .map(|e| e.assertion.start)
        .max();
    let mut expectations: Vec<_> = test.case.expectations.iter().collect();
    let mut on_screen = false;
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
        if !typable(expectation) {
            continue;
        }
        let Some(other) = alternative(literal) else {
            continue;
        };
        if last.is_some_and(|start| expectation.assertion.start < start)
            || copyable(expectation, function)
        {
            on_screen = true;
            continue;
        }
        // An earlier check of the same function would show its result for
        // other inputs, and the asked value often follows that pattern:
        // codegraph's '/article/${…}' above '/profile/${…}/favorites'. Its
        // value is hidden; its line stays, since the calls on it can change
        // what the asked line returns.
        let mut earlier: Vec<_> = test
            .case
            .expectations
            .iter()
            .filter(|e| e.assertion.end <= expectation.assertion.start)
            .map(|e| e.expected.clone())
            .collect();
        earlier.sort_by_key(|range| range.start);
        let mut masked = String::new();
        let mut at = test.case.extent.start;
        for range in &earlier {
            masked.push_str(&test.text[at..range.start]);
            masked.push_str(HIDDEN);
            // A value written over several lines keeps its line breaks, so
            // every line shown keeps its number in the file.
            masked.extend(test.text[range.clone()].matches('\n'));
            at = range.end;
        }
        masked.push_str(&test.text[at..expectation.assertion.start]);
        let row = masked.matches('\n').count();
        masked.push_str(&test.text[expectation.assertion.start..expected.start]);
        masked.push_str("<?>");
        masked.push_str(&test.text[expected.end..expectation.assertion.end]);
        let start_line = 1 + test.text[..test.case.extent.start]
            .bytes()
            .filter(|&b| b == b'\n')
            .count();
        let shown = excerpt(&test.full_path, start_line, &masked, row, 15);
        if !shown.contains("<?>") {
            continue;
        }
        prompt.kind = "predict".into();
        prompt.snippet = shown;
        prompt.instruction = if earlier.is_empty() {
            format!("Type the value that belongs at <?> for the project test to pass. {ONE_ANSWER}")
        } else {
            format!(
                "Type the value that belongs at <?> for the project test to pass. Earlier checks of the same function show {HIDDEN} in place of their values. {ONE_ANSWER}"
            )
        };
        prompt.hint =
            "Trace the test's inputs through the function to the value the assertion compares."
                .into();
        return Ok(Recipe {
            region: expected.clone(),
            form: Form::Value {
                hidden: literal.to_owned(),
                decoy: other,
                syntax,
            },
            focus: expectation.observed_names.clone(),
        });
    }
    Err(if on_screen {
        ANSWER_ON_SCREEN.into()
    } else {
        "This test has no supported literal expectation to predict.".into()
    })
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
#[cfg(test)]
#[path = "guessing.rs"]
mod guessing;
