//! A refix restores an actual previous implementation of the same callable.
//! The current source must match the fixing revision and the runner must
//! observe a real test failure on the parent implementation before offering it.
use super::*;

pub(super) fn recipe(
    repo: &Repository,
    entry: &FileEntry,
    text: &str,
    func: &Callable,
    prompt: &mut Prompt,
) -> Result<Recipe, String> {
    let history = git_bytes(
        repo,
        &[
            "--literal-pathspecs",
            "log",
            "--no-show-signature",
            "--no-notes",
            "--max-count=32",
            "--format=%H%x09%P%x09%s",
            &repo.head,
            "--",
            &entry.path,
        ],
    )?;
    let current = &text[func.declaration.clone()];
    if current.len() > 8192 {
        return Err("This function is too large for a short historical repair.".into());
    }
    let same_name = |f: &Callable| f.symbol.name == func.symbol.name;
    let mut checked = 0;
    for record in String::from_utf8_lossy(&history).lines() {
        let mut fields = record.splitn(3, '\t');
        let (Some(sha), Some(parent), Some(subject)) =
            (fields.next(), fields.next(), fields.next())
        else {
            continue;
        };
        if parent.is_empty()
            || parent.contains(' ')
            || !subject
                .split(|c: char| !c.is_ascii_alphabetic())
                .any(|word| {
                    matches!(
                        word.to_ascii_lowercase().as_str(),
                        "fix" | "fixed" | "fixes" | "bugfix" | "regression"
                    )
                })
        {
            continue;
        }
        if checked >= 8 {
            break;
        }
        checked += 1;
        let Some(after) = revision_file(repo, sha, &entry.path) else {
            continue;
        };
        let afters = structure::callables(entry, &after);
        if !afters
            .iter()
            .any(|f| same_name(f) && after[f.declaration.clone()] == *current)
        {
            continue;
        }
        let Some(before) = revision_file(repo, parent, &entry.path) else {
            continue;
        };
        let befores = structure::callables(entry, &before);
        let mut old = befores.iter().filter(|f| same_name(f));
        let Some(found) = old.next() else { continue };
        if old.next().is_some() {
            continue;
        }
        let prior = &before[found.declaration.clone()];
        if prior == current || prior.len() > 8192 {
            continue;
        }
        let good: Vec<&str> = current.split_inclusive('\n').collect();
        let bad: Vec<&str> = prior.split_inclusive('\n').collect();
        let equal_start = good.iter().zip(&bad).take_while(|(a, b)| a == b).count();
        let good = &good[equal_start..];
        let bad = &bad[equal_start..];
        let equal_end = good
            .iter()
            .rev()
            .zip(bad.iter().rev())
            .take_while(|(a, b)| a == b)
            .count();
        let repair = good[..good.len() - equal_end].concat();
        let broken = bad[..bad.len() - equal_end].concat();
        if repair.len().max(broken.len()) > 2400
            || repair.trim().is_empty()
            || broken.trim().is_empty()
        {
            continue;
        }
        let start = func.declaration.start
            + current
                .split_inclusive('\n')
                .take(equal_start)
                .map(str::len)
                .sum::<usize>();
        prompt.kind = "refix".into();
        prompt.instruction = format!(
            "This function is shown as it was before a bug fix. Edit the lines at […] so the regression test passes. {ONE_ANSWER}"
        );
        prompt.hint = "Trace the regression test's input through these lines. Compare their conditions and returned values with what the test expects.".into();
        prompt.fix = Some(sha[..10].to_owned());
        prompt.draft = Some(broken.clone());
        // The lines to edit are shown once, in the draft, not also in place.
        let prefix = &current[..start - func.declaration.start];
        let suffix = &current[start - func.declaration.start + repair.len()..];
        prompt.snippet = format!("{prefix}    […]\n{suffix}");
        return Ok(Recipe {
            region: start..start + repair.len(),
            form: Form::Code {
                repair,
                draft: broken,
            },
            focus: vec![],
        });
    }
    Err(
        "No small historical fix for this exact function was found in the inspected history."
            .into(),
    )
}

fn revision_file(repo: &Repository, sha: &str, path: &str) -> Option<String> {
    let spec = format!("{sha}:{path}");
    let size = git_bytes(repo, &["cat-file", "-s", &spec]).ok()?;
    if std::str::from_utf8(&size)
        .ok()?
        .trim()
        .parse::<u64>()
        .ok()?
        > MAX_BLOB
    {
        return None;
    }
    String::from_utf8(git_bytes(repo, &["cat-file", "blob", &spec]).ok()?).ok()
}
