//! Test selectors and working directories are derived from pinned, tracked files.
use super::*;
use std::collections::HashSet;

/// How many other tests in the selected test's file an answer that edits the
/// function must also pass. Each one is a container run when the exercise is
/// prepared and again when it is graded, so the number is bounded.
pub(super) const MAX_OTHER_TESTS: usize = 4;

// Search only pinned test blobs, including files too far away from a source
// module for filename similarity to find them. The byte limit and the 48-file
// parser budget still apply. A missing search result leaves filename discovery
// available for tests that exercise the function indirectly.
fn referencing_tests(repo: &Repository, symbols: &[&str], runner: Runner) -> HashSet<String> {
    if symbols.is_empty() {
        return HashSet::new();
    }
    let mut args = vec![
        "-c",
        "grep.threads=2",
        "grep",
        "--no-textconv",
        "-I",
        "-l",
        "-z",
        "-F",
        "-w",
    ];
    for &name in symbols {
        args.extend(["-e", name]);
    }
    args.extend([repo.head.as_str(), "--"]);
    if runner == Runner::Pytest {
        args.extend([
            ":(glob)**/test_*.py",
            ":(glob)**/*_test.py",
            ":(glob)**/tests.py",
        ]);
    } else {
        args.extend([
            ":(glob)**/*.test.*",
            ":(glob)**/*.spec.*",
            ":(glob)**/__tests__/**/*",
        ]);
    }
    let Ok(bytes) = git_bytes(repo, &args) else {
        return HashSet::new();
    };
    let prefix = format!("{}:", repo.head);
    bytes
        .split(|&b| b == 0)
        .filter_map(|path| {
            std::str::from_utf8(path)
                .ok()?
                .strip_prefix(&prefix)
                .map(str::to_owned)
        })
        .collect()
}

pub(super) fn is_test(path: &str, runner: Runner) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    match runner {
        Runner::Pytest => {
            name.ends_with(".py")
                && (name.starts_with("test_") || name.ends_with("_test.py") || name == "tests.py")
        }
        Runner::Vitest | Runner::Jest => {
            (js_test_filename(name) || path.split('/').any(|dir| dir == "__tests__"))
                && matches!(
                    name.rsplit('.').next(),
                    Some("js" | "jsx" | "mjs" | "cjs" | "ts" | "tsx" | "mts" | "cts")
                )
        }
    }
}

fn js_test_filename(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    name.contains(".test.") || name.contains(".spec.")
}

pub(super) fn search<'a>(
    repo: &'a Repository,
    files: &'a Files,
    target: &FileEntry,
    func: &Callable,
    runner: Runner,
    wrappers: Vec<String>,
) -> impl Iterator<Item = Located> + 'a + use<'a> {
    let canonical = catalog::known(&target.path, &func.symbol.name);
    let target_name = func
        .constructor_class
        .as_ref()
        .unwrap_or(&func.symbol.name)
        .clone();
    // These atomic writers produce their observable result at their first
    // argument. Their genuine tests read the same bound path after the call.
    let writes_first_path = target.path == "graphify/paths.py"
        && matches!(
            target_name.as_str(),
            "write_text_atomic" | "write_json_atomic"
        );
    let path = std::path::Path::new(&target.path);
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
    let mut candidates = files
        .entries
        .iter()
        .filter(|e| is_test(&e.path, runner) && e.flags.bits() == 0 && e.bytes <= MAX_BLOB)
        .map(|e| {
            let name = e.path.rsplit('/').next().unwrap_or("");
            let same_module = name.to_lowercase().contains(&stem.to_lowercase());
            let shared = e
                .path
                .split('/')
                .zip(target.path.split('/'))
                .take_while(|(a, b)| a == b)
                .count();
            let known = canonical.is_some_and(|(p, _)| p == e.path);
            ((known, false, false, same_module, shared), e)
        })
        .collect::<Vec<_>>();
    if candidates.len() > 48 && canonical.is_none() {
        let referenced = referencing_tests(repo, &[&target_name], runner);
        let wrapper_names: Vec<_> = wrappers.iter().map(String::as_str).collect();
        let wrappers_referenced = referencing_tests(repo, &wrapper_names, runner);
        for ((_, mentions, wrapper, _, _), e) in &mut candidates {
            *mentions = referenced.contains(&e.path);
            *wrapper = wrappers_referenced.contains(&e.path);
        }
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.path.cmp(&b.1.path)));
    let mut files_to_read = candidates.into_iter().take(48);
    let mut ready = std::collections::VecDeque::new();
    let mut called_through_wrapper = std::collections::VecDeque::new();
    let mut indirect = std::collections::VecDeque::new();
    std::iter::from_fn(move || {
        loop {
            if let Some(found) = ready.pop_front() {
                return Some(found);
            }
            let Some(((known, _, _, same_module, _), entry)) = files_to_read.next() else {
                return called_through_wrapper
                    .pop_front()
                    .or_else(|| indirect.pop_front());
            };
            let Ok(text) = source(repo, entry) else {
                continue;
            };
            if !known
                && !same_module
                && !text.contains(&target_name)
                && !wrappers.iter().any(|w| text.contains(w))
            {
                continue;
            }
            let mut cases =
                structure::test_cases(entry, &text, &target_name, writes_first_path, &wrappers);
            cases.sort_by_key(|case| {
                let best = canonical.is_some_and(|(p, n)| p == entry.path && n == case.name);
                let calls = contains_name(&text[case.extent.clone()], &target_name);
                std::cmp::Reverse((
                    best,
                    calls,
                    !case.expectations.is_empty(),
                    case.calls_local_caller,
                ))
            });
            let cwd = working_dir(files, &entry.path, runner);
            let selected_runner = if runner == Runner::Pytest {
                runner
            } else {
                let Some(chosen) = javascript_runner(repo, files, &cwd, &text) else {
                    continue;
                };
                if chosen == Runner::Vitest && !js_test_filename(&entry.path) {
                    continue;
                }
                chosen
            };
            let relative = if cwd == "." {
                entry.path.as_str()
            } else {
                &entry.path[cwd.len() + 1..]
            };
            let text: std::sync::Arc<str> = text.into();
            let name_of = |case: &structure::TestCase| {
                selector(
                    selected_runner,
                    if selected_runner == Runner::Jest {
                        &case.jest_name
                    } else {
                        &case.qualified_name
                    },
                )
            };
            // An answer that edits the function must pass every test in this
            // file that calls it, not only the one the exercise shows.
            let callers: Vec<String> = cases
                .iter()
                .filter(|case| contains_name(&text[case.extent.clone()], &target_name))
                .map(name_of)
                .collect();
            for case in cases {
                let direct = canonical.is_some_and(|(p, n)| p == entry.path && n == case.name)
                    || contains_name(&text[case.extent.clone()], &target_name);
                let queue = if direct {
                    &mut ready
                } else if case.calls_local_caller {
                    &mut called_through_wrapper
                } else if same_module {
                    &mut indirect
                } else {
                    continue;
                };
                if queue.len() >= 3 {
                    continue;
                }
                let own = name_of(&case);
                let others = callers
                    .iter()
                    .filter(|other| **other != own)
                    .take(MAX_OTHER_TESTS)
                    .cloned()
                    .collect();
                queue.push_back(Located {
                    full_path: entry.path.clone(),
                    text: text.clone(),
                    others,
                    run: TestRun {
                        runner: selected_runner,
                        cwd: cwd.clone(),
                        path: relative.to_owned(),
                        selector: Some(own),
                        isolated: known
                            && matches!(
                                entry.path.as_str(),
                                "apps/api/tests/unit/test_repo_manager.py"
                                    | "tests/test_atomic_writes.py"
                            ),
                    },
                    case,
                });
            }
        }
    })
    .take(3)
}

fn javascript_runner(repo: &Repository, files: &Files, cwd: &str, test: &str) -> Option<Runner> {
    for (package, runner) in [("@jest/globals", Runner::Jest), ("vitest", Runner::Vitest)] {
        // Restrict package signals to actual import/require spellings. Never
        // import or evaluate a repository's configuration on the host.
        if ["'", "\""].iter().any(|q| {
            test.contains(&format!("from {q}{package}{q}"))
                || test.contains(&format!("require({q}{package}{q})"))
        }) {
            return Some(runner);
        }
    }
    let prefix = if cwd == "." {
        String::new()
    } else {
        format!("{cwd}/")
    };
    let manifest_path = format!("{prefix}package.json");
    let manifest = files
        .entries
        .binary_search_by(|e| e.path.cmp(&manifest_path))
        .ok()
        .and_then(|i| source(repo, &files.entries[i]).ok())
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok());
    let has = |name: &str| {
        let declared = manifest.as_ref().is_some_and(|m| {
            ["devDependencies", "dependencies", "peerDependencies"]
                .iter()
                .any(|field| m[field].get(name).is_some())
        });
        declared
            || files.entries.iter().any(|e| {
                e.path
                    .strip_prefix(&format!("{prefix}{name}.config."))
                    .is_some_and(|ext| {
                        matches!(ext, "js" | "ts" | "mjs" | "cjs" | "mts" | "cts" | "json")
                    })
            })
    };
    match (has("jest"), has("vitest")) {
        (true, false) => Some(Runner::Jest),
        (false, true) => Some(Runner::Vitest),
        _ => {
            let script = manifest.as_ref()?.get("scripts")?.get("test")?.as_str()?;
            match script.split_ascii_whitespace().next()? {
                "jest" => Some(Runner::Jest),
                "vitest" => Some(Runner::Vitest),
                _ => None,
            }
        }
    }
}

fn contains_name(text: &str, name: &str) -> bool {
    text.split(|c: char| !c.is_alphanumeric() && c != '_' && c != '$')
        .any(|t| t == name)
}

fn selector(runner: Runner, name: &str) -> String {
    if runner == Runner::Pytest {
        return name.to_string();
    }
    let mut pattern = String::from("^");
    for c in name.chars() {
        if ".+*?()[]{}^$|\\".contains(c) {
            pattern.push('\\');
        }
        pattern.push(c);
    }
    pattern.push('$');
    pattern
}

fn working_dir(files: &Files, test: &str, runner: Runner) -> String {
    let marker = match runner {
        Runner::Pytest => "pyproject.toml",
        Runner::Vitest | Runner::Jest => "package.json",
    };
    for parent in std::path::Path::new(test).ancestors().skip(1) {
        let path = parent.join(marker);
        let Some(path) = path.to_str() else { continue };
        if files
            .entries
            .binary_search_by(|e| e.path.as_str().cmp(path))
            .is_ok()
        {
            let cwd = parent.to_str().unwrap_or("");
            return if cwd.is_empty() {
                ".".into()
            } else {
                cwd.to_owned()
            };
        }
    }
    ".".into()
}
