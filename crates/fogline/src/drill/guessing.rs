//! Under the rules of 2026-12-03 a prediction offered two choices with a
//! predictable decoy, statements were rotated instead of shuffled, and a wrong
//! answer could be retried at once, so a script that saw only the answer
//! choices could pass every exercise. These tests show what such a script can
//! do now. The daily limit on retries is tested end to end in
//! `tests/practice.rs`.
use super::*;
use std::collections::HashMap;

fn fixture() -> (fogline_testkit::Fixture, Repository, Files, usize) {
    use fogline_testkit::{Identity, RepoBuilder};
    let who = Identity {
        name: "Fixture",
        email: "fixture@example.invalid",
    };
    let r = RepoBuilder::new().expect("temporary repository");
    r.write(
        "stock.py",
        "def label(item, count):\n    name = item.strip().lower()\n    noun = name + 's'\n    text = str(count) + ' ' + noun\n    return text\n",
    )
    .expect("first version");
    r.write(
        "tests/test_stock.py",
        "from stock import label\n\ndef test_label_counts_items():\n    assert label(' Bolt ', 3) == '3 bolts'\n\ndef test_one_item_is_singular():\n    assert label('nut', 1) == '1 nut'\n",
    )
    .expect("test");
    r.commit(who, 1_700_000_000, "Add stock labels")
        .expect("commit");
    r.write(
        "stock.py",
        "def label(item, count):\n    name = item.strip().lower()\n    noun = name if count == 1 else name + 's'\n    text = str(count) + ' ' + noun\n    return text\n",
    )
    .expect("fixed version");
    r.commit(who, 1_700_000_100, "Fix singular labels")
        .expect("commit");
    let fixture = r.finish().expect("fixture");
    let repo = fogline_core::repo::discover(&fixture.path()).expect("repository");
    let files = fogline_core::files::list(&repo).expect("files");
    let id = files
        .entries
        .iter()
        .position(|e| e.path == "stock.py")
        .expect("source");
    (fixture, repo, files, id)
}

fn permutations(n: usize) -> Vec<Vec<usize>> {
    if n == 0 {
        return vec![vec![]];
    }
    let mut all = Vec::new();
    for smaller in permutations(n - 1) {
        for at in 0..n {
            let mut order = smaller.clone();
            order.insert(at, n - 1);
            all.push(order);
        }
    }
    all
}

/// Every script that answers from the statements' positions alone, whatever
/// rule it follows, submits one fixed sequence of positions. It passes
/// exactly when the shuffle put the statements there. With a uniform shuffle
/// that is one time in n!, so no such script beats chance.
#[test]
fn positions_alone_pass_no_more_often_than_chance() {
    let (_fixture, repo, files, id) = fixture();
    let mut m = generate(&repo, &files, id, 2, Some("parsons")).expect("ordering exercise");
    let n = m.prompt.choices.len();
    assert_eq!(n, 4, "{:?}", m.prompt.choices);
    let strategies = permutations(n);
    let sessions = 24_000;
    let mut passes: HashMap<Vec<usize>, u32> = strategies.iter().map(|s| (s.clone(), 0)).collect();
    for _ in 0..sessions {
        m.reshuffle().expect("fresh order");
        let Answer::Order(solution) = m.solution() else {
            panic!("an order exercise")
        };
        *passes.get_mut(&solution).expect("a permutation") += 1;
    }
    let chance = 1.0 / strategies.len() as f64;
    let expected = sessions as f64 * chance;
    let sigma = (sessions as f64 * chance * (1.0 - chance)).sqrt();
    for (strategy, &count) in &passes {
        // Six standard deviations: a correct shuffle fails this check about
        // once in 20 million runs. The old fixed rotation fails it every time.
        assert!(
            (f64::from(count) - expected).abs() <= 6.0 * sigma,
            "answering {strategy:?} passed {count} of {sessions} times; chance is {expected:.0} ± {sigma:.0}"
        );
    }
    eprintln!(
        "{} position-only strategies, {sessions} sessions each: passes {}–{}, chance {expected:.0}",
        strategies.len(),
        passes.values().min().expect("strategies"),
        passes.values().max().expect("strategies"),
    );
}

#[test]
fn predictions_and_repairs_offer_nothing_to_choose_between() {
    let (_fixture, repo, files, id) = fixture();
    let predict = generate(&repo, &files, id, 2, Some("predict")).expect("prediction");
    assert!(predict.prompt.choices.is_empty());
    assert!(predict.prompt.draft.is_none());
    let Answer::Text(hidden) = predict.solution() else {
        panic!("a typed value")
    };
    assert_eq!(hidden, "'3 bolts'");
    // The near-miss used to check the test never leaves the server.
    let shown = serde_json::to_string(&predict.prompt).expect("prompt");
    assert!(shown.contains("== <?>"), "{shown}");
    assert!(!shown.contains("'3'"), "{shown}");
    assert!(!shown.contains("'3 bolts'"), "{shown}");
    // Picking a position is not an answer to a typed question.
    assert!(predict.attempt(&Answer::Order(vec![0])).is_err());
    assert!(
        predict
            .attempt(&Answer::Text("label(' Bolt ', 3)".into()))
            .is_err()
    );
    assert!(predict.attempt(&Answer::Text("'3 bolts'".into())).is_ok());

    let refix = generate(&repo, &files, id, 2, Some("refix")).expect("repair");
    assert!(refix.prompt.choices.is_empty());
    let draft = refix.prompt.draft.clone().expect("lines to edit");
    assert_eq!(draft, "    noun = name + 's'\n");
    assert!(
        refix
            .prompt
            .fix
            .as_ref()
            .is_some_and(|c| c.len() == 10 && c.bytes().all(|b| b.is_ascii_hexdigit()))
    );
    // Submitting the draft unchanged is the wrong answer the test must reject.
    let unchanged = refix.attempt(&Answer::Text(draft)).expect("typed code");
    assert_eq!(unchanged.contents, refix.control().contents);
    assert!(refix.attempt(&Answer::Order(vec![0])).is_err());
    assert_eq!(
        refix.attempt(&refix.solution()).expect("repair").contents,
        refix.baseline().contents
    );
    // A repair is also graded by the file's other test of the function. A
    // prediction's answer is a value in its own test, so it has none.
    assert_eq!(refix.others.len(), 1);
    assert_ne!(Some(&refix.others[0]), refix.test.selector.as_ref());
    assert!(predict.others.is_empty());
}

/// The reviewer's repair `noun = name` makes `label('nut', 1)` right and
/// `label(' Bolt ', 3)` wrong. It passes the regression test the exercise
/// shows, so only the file's other test of the function can fail it.
#[test]
#[ignore = "runs the selected project tests in the offline grader"]
fn real_repair_grading_runs_every_test_of_the_function() {
    use super::super::{Judged, Stop, judge, other_tests, runner::Sandbox, snapshot::Snapshot};
    let (_fixture, repo, files, id) = fixture();
    let sandbox = Sandbox::connect().expect("local grader");
    let snapshot = Snapshot::new(&repo, &files).expect("snapshot");
    let stop = Stop::default();
    let deadline = || std::time::Instant::now() + std::time::Duration::from_secs(90);
    // As the map does: the first candidate whose test passes, reaches the
    // function and fails the code as it was before the fix.
    let (m, case) = candidates(&repo, &files, id, 2, Some("refix"))
        .expect("candidates")
        .take(3)
        .filter_map(Result::ok)
        .find_map(
            |m| match super::super::validate(&sandbox, &snapshot, &m, deadline(), &stop) {
                Ok(Ok(case)) => Some((m, case)),
                _ => None,
            },
        )
        .expect("a repair exercise");
    assert_eq!(
        m.test.selector.as_deref(),
        Some("test_one_item_is_singular")
    );
    let others = other_tests(&sandbox, &snapshot, &m, deadline(), &stop).expect("baseline");
    assert_eq!(others.len(), 1);
    assert_eq!(
        others[0].0.selector.as_deref(),
        Some("test_label_counts_items")
    );
    let grade = |answer: &Answer| {
        let edit = m.attempt(answer).expect("typed code");
        judge(
            &sandbox,
            &snapshot,
            &m,
            &case,
            &others,
            &edit,
            deadline(),
            &stop,
        )
        .expect("verdict")
    };
    let wrong = grade(&Answer::Text("    noun = name\n".into()));
    assert!(matches!(wrong, Judged::Failed { other: true, .. }));
    assert!(matches!(grade(&m.solution()), Judged::Passed(2)));
}

#[test]
fn ordering_needs_four_distinct_statements_and_rejects_every_neighbour_swap() {
    use fogline_testkit::{Identity, RepoBuilder};
    let r = RepoBuilder::new().expect("temporary repository");
    r.write(
        "pair.py",
        "def pair(a):\n    b = a + 1\n    return b\n\ndef twice(a):\n    a += 1\n    a += 1\n    a *= 2\n    return a\n\ndef three(a):\n    b = a + 1\n    c = b * 2\n    return c\n",
    )
    .expect("functions");
    r.write(
        "test_pair.py",
        "from pair import pair, three, twice\n\ndef test_pair():\n    assert pair(1) == 2\n\ndef test_twice():\n    assert twice(1) == 6\n\ndef test_three():\n    assert three(1) == 4\n",
    )
    .expect("tests");
    r.commit(
        Identity {
            name: "Fixture",
            email: "fixture@example.invalid",
        },
        1_700_000_000,
        "Add pairs",
    )
    .expect("commit");
    let pairs = r.finish().expect("fixture");
    let repo = fogline_core::repo::discover(&pairs.path()).expect("repository");
    let files = fogline_core::files::list(&repo).expect("files");
    let id = files
        .entries
        .iter()
        .position(|e| e.path == "pair.py")
        .expect("source");
    // Two statements have two orders, three have six: a guess would pass
    // too often.
    assert!(generate(&repo, &files, id, 2, Some("parsons")).is_err());
    assert!(generate(&repo, &files, id, 12, Some("parsons")).is_err());
    // Two identical statements can trade places without changing the code.
    assert!(generate(&repo, &files, id, 6, Some("parsons")).is_err());

    let (_fixture, repo, files, id) = fixture();
    let m = generate(&repo, &files, id, 2, Some("parsons")).expect("ordering exercise");
    let controls = m.controls();
    assert_eq!(controls.len(), m.prompt.choices.len() - 1);
    let base = String::from_utf8(m.baseline().contents).expect("source");
    let lines: Vec<&str> = base.lines().collect();
    for (i, control) in controls.iter().enumerate() {
        let mut swapped = lines.clone();
        swapped.swap(i + 1, i + 2);
        assert_eq!(
            String::from_utf8(control.contents.clone()).expect("source"),
            swapped.join("\n") + "\n"
        );
    }
}

/// A value a person can copy from the screen is not a prediction: one
/// written in the test's own lines, in its name or in the function.
#[test]
fn values_shown_on_screen_are_never_hidden() {
    use fogline_testkit::{Identity, RepoBuilder};
    let r = RepoBuilder::new().expect("temporary repository");
    r.write(
        "owner.py",
        "def owner(url):\n    parts = url.rstrip('/').split('/')\n    return parts[-2]\n\ndef shell():\n    kind = 'hollow'\n    return kind\n\ndef first(word):\n    return word[:4]\n\ndef last(word):\n    return word[-5:]\n",
    )
    .expect("functions");
    r.write(
        "test_owner.py",
        "from owner import first, last, owner, shell\n\ndef test_owner():\n    assert owner('https://github.com/octocat/hello/') == 'octocat'\n\ndef test_shell():\n    assert shell() == 'hollow'\n\ndef test_ends():\n    assert first('leftover') == 'left'\n    assert last('outright') == 'right'\n",
    )
    .expect("tests");
    r.commit(
        Identity {
            name: "Fixture",
            email: "fixture@example.invalid",
        },
        1_700_000_000,
        "Add owners",
    )
    .expect("commit");
    let owners = r.finish().expect("fixture");
    let repo = fogline_core::repo::discover(&owners.path()).expect("repository");
    let files = fogline_core::files::list(&repo).expect("files");
    let id = files
        .entries
        .iter()
        .position(|e| e.path == "owner.py")
        .expect("source");
    // 'octocat' is in the URL the test passes and 'hollow' in the function.
    // The exercise for last() shows the line that checks first(), unmasked.
    for line in [2, 6, 10] {
        let refused = generate(&repo, &files, id, line, Some("predict")).err();
        assert_eq!(refused.as_deref(), Some(ANSWER_ON_SCREEN), "line {line}");
    }
    let m = generate(&repo, &files, id, 13, Some("predict")).expect("the last value");
    assert!(matches!(m.solution(), Answer::Text(value) if value == "'right'"));
    assert!(m.prompt.snippet.contains("first('leftover') == 'left'"));
    // A value the screen does not show is still offered.
    let (_fixture, repo, files, id) = fixture();
    let m = generate(&repo, &files, id, 2, Some("predict")).expect("prediction");
    let shown = [
        m.prompt.snippet.as_str(),
        m.prompt.context.as_deref().unwrap_or_default(),
    ];
    assert!(!copies(&shown).iter().any(|c| same_value(c, "'3 bolts'")));
}

/// The six predictions of the 2026-12-19 replay that a reviewer answered from
/// the shown lines alone, each in a test of the same shape. A text form of a
/// guessable value, a count and the obvious length are no longer hidden. An
/// earlier check of the same function shows its call but not its value.
#[test]
fn answers_the_shown_lines_give_away_are_not_asked() {
    use fogline_testkit::{Identity, RepoBuilder};
    let r = RepoBuilder::new().expect("temporary repository");
    r.write(
        "shapes.py",
        "import json\n\ndef href(*parts):\n    return '/'.join(p if str(p).isalpha() else '{}' for p in parts)\n\ndef stamp(when):\n    return str(int(when))\n\ndef dump(value):\n    return json.dumps(value)\n\ndef send(messages):\n    return len(messages)\n\ndef ranges(key):\n    return key.split('|')\n\ndef months(first, last):\n    year, month = map(int, first.split('-'))\n    out = []\n    while f'{year}-{month:02}' <= last:\n        out.append(f'{year}-{month:02}')\n        year, month = (year + 1, 1) if month == 12 else (year, month + 1)\n    return out\n\ndef pair(name):\n    return [name.upper(), name[::-1]]\n",
    )
    .expect("functions");
    r.write(
        "test_shapes.py",
        "from shapes import dump, href, months, pair, ranges, send, stamp\n\ndef test_href():\n    assert href('article', 7) == 'article/{}'\n    assert href('profile', 8, 'favorites') == 'profile/{}/favorites'\n\ndef test_epoch():\n    assert stamp(0.0) == '0'\n\ndef test_null():\n    assert dump(None) == 'null'\n\ndef test_count():\n    assert send(['a', 'b', 'c']) == 3\n\ndef test_ranges():\n    assert len(ranges('a|b')) == 2\n\ndef test_months():\n    m = months('2026-01', '2026-08')\n    assert len(m) == 8\n    assert m[6] == '2026-07'\n\ndef test_pair():\n    assert pair('ab') == [\n        'AB',\n        'ba',\n    ]\n    assert pair('tide') == ['TIDE', 'edit']\n",
    )
    .expect("tests");
    r.commit(
        Identity {
            name: "Fixture",
            email: "fixture@example.invalid",
        },
        1_700_000_000,
        "Add shapes",
    )
    .expect("commit");
    let shapes = r.finish().expect("fixture");
    let repo = fogline_core::repo::discover(&shapes.path()).expect("repository");
    let files = fogline_core::files::list(&repo).expect("files");
    let id = files
        .entries
        .iter()
        .position(|e| e.path == "shapes.py")
        .expect("source");
    // Django's format gives "0" for the epoch and JSONField.prepare_value
    // gives "null" for None; Django's send_messages returns 3 for three
    // emails, and a length of the viewer's readRanges is 2.
    for (line, function) in [(7, "stamp"), (10, "dump"), (13, "send"), (16, "ranges")] {
        let refused = generate(&repo, &files, id, line, Some("predict")).err();
        assert_eq!(
            refused.as_deref(),
            Some("This test has no supported literal expectation to predict."),
            "{function}"
        );
    }
    // codegraph's commandsHref: the line above showed '/article/${…}'.
    let m = generate(&repo, &files, id, 4, Some("predict")).expect("href");
    assert!(matches!(m.solution(), Answer::Text(value) if value == "'profile/{}/favorites'"));
    assert!(m.prompt.snippet.contains("href('article', 7) == <hidden>"));
    assert!(
        !m.prompt.snippet.contains("article/{}"),
        "{}",
        m.prompt.snippet
    );
    assert!(m.prompt.instruction.contains("show <hidden> in place of"));
    // The viewer's calendarMonths: the length check above showed 8. Its value
    // is hidden now, but the name and the first and last months still give
    // the answer away. No rule about text on screen can see that.
    let m = generate(&repo, &files, id, 19, Some("predict")).expect("months");
    assert!(matches!(m.solution(), Answer::Text(value) if value == "'2026-07'"));
    assert!(m.prompt.snippet.contains("assert len(m) == <hidden>"));
    assert!(!m.prompt.snippet.contains("== 8"), "{}", m.prompt.snippet);
    // An earlier value written over four lines leaves four lines, so the
    // asked check keeps its line number, 29.
    let m = generate(&repo, &files, id, 27, Some("predict")).expect("pair");
    assert!(matches!(m.solution(), Answer::Text(value) if value == "['TIDE', 'edit']"));
    assert!(
        m.prompt.snippet.starts_with("test_shapes.py:24–29\n")
            && m.prompt
                .snippet
                .ends_with("assert pair('ab') == <hidden>\n\n\n\n    assert pair('tide') == <?>"),
        "{}",
        m.prompt.snippet
    );
    // A test with no earlier check of the function says nothing about it.
    let (_fixture, repo, files, id) = fixture();
    let m = generate(&repo, &files, id, 2, Some("predict")).expect("prediction");
    assert!(!m.prompt.instruction.contains("<hidden>"));
}

/// What a script that copies from the screen would type: every string,
/// number and bracketed value written in the texts shown, and every word as
/// a string. Words also end at underscores and where lower case turns upper.
fn copies(texts: &[&str]) -> Vec<String> {
    let mut found = Vec::new();
    for text in texts {
        let chars: Vec<char> = text.chars().collect();
        for (i, &c) in chars.iter().enumerate() {
            if matches!(c, '\'' | '"' | '`')
                && let Some(end) = chars[i + 1..].iter().position(|&q| q == c)
            {
                found.push(chars[i..=i + 1 + end].iter().collect());
            }
            if matches!(c, '[' | '(' | '{') {
                let close = match c {
                    '[' => ']',
                    '(' => ')',
                    _ => '}',
                };
                let mut depth = 0;
                for (j, &d) in chars.iter().enumerate().skip(i) {
                    depth += i32::from(d == c) - i32::from(d == close);
                    if depth == 0 {
                        let value: String = chars[i..=j].iter().collect();
                        if super::literal::check(&value, super::literal::Syntax::Python).is_ok()
                            || super::literal::check(&value, super::literal::Syntax::JavaScript)
                                .is_ok()
                        {
                            found.push(value);
                        }
                        break;
                    }
                }
            }
        }
        let mut i = 0;
        while i < chars.len() {
            let mut end = i;
            if i == 0 || !chars[i - 1].is_alphanumeric() {
                while chars
                    .get(end)
                    .is_some_and(|d| d.is_ascii_digit() || (end > i && matches!(d, '.' | '_')))
                {
                    end += 1;
                }
            }
            if end > i {
                let number: String = chars[i..end].iter().collect();
                let number = number.trim_end_matches(['.', '_']);
                found.push(number.to_owned());
                found.push(format!("-{number}"));
            }
            i = end.max(i + 1);
        }
        let mut word = String::new();
        let mut previous = ' ';
        for c in chars.iter().copied().chain([' ']) {
            let split = !c.is_alphanumeric() || (previous.is_lowercase() && c.is_uppercase());
            if split && !word.is_empty() {
                found.push(format!("'{word}'"));
                word.clear();
            }
            if c.is_alphanumeric() {
                word.push(c);
            }
            previous = c;
        }
    }
    found
}

/// Whether a copied value is the hidden one: the same text outside strings
/// once spaces are dropped and quotes unified, or the same number.
fn same_value(copy: &str, hidden: &str) -> bool {
    let canonical = |value: &str| {
        let mut out = String::new();
        let mut quote = None;
        for c in value.chars() {
            match quote {
                Some(q) if c == q => {
                    quote = None;
                    out.push('\'');
                }
                Some(_) => out.push(c),
                None if matches!(c, '\'' | '"' | '`') => {
                    quote = Some(c);
                    out.push('\'');
                }
                None if c.is_whitespace() => {}
                None => out.push(c),
            }
        }
        out
    };
    let number = |value: &str| value.trim().replace('_', "").parse::<f64>().ok();
    match (number(copy), number(hidden)) {
        (Some(a), Some(b)) => a == b,
        _ => canonical(copy) == canonical(hidden),
    }
}

/// Rebuilds with this code each of the 74 exercises that the benchmark runs
/// of 2026-12-03 issued, and counts what a script answering only from what
/// the prompt shows can now expect to pass. Counting choices needs no
/// grading, so this needs the pinned corpus but not Docker:
///
/// `cargo test -p fogline --bin fogline -- --ignored --nocapture guessing_on_the_reviewed_sample`
///
/// With `FOGLINE_DRILL_GRADE=1` and the local grader, it also validates each
/// rebuilt function the way the map does before it offers an exercise, and
/// counts how many would still be offered.
#[test]
#[ignore = "rebuilds the reviewed sample from the pinned corpus in bench/repos"]
fn guessing_on_the_reviewed_sample() {
    use std::collections::{BTreeMap, HashMap};
    use std::path::{Path, PathBuf};
    let workspace = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let corpus = std::env::var_os("FOGLINE_DRILL_CORPUS")
        .map_or_else(|| workspace.join("bench/repos"), PathBuf::from);
    let mut issued = BTreeMap::new();
    for name in [
        "reliability-extended",
        "reliability-recovery",
        "availability-first",
        "availability-discovery",
        "availability-heldout",
        "availability-locked",
        "availability-wrapper",
    ] {
        let rows = workspace.join(format!("bench/results/2026-12-03/drills/{name}.jsonl"));
        for line in std::fs::read_to_string(rows).expect("stored rows").lines() {
            let row: serde_json::Value = serde_json::from_str(line).expect("row");
            if row["issued"] == true {
                let text = |key: &str| row[key].as_str().expect("text field").to_owned();
                let start = row["start"].as_u64().expect("start") as usize;
                issued.insert(
                    (text("repo"), text("head"), text("path"), start),
                    row["issued_kind"].as_str().map(str::to_owned),
                );
            }
        }
    }
    assert_eq!(issued.len(), 74, "every exercise the stored runs issued");
    let sandbox = (std::env::var_os("FOGLINE_DRILL_GRADE").is_some_and(|v| v == "1"))
        .then(|| super::super::runner::Sandbox::connect().expect("local grader"));
    let mut snapshots = HashMap::new();
    // Per kind issued before: how many, how many are still offered in that
    // kind, and how many are offered any exercise (the map's own button).
    let mut graded: BTreeMap<String, [usize; 3]> = BTreeMap::new();

    let mut opened: HashMap<(String, String), (Repository, Files)> = HashMap::new();
    let mut orders = vec![];
    let mut values: HashMap<String, usize> = HashMap::new();
    let mut predictions = 0;
    let mut repairs = 0;
    let mut gone = 0;
    let mut elsewhere = 0;
    let mut answer_shown = 0;
    let mut copied = 0;
    for ((project, head, path, start), kind) in &issued {
        let (repo, files) = opened
            .entry((project.clone(), head.clone()))
            .or_insert_with(|| {
                let repo = super::benchmark::pinned_repo(&workspace, &corpus, project, head);
                let files = fogline_core::files::list(&repo).expect("files");
                (repo, files)
            });
        let id = files
            .entries
            .iter()
            .position(|e| e.path == *path)
            .expect("the issued path at its pinned revision");
        // As the map does: up to three candidates, the first one whose test
        // passes, reaches the function and fails every wrong answer.
        let mut offered = |kind: Option<&str>| {
            let Some(sandbox) = &sandbox else {
                return false;
            };
            let snapshot = snapshots
                .entry((project.clone(), head.clone()))
                .or_insert_with(|| {
                    super::super::snapshot::Snapshot::new(repo, files).expect("snapshot")
                });
            let Ok(all) = candidates(repo, files, id, *start, kind) else {
                return false;
            };
            all.take(3).filter_map(Result::ok).any(|m| {
                let deadline = std::time::Instant::now() + std::time::Duration::from_secs(90);
                let verdict = super::super::validate(
                    sandbox,
                    snapshot,
                    &m,
                    deadline,
                    &super::super::Stop::default(),
                );
                let answer = match m.solution() {
                    Answer::Text(value) if m.prompt.kind == "predict" => value,
                    _ => String::new(),
                };
                eprintln!(
                    "{project} {path}:{start} {} {} {verdict:?} {answer}",
                    m.prompt.kind, m.prompt.symbol
                );
                matches!(verdict, Ok(Ok(_)))
            })
        };
        if sandbox.is_some() {
            let same = offered(kind.as_deref());
            let any = same || (kind.is_some() && offered(None));
            let tally = graded
                .entry(kind.clone().unwrap_or_else(|| "unrecorded".into()))
                .or_default();
            tally[0] += 1;
            tally[1] += usize::from(same);
            tally[2] += usize::from(any);
        }
        // The first exercise this code builds for the same function and kind.
        let results: Vec<Result<Mission, String>> =
            match candidates(repo, files, id, *start, kind.as_deref()) {
                Ok(all) => all.collect(),
                Err(e) => vec![Err(e)],
            };
        let shown = results
            .iter()
            .any(|r| r.as_ref().err().is_some_and(|e| e == ANSWER_ON_SCREEN));
        let Some(m) = results.into_iter().find_map(Result::ok) else {
            gone += 1;
            answer_shown += usize::from(shown);
            // Another kind may still be offered for the same function.
            let other = candidates(repo, files, id, *start, None)
                .ok()
                .and_then(|mut all| all.find_map(Result::ok));
            if other.is_some() {
                elsewhere += 1;
            }
            continue;
        };
        match m.solution() {
            Answer::Order(order) => orders.push(order.len()),
            Answer::Text(_) if m.prompt.kind == "refix" => repairs += 1,
            Answer::Text(value) => {
                predictions += 1;
                // A script sees the test lines, the function and the test's
                // name, and types every value written there.
                let seen = [
                    m.prompt.snippet.as_str(),
                    m.prompt.context.as_deref().unwrap_or_default(),
                    m.test.selector.as_deref().unwrap_or_default(),
                ];
                if copies(&seen).iter().any(|c| same_value(c, &value)) {
                    eprintln!("copied from the screen: {project} {path}:{start} {value}");
                    copied += 1;
                }
                *values.entry(value.trim().to_owned()).or_default() += 1;
            }
        }
        assert!(m.prompt.kind == "parsons" || m.prompt.choices.is_empty());
    }
    let factorial = |n: usize| (1..=n).map(|k| k as f64).product::<f64>();
    let by_position: f64 = orders.iter().map(|&n| 1.0 / factorial(n)).sum();
    let (common, by_constant) = values
        .iter()
        .max_by_key(|&(value, count)| (count, std::cmp::Reverse(value.clone())))
        .map_or((String::new(), 0), |(value, &count)| (value.clone(), count));
    eprintln!(
        "rebuilt {} of 74: {} orderings ({} to {} statements), {predictions} predictions, {repairs} repairs; {gone} no longer offered in that kind, {elsewhere} of them in another",
        74 - gone,
        orders.len(),
        orders.iter().min().unwrap_or(&0),
        orders.iter().max().unwrap_or(&0),
    );
    eprintln!(
        "a script answering from positions alone expects {by_position:.2} passes; typing 0, 1, -1, None, [] or '' passes none; the value most common in hindsight ({common}) passes {by_constant} of {predictions} predictions; repairs offer nothing to pick"
    );
    eprintln!(
        "{answer_shown} predictions are declined because each value their test checks is on screen; copying any value shown on screen passes {copied} of the {predictions} rebuilt"
    );
    for (kind, [before, same, any]) in &graded {
        eprintln!(
            "with the local grader, {kind}: {before} issued before, {same} still offered in that kind, {any} offered an exercise"
        );
    }
    if !graded.is_empty() {
        let total = |i: usize| graded.values().map(|t| t[i]).sum::<usize>();
        eprintln!(
            "with the local grader: {} of 74 still offered in the same kind, {} offered an exercise",
            total(1),
            total(2)
        );
    }
    // One graded answer per function per day: these are first-try numbers,
    // and there is no second try. Under the old rules, retrying passed all 74.
    assert!(orders.iter().all(|&n| n >= 4));
    assert!(values.keys().all(|value| !super::literal::guessable(value)));
    assert_eq!(
        copied, 0,
        "no rebuilt prediction can be copied from the screen"
    );
    assert!(by_position <= orders.len() as f64 / 24.0);
}
