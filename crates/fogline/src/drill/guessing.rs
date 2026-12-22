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
    use super::super::{
        Judged, PREPARATION, Preflight, Prepared, Stop, judge, runner::Sandbox, snapshot::Snapshot,
    };
    let (_fixture, repo, files, id) = fixture();
    let sandbox = Sandbox::connect().expect("local grader");
    let snapshot = Snapshot::new(&repo, &files).expect("snapshot");
    let stop = Stop::default();
    let deadline = || std::time::Instant::now() + PREPARATION;
    // As the map does: the first candidate whose test passes, reaches the
    // function and fails the code as it was before the fix.
    let Prepared {
        mission: m,
        case,
        others,
    } = Preflight::new(&sandbox, &snapshot, deadline(), &stop)
        .prepare(candidates(&repo, &files, id, 2, Some("refix")).expect("candidates"))
        .expect("grader")
        .expect("a repair exercise");
    assert_eq!(
        m.test.selector.as_deref(),
        Some("test_one_item_is_singular")
    );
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
        "def pair(a):\n    b = a + 1\n    return b\n\ndef twice(a):\n    a += 1  # Once.\n    a *= 2\n    a += 1  # Twice.\n    return a\n\ndef three(a):\n    b = a + 1\n    c = b * 2\n    return c\n",
    )
    .expect("functions");
    r.write(
        "test_pair.py",
        "from pair import pair, three, twice\n\ndef test_pair():\n    assert pair(1) == 2\n\ndef test_twice():\n    assert twice(1) == 5\n\ndef test_three():\n    assert three(1) == 4\n",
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
    // Two identical statements can trade places without changing what the
    // code does, whatever comments follow them.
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

/// A project of these files, and the first one's position in its listing.
fn project(contents: &[(&str, &str)]) -> (fogline_testkit::Fixture, Repository, Files, usize) {
    use fogline_testkit::{Identity, RepoBuilder};
    let r = RepoBuilder::new().expect("temporary repository");
    for (path, text) in contents {
        r.write(path, text).expect("a file");
    }
    let who = Identity {
        name: "Fixture",
        email: "fixture@example.invalid",
    };
    r.commit(who, 1_700_000_000, "Add a project")
        .expect("commit");
    let fixture = r.finish().expect("fixture");
    let repo = fogline_core::repo::discover(&fixture.path()).expect("repository");
    let files = fogline_core::files::list(&repo).expect("files");
    let id = files
        .entries
        .iter()
        .position(|e| e.path == contents[0].0)
        .expect("source");
    (fixture, repo, files, id)
}

/// The statements of an ordering as they are shown, in the original order.
fn right_order(m: &Mission) -> Vec<&str> {
    let Answer::Order(order) = m.solution() else {
        panic!("not an ordering");
    };
    order
        .into_iter()
        .map(|shown| m.prompt.choices[shown].as_str())
        .collect()
}

/// Orderings start with the four neighbours most likely to have one right
/// order: each uses a name the one before it sets. The next best follow, so a
/// test that cannot tell the first four apart does not end the search.
#[test]
fn ordering_tries_statements_that_build_on_each_other_first() {
    let (_fixture, repo, files, id) = project(&[
        (
            "report.py",
            "def report(rows):\n    title = 'Stock'\n    head = title.upper()\n    width = 40\n    sep = ', '\n    names = [row.strip() for row in rows]\n    kept = sorted(names)\n    text = sep.join(kept)\n    return head + text\n\ndef total(rows):\n    with rows.lock:\n        first = rows.pop()\n        second = first + 1\n\n        third = max(\n            second * 2,\n            0,\n        )\n        return third\n\ndef noted(rows):\n    first = rows.pop()\n    second = first + 1\n    # Twice the last one.\n    third = second * 2\n    return third\n\ndef card(item):\n    name = item.strip()\n    label = name.title()\n    card = {'label': label}\n    card['size'] = len(name)\n    card['wide'] = len(name) > 9\n    return card\n",
        ),
        (
            "test_report.py",
            "from report import card, noted, report, total\n\ndef test_report():\n    assert report([' b', 'a']) == 'STOCKa, b'\n\ndef test_total():\n    assert total(shared) == 14\n\ndef test_noted():\n    assert noted([6]) == 14\n\ndef test_card():\n    assert card(' bolt ')['wide'] is False\n",
        ),
    ]);
    let orderings = |line: usize, test: &str| -> Vec<Mission> {
        candidates(&repo, &files, id, line, Some("parsons"))
            .expect("a function")
            .map(|m| m.expect("an ordering"))
            .filter(|m| m.test.selector.as_deref() == Some(test))
            .collect()
    };
    let firsts = |found: &[Mission]| -> Vec<String> {
        found.iter().map(|m| right_order(m)[0].to_owned()).collect()
    };
    let found = orderings(2, "test_report");
    assert_eq!(
        right_order(&found[0]),
        [
            "names = [row.strip() for row in rows]",
            "kept = sorted(names)",
            "text = sep.join(kept)",
            "return head + text",
        ]
    );
    // The next best starts one statement earlier: only two of its statements
    // set a name that the next one uses. The last turn goes to the best run
    // that has no statement in common with the first one.
    assert_eq!(found.len(), MAX_ORDERS);
    assert_eq!(firsts(&found)[1..], ["sep = ', '", "title = 'Stock'"]);

    // Every statement of card() uses what the one before it sets or changes.
    // Two that only add to the card can trade places, so names come first.
    assert_eq!(
        firsts(&orderings(30, "test_card")),
        [
            "name = item.strip()",
            "label = name.title()",
            "card = {'label': label}",
        ]
    );

    // Statements inside a branch, a loop or a `with` count too.
    let nested = orderings(12, "test_total");
    assert_eq!(firsts(&nested), ["first = rows.pop()"]);
    // They are shown without the indentation all four share.
    assert_eq!(
        right_order(&nested[0])[2],
        "third = max(\n    second * 2,\n    0,\n)"
    );
    let snippet = &nested[0].prompt.snippet;
    assert!(
        snippet.ends_with("    with rows.lock:\n        […]\n"),
        "{snippet}"
    );
    // Moving a statement could leave a comment beside the wrong one.
    let refused = generate(&repo, &files, id, 22, Some("parsons")).err();
    assert_eq!(refused.as_deref(), Some(NO_ORDER));
}

/// The next best statements wait until each test has had its first turn. The
/// map's own button asks for any kind, and a prediction that a later test
/// offers must not have to wait for them.
#[test]
fn every_test_has_a_turn_before_any_has_a_second_one() {
    let (_fixture, repo, files, id) = project(&[
        (
            "stock.py",
            "def label(item, count):\n    name = item.strip()\n    noun = name + 's'\n    text = str(count) + ' ' + noun\n    line = text.lower()\n    return line\n",
        ),
        (
            "test_stock.py",
            "from stock import label\n\ndef test_type():\n    assert isinstance(label('Nut', 2), str)\n",
        ),
        (
            "test_stock_words.py",
            "from stock import label\n\ndef test_words():\n    assert label(' Bolt ', 3) == '3 bolts'\n",
        ),
    ]);
    let turns = |kind| -> Vec<String> {
        candidates(&repo, &files, id, 2, kind)
            .expect("a function")
            .map(|m| {
                let m = m.expect("an exercise");
                let test = m.test.selector.as_deref().unwrap_or_default();
                match m.solution() {
                    Answer::Order(_) => format!("{test}: {}", right_order(&m)[0]),
                    Answer::Text(value) => format!("{test}: {value}"),
                }
            })
            .collect()
    };
    let (best, next) = ("noun = name + 's'", "name = item.strip()");
    assert_eq!(
        turns(Some("parsons")),
        [
            format!("test_type: {best}"),
            format!("test_words: {best}"),
            format!("test_type: {next}"),
            format!("test_words: {next}"),
        ]
    );
    // The first test has no value to predict, so its turn goes to the best
    // statements. The second test's prediction still comes right after that.
    assert_eq!(
        turns(None),
        [
            format!("test_type: {best}"),
            "test_words: '3 bolts'".into(),
            format!("test_type: {next}"),
            format!("test_words: {best}"),
            format!("test_words: {next}"),
        ]
    );
}

/// Moving a statement keeps its bytes: tabs, Windows line endings and the
/// blank line below it. Only what is shown is tidied.
#[test]
fn an_ordering_keeps_every_byte_of_its_statements() {
    let python = "def report(rows):\r\n\tif rows:\r\n\t\tnames = sorted(rows)\r\n\t\tkept = names[:2]\r\n\r\n\t\ttext = ', '.join(\r\n\t\t\tkept,\r\n\t\t)\r\n\t\treturn text\r\n\treturn ''\r\n";
    let typescript = "export function report(rows: string[]): string {\n  if (rows.length > 0) {\n    const names = rows.toSorted();\n    const kept = names.slice(0, 2);\n\n    const text = kept.join(\n      ', ',\n    );\n    return text;\n  }\n  return '';\n}\n";
    for (source, test, statements) in [
        (
            ("report.py", python),
            (
                "test_report.py",
                "from report import report\n\ndef test_report():\n    assert report(['b', 'a']) == 'a, b'\n",
            ),
            [
                "names = sorted(rows)",
                "kept = names[:2]",
                "text = ', '.join(\n\tkept,\n)",
                "return text",
            ],
        ),
        (
            ("report.ts", typescript),
            (
                "report.test.ts",
                "import { expect, it } from 'vitest';\nimport { report } from './report';\n\nit('lists rows', () => {\n  expect(report(['b', 'a'])).toBe('a, b');\n});\n",
            ),
            [
                "const names = rows.toSorted();",
                "const kept = names.slice(0, 2);",
                "const text = kept.join(\n  ', ',\n);",
                "return text;",
            ],
        ),
    ] {
        let (_fixture, repo, files, id) = project(&[source, test]);
        let m = generate(&repo, &files, id, 1, Some("parsons")).expect("an ordering");
        assert_eq!(right_order(&m), statements);
        let original = m.attempt(&m.solution()).expect("the original order");
        assert_eq!(original, m.baseline());
        assert_eq!(original.contents, source.1.as_bytes());
        let sorted = |bytes: &[u8]| {
            let mut lines: Vec<_> = bytes.split_inclusive(|&b| b == b'\n').collect();
            lines.sort_unstable();
            lines.concat()
        };
        for swap in m.controls() {
            assert_ne!(swap.contents, original.contents);
            assert_eq!(sorted(&swap.contents), sorted(&original.contents));
        }
    }
}

/// When the time for preparing an exercise is over, no other candidate is
/// tried. If some were refused by then, the person reads that time ran out.
/// Closing the exercise, or a grader that fails, stays an error.
#[test]
fn nothing_more_is_tried_once_the_time_is_over() {
    use super::super::runner::{CLOSED, Sandbox};
    use super::super::{OUT_OF_TIME, PREPARATION, Preflight, Stop, snapshot::Snapshot};
    let (_fixture, repo, files, id) = fixture();
    let snapshot = Snapshot::new(&repo, &files).expect("snapshot");
    let sandbox = Sandbox::without_docker();
    let (open, closed) = (Stop::default(), Stop::default());
    closed.raise();
    let over = std::time::Instant::now();
    let drawn = std::cell::Cell::new(0);
    let prepare = |earlier: Option<&str>, deadline, stop| {
        drawn.set(0);
        let next = candidates(&repo, &files, id, 2, Some("parsons")).expect("candidates");
        let earlier = earlier.map(|reason| Err(reason.to_owned()));
        let all = earlier.into_iter().chain(next);
        Preflight::new(&sandbox, &snapshot, deadline, stop)
            .prepare(all.inspect(|_| drawn.set(drawn.get() + 1)))
    };
    assert_eq!(
        prepare(None, over, &open).err().as_deref(),
        Some("Time expired while validating this exercise.")
    );
    let refused = prepare(Some(NO_ORDER), over, &open).expect("a reason, not a failure");
    assert_eq!(refused.err().as_deref(), Some(OUT_OF_TIME));
    assert_eq!(drawn.get(), 2, "the search ends with the next candidate");

    let later = over + PREPARATION;
    for deadline in [over, later] {
        let stopped = prepare(Some(NO_ORDER), deadline, &closed);
        assert_eq!(stopped.err().as_deref(), Some(CLOSED));
    }
    // With time left, a grader that fails is a failure.
    assert!(prepare(Some(NO_ORDER), later, &open).is_err());

    // An exercise was found, but there is no time for the function's other
    // tests. Asking again can help, so this is not a refusal either.
    let m = generate(&repo, &files, id, 2, Some("parsons")).expect("an ordering");
    let mut checks = Preflight::new(&sandbox, &snapshot, over, &open);
    let mut knows = |edit, verdict| checks.seen.insert((m.test.clone(), edit), verdict);
    knows(None, verdict("passed", false));
    knows(Some(m.coverage_control().clone()), verdict("failed", true));
    for swap in m.controls() {
        knows(Some(swap), verdict("failed", false));
    }
    let found = checks.prepare([Err(NO_ORDER.to_owned()), Ok(m)].into_iter());
    assert_eq!(
        found.err().as_deref(),
        Some("Time expired while validating this exercise.")
    );
}

/// What the grader says after it ran one test.
fn verdict(outcome: &str, probe: bool) -> super::super::runner::Verdict {
    super::super::runner::Verdict {
        outcome: outcome.into(),
        passed: u32::from(outcome == "passed"),
        failed: u32::from(outcome == "failed"),
        probe,
        reason: None,
        case: Some("c".repeat(64)),
    }
}

/// A busy computer can cut a test short before it gives a verdict. Its own
/// exercise is then refused, but it still has to judge the answers to
/// another one, so it is asked again. Any verdict it did give is remembered.
#[test]
fn a_test_without_a_verdict_is_asked_again_before_it_is_left_out() {
    use super::super::{Preflight, Stop, runner::Sandbox, snapshot::Snapshot};
    let (_fixture, repo, files, id) = fixture();
    let snapshot = Snapshot::new(&repo, &files).expect("snapshot");
    let sandbox = Sandbox::without_docker();
    let stop = Stop::default();
    let m = generate(&repo, &files, id, 2, Some("parsons")).expect("an ordering");
    let [other] = m.others.as_slice() else {
        panic!("one other test: {:?}", m.others);
    };
    let judges = |outcome: &str| {
        let over = std::time::Instant::now();
        let mut checks = Preflight::new(&sandbox, &snapshot, over, &stop);
        let run = TestRun {
            selector: Some(other.clone()),
            ..m.test.clone()
        };
        checks.seen.insert((run, None), verdict(outcome, false));
        checks.other_tests(&m).map(|others| others.len())
    };
    assert_eq!(judges("passed"), Ok(1));
    assert_eq!(judges("failed"), Ok(0));
    // No time is left here, so asking again shows as an error.
    let again = judges("unavailable");
    assert!(again.is_err(), "{again:?}");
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

/// One of the 74 functions the benchmark runs of 2026-12-03 issued an
/// exercise for, at its pinned revision.
struct Reviewed {
    project: String,
    head: String,
    path: String,
    start: usize,
    /// The kind issued then, where the stored row says.
    kind: Option<String>,
}

fn reviewed_sample(workspace: &std::path::Path) -> Vec<Reviewed> {
    let mut issued = std::collections::BTreeMap::new();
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
    issued
        .into_iter()
        .map(|((project, head, path, start), kind)| Reviewed {
            project,
            head,
            path,
            start,
            kind,
        })
        .collect()
}

/// The share of tries a script passes, at the least, when it only matches
/// names: it puts each statement after one that sets or changes a name it
/// uses, and nothing after a `return`. It picks one of the orders with the
/// most such links, so where the names allow one order only, it finds it
/// without knowing what the code is for. Only the original order counts as a
/// pass here, though the test might accept another.
fn passes_by_following_names(m: &Mission, entry: &FileEntry) -> f64 {
    let leaves = |choice: &str| {
        let word = choice
            .trim_start()
            .split(|c: char| !c.is_alphanumeric() && !matches!(c, '_' | '$'));
        let keywords = ["return", "raise", "throw", "break", "continue"];
        word.take(1).any(|word| keywords.contains(&word))
    };
    let mut links: HashMap<usize, Vec<bool>> = HashMap::new();
    for order in permutations(m.prompt.choices.len()) {
        let (_, before) = order.split_last().expect("statements");
        if before.iter().any(|&i| leaves(&m.prompt.choices[i])) {
            continue;
        }
        let edit = m.attempt(&Answer::Order(order)).expect("an order");
        let text = String::from_utf8(edit.contents.clone()).expect("source");
        let function = structure::callables(entry, &text)
            .into_iter()
            .map(|f| f.declaration)
            .filter(|declaration| declaration.contains(&m.region.start))
            .min_by_key(|declaration| declaration.len())
            .expect("the function of the statements");
        // The block that holds the four comes before any block inside them.
        // Links to the statements around the four count too: they are shown.
        let linked = structure::blocks(entry, &text, &function, MAX_ORDER_BYTES)
            .into_iter()
            .find(|block| {
                block
                    .iter()
                    .any(|step| m.region.contains(&step.range.start))
            })
            .expect("the block of the statements")
            .iter()
            .filter(|step| step.link > Link::None)
            .count();
        links
            .entry(linked)
            .or_default()
            .push(edit.contents == m.base.contents);
    }
    let best = links.into_iter().max_by_key(|(linked, _)| *linked);
    best.map_or(0.0, |(_, right)| {
        right.iter().filter(|&&r| r).count() as f64 / right.len() as f64
    })
}

/// The replay reports what such a script can expect, so it has to find the
/// order where the names allow no other, and to guess where they do.
#[test]
fn following_names_finds_the_only_order_they_allow() {
    let (_fixture, repo, files, id) = project(&[
        (
            "stock.py",
            "def code(raw):\n    return_text = raw.strip()\n    words = return_text.split()\n    first = words[0]\n    return first.upper()\n\ndef pair(raw):\n    left = raw.strip()\n    right = raw.upper()\n    both = left + right\n    return both\n",
        ),
        (
            "test_stock.py",
            "from stock import code, pair\n\ndef test_code():\n    assert code(' ab c ') == 'AB'\n\ndef test_pair():\n    assert pair('a ') == 'aA '\n",
        ),
    ]);
    let share = |line| {
        let m = generate(&repo, &files, id, line, Some("parsons")).expect("an ordering");
        passes_by_following_names(&m, &files.entries[id])
    };
    assert_eq!(share(2), 1.0);
    // `left` and `right` can trade places as far as the names go.
    assert_eq!(share(8), 0.5);
}

/// What this code makes of one function of the sample.
#[derive(Default)]
struct Today {
    kind: Option<String>,
    /// The first exercise built for it in the kind issued then.
    order: Option<usize>,
    by_names: f64,
    value: Option<String>,
    repair: bool,
    /// No prediction, because every value its tests check is on screen.
    answer_shown: bool,
    /// The value it hides can be copied from the screen.
    copied: bool,
    /// Nothing in that kind, but something in another.
    elsewhere: bool,
    /// With the grader: what asking for each kind came to.
    ordering: Option<Asked>,
    prediction: Option<Asked>,
}

/// The replay waits this many times as long as the map does. A busy computer
/// runs the tests slowly, and the counts should not depend on that. Requests
/// the map would have given up on are counted apart.
const PATIENCE: u32 = 5;

/// A computer that is short of memory can also cut a test short or fail the
/// grader. That says nothing about the function, so the replay asks again, up
/// to this many times in all.
const TRIES: usize = 3;

/// What asking for one kind of exercise came to.
struct Asked {
    seconds: f64,
    /// Runs of a project test in the grader.
    runs: usize,
    /// Why there is no exercise of this kind. None: one is offered.
    refused: Option<String>,
    /// The share of tries `passes_by_following_names` gives an ordering.
    by_names: f64,
    /// The grader failed or cut a test short, which says nothing about the
    /// function.
    failed: bool,
}

type Grader<'a> = (
    &'a super::super::runner::Sandbox,
    &'a super::super::snapshot::Snapshot,
);

fn examine(f: &Reviewed, repo: &Repository, files: &Files, grader: Option<Grader<'_>>) -> Today {
    let id = files
        .entries
        .iter()
        .position(|e| e.path == f.path)
        .expect("the issued path at its pinned revision");
    let build = |kind: Option<&str>| match candidates(repo, files, id, f.start, kind) {
        Ok(all) => all.collect(),
        Err(e) => vec![Err(e)],
    };
    let mut today = Today {
        kind: f.kind.clone(),
        ..Today::default()
    };
    let built = build(f.kind.as_deref());
    today.answer_shown = built
        .iter()
        .any(|r| r.as_ref().err().is_some_and(|e| e == ANSWER_ON_SCREEN));
    match built.into_iter().find_map(Result::ok) {
        None => today.elsewhere = build(None).iter().any(Result::is_ok),
        Some(m) => {
            assert!(m.prompt.kind == "parsons" || m.prompt.choices.is_empty());
            match m.solution() {
                Answer::Order(order) => {
                    today.order = Some(order.len());
                    today.by_names = passes_by_following_names(&m, &files.entries[id]);
                }
                Answer::Text(_) if m.prompt.kind == "refix" => today.repair = true,
                Answer::Text(value) => {
                    // A script sees the test lines, the function and the
                    // test's name, and types every value written there.
                    let seen = [
                        m.prompt.snippet.as_str(),
                        m.prompt.context.as_deref().unwrap_or_default(),
                        m.test.selector.as_deref().unwrap_or_default(),
                    ];
                    today.copied = copies(&seen).iter().any(|c| same_value(c, &value));
                    today.value = Some(value.trim().to_owned());
                }
            }
        }
    }
    if let Some((sandbox, snapshot)) = grader {
        // As the map does after a click, only with more patience.
        let ask_once = |kind: &str| {
            use super::super::{PREPARATION, Preflight, Stop, runner::CUT_SHORT};
            let started = std::time::Instant::now();
            let stop = Stop::default();
            let enough = PATIENCE * PREPARATION;
            let mut checks = Preflight::new(sandbox, snapshot, started + enough, &stop);
            let ready = match candidates(repo, files, id, f.start, Some(kind)) {
                Ok(all) => checks.prepare(all),
                Err(e) => Ok(Err(e)),
            };
            let seconds = started.elapsed().as_secs_f64();
            let (outcome, by_names) = match &ready {
                Ok(Ok(ready)) => (
                    format!("offered, graded by {:?}", ready.mission.test.selector),
                    match kind {
                        "parsons" => passes_by_following_names(&ready.mission, &files.entries[id]),
                        _ => 0.0,
                    },
                ),
                Ok(Err(reason)) | Err(reason) => (reason.clone(), 0.0),
            };
            eprintln!(
                "{} {}:{} {kind} after {} test runs and {seconds:.1} s: {outcome}",
                f.project,
                f.path,
                f.start,
                checks.seen.len()
            );
            Asked {
                seconds,
                runs: checks.seen.len(),
                refused: (!matches!(ready, Ok(Ok(_)))).then_some(outcome),
                by_names,
                failed: ready.is_err()
                    || seconds >= enough.as_secs_f64()
                    || checks.seen.values().any(|v| v.reason == Some(CUT_SHORT)),
            }
        };
        let ask = |kind: &str| {
            let mut tries = std::iter::repeat_with(|| ask_once(kind)).take(TRIES);
            let mut asked = tries.next()?;
            while asked.failed
                && let Some(again) = tries.next()
            {
                asked = again;
            }
            Some(asked)
        };
        today.ordering = ask("parsons");
        today.prediction = ask("predict");
    }
    today
}

/// Rebuilds with this code each of the 74 exercises that the benchmark runs
/// of 2026-12-03 issued, and counts what a script answering only from what
/// the prompt shows can now expect to pass. Counting choices needs no
/// grading, so this needs the pinned corpus but not Docker:
///
/// `cargo test -p fogline --bin fogline -- --ignored --nocapture guessing_on_the_reviewed_sample`
///
/// With `FOGLINE_DRILL_GRADE=1` and the local grader, it also prepares an
/// ordering and a prediction for each function the way the map does, though
/// with more patience, and counts how many it can offer. It examines three
/// functions at a time.
#[test]
#[ignore = "rebuilds the reviewed sample from the pinned corpus in bench/repos"]
fn guessing_on_the_reviewed_sample() {
    use std::path::{Path, PathBuf};
    use std::sync::{
        Mutex,
        atomic::{AtomicUsize, Ordering},
    };
    let workspace = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let corpus = std::env::var_os("FOGLINE_DRILL_CORPUS")
        .map_or_else(|| workspace.join("bench/repos"), PathBuf::from);
    let sample = reviewed_sample(&workspace);
    let sandbox = (std::env::var_os("FOGLINE_DRILL_GRADE").is_some_and(|v| v == "1"))
        .then(|| super::super::runner::Sandbox::connect().expect("local grader"));
    let mut opened = HashMap::new();
    for f in &sample {
        opened.entry((&f.project, &f.head)).or_insert_with(|| {
            let repo = super::benchmark::pinned_repo(&workspace, &corpus, &f.project, &f.head);
            let files = fogline_core::files::list(&repo).expect("files");
            let snapshot = sandbox
                .as_ref()
                .map(|_| super::super::snapshot::Snapshot::new(&repo, &files).expect("snapshot"));
            (repo, files, snapshot)
        });
    }
    let next = AtomicUsize::new(0);
    let done = Mutex::new(vec![]);
    std::thread::scope(|scope| {
        for _ in 0..3 {
            scope.spawn(|| {
                while let Some(f) = sample.get(next.fetch_add(1, Ordering::Relaxed)) {
                    let (repo, files, snapshot) = &opened[&(&f.project, &f.head)];
                    let today = examine(f, repo, files, sandbox.as_ref().zip(snapshot.as_ref()));
                    done.lock().expect("results").push(today);
                }
            });
        }
    });
    let done = done.into_inner().expect("results");
    assert_eq!(done.len(), 74);

    let orders: Vec<usize> = done.iter().filter_map(|f| f.order).collect();
    let predictions: Vec<&String> = done.iter().filter_map(|f| f.value.as_ref()).collect();
    let repairs = done.iter().filter(|f| f.repair).count();
    let copied = done.iter().filter(|f| f.copied).count();
    let rebuilt = orders.len() + predictions.len() + repairs;
    let factorial = |n: usize| (1..=n).map(|k| k as f64).product::<f64>();
    let by_position: f64 = orders.iter().map(|&n| 1.0 / factorial(n)).sum();
    let mut values: HashMap<&str, usize> = HashMap::new();
    for &value in &predictions {
        *values.entry(value).or_default() += 1;
    }
    let (common, by_constant) = values
        .iter()
        .max_by_key(|&(value, count)| (count, std::cmp::Reverse(value)))
        .map_or(("", 0), |(value, &count)| (value, count));
    eprintln!(
        "rebuilt {rebuilt} of 74: {} orderings ({} to {} statements), {} predictions, {repairs} repairs; {} no longer offered in that kind, {} of them in another",
        orders.len(),
        orders.iter().min().unwrap_or(&0),
        orders.iter().max().unwrap_or(&0),
        predictions.len(),
        74 - rebuilt,
        done.iter().filter(|f| f.elsewhere).count(),
    );
    eprintln!(
        "a script answering from positions alone expects {by_position:.2} passes; typing 0, 1, -1, None, [] or '' passes none; the value most common in hindsight ({common}) passes {by_constant} of {} predictions; repairs offer nothing to pick",
        predictions.len()
    );
    eprintln!(
        "a script that puts each statement after one that sets or changes a name it uses expects at least {:.1} passes of the {} orderings",
        done.iter().map(|f| f.by_names).sum::<f64>(),
        orders.len()
    );
    eprintln!(
        "{} predictions are declined because each value their test checks is on screen; copying any value shown on screen passes {copied} of the {} rebuilt",
        done.iter()
            .filter(|f| f.answer_shown && f.value.is_none())
            .count(),
        predictions.len()
    );
    if sandbox.is_some() {
        report_offers(&done);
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

fn report_offers(done: &[Today]) {
    let offered = |asked: &Option<Asked>| asked.as_ref().is_some_and(|a| a.refused.is_none());
    let line = |name: &str, rows: &[&Today]| {
        let count = |which: fn(&str, bool, bool) -> bool| {
            rows.iter()
                .filter(|f| {
                    let kind = f.kind.as_deref().unwrap_or_default();
                    which(kind, offered(&f.ordering), offered(&f.prediction))
                })
                .count()
        };
        eprintln!(
            "with the local grader, {name}: {} issued before, {} still offered in that kind, {} offered an ordering, {} offered an exercise",
            rows.len(),
            count(|kind, order, value| match kind {
                "parsons" => order,
                "predict" => value,
                _ => order || value,
            }),
            count(|_, order, _| order),
            count(|_, order, value| order || value),
        );
    };
    for (name, kind) in [
        ("orderings", Some("parsons")),
        ("predictions", Some("predict")),
        ("kind not recorded", None),
    ] {
        let rows: Vec<_> = done.iter().filter(|f| f.kind.as_deref() == kind).collect();
        line(name, &rows);
    }
    line("all", &done.iter().collect::<Vec<_>>());
    let mut reasons = std::collections::BTreeMap::new();
    for f in done.iter().filter(|f| f.kind.as_deref() == Some("parsons")) {
        if let Some(reason) = f.ordering.as_ref().and_then(|a| a.refused.as_ref()) {
            *reasons.entry(reason).or_insert(0) += 1;
        }
    }
    for (reason, count) in reasons {
        eprintln!("{count} of the orderings issued before end with: {reason}");
    }
    let orderings: Vec<&Asked> = done.iter().filter_map(|f| f.ordering.as_ref()).collect();
    eprintln!(
        "the script that follows names expects at least {:.1} passes of the orderings offered",
        orderings.iter().map(|a| a.by_names).sum::<f64>()
    );
    for (wanted, outcome) in [(true, "finding"), (false, "ruling out")] {
        let spent = |on: fn(&Asked) -> f64| {
            let mut all: Vec<f64> = orderings
                .iter()
                .filter(|a| a.refused.is_none() == wanted)
                .map(|a| on(a))
                .collect();
            all.sort_by(f64::total_cmp);
            let median = all.get(all.len() / 2).copied().unwrap_or_default();
            (all.len(), median, all.last().copied().unwrap_or_default())
        };
        let (functions, runs, most) = spent(|a| a.runs as f64);
        let (_, seconds, longest) = spent(|a| a.seconds);
        eprintln!(
            "{outcome} an ordering for {functions} functions took a median of {runs} test runs and {seconds:.1} s, and at most {most} runs and {longest:.1} s"
        );
    }
    let limit = super::super::PREPARATION.as_secs_f64();
    let asked = || {
        done.iter()
            .flat_map(|f| [&f.ordering, &f.prediction])
            .flatten()
    };
    let late = || asked().filter(|a| a.seconds >= limit);
    eprintln!(
        "{} of the {} requests took longer than the {limit} seconds the map allows, {} of them with an exercise at the end",
        late().count(),
        asked().count(),
        late().filter(|a| a.refused.is_none()).count(),
    );
    eprintln!(
        "{} of them failed or had a test cut short, {TRIES} times each; if any, the counts above may be too low, so run this again on a quieter computer",
        asked().filter(|a| a.failed).count()
    );
}
