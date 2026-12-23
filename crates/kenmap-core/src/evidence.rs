//! Evidence that survives in the local checkout. Discard identities before
//! serializing and keep time buckets sparse, even for centuries-old dates.
use std::collections::{BTreeMap, BTreeSet, HashMap};

use serde::Serialize;

use crate::aggregate::{self, PathHistory};
use crate::attribution::{self, Class};
use crate::bundle::month_of;
use crate::files::Files;
use crate::history::{Commit, History};
use crate::records::{self, Contributor};

#[derive(Debug, Default, Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct Region {
    /// Evidence model v2 score before device-local exercises. Older maps omit it.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "bundle-schema", schemars(with = "f64"))]
    pub score: Option<f64>,
    /// Lines explicitly described as human by the resolved records at HEAD.
    pub human_lines: u64,
    /// Lines explicitly described as AI by those records. Absent from earlier maps.
    #[serde(skip_serializing_if = "is_zero")]
    pub agent_lines: u64,
    /// Latest eligible non-merge unsigned edit replacing text (both adds and deletes).
    pub edit_at: Option<i64>,
    /// Latest eligible text change with a distinct reviewer in its trailing entries.
    pub review_at: Option<i64>,
    /// Largest number of distinct changing commits by one known email.
    pub top_commits: u64,
    /// Triples: month index, additions, agent-attributed additions.
    pub months: Vec<u64>,
}

pub const MODEL: &str = "kenmap.evidence/2";

/// Full weight belongs to exact passed lines. A human line record describes
/// authorship; a review trailer describes engagement with a file change.
pub fn score(
    lines: i64,
    human: u64,
    review_at: Option<i64>,
    head: i64,
    passed: u64,
) -> Option<f64> {
    let lines = u64::try_from(lines).ok().filter(|&n| n > 0)?;
    let verified = passed.min(lines);
    // Only aggregate human coverage is carried in the bundle. Assume all
    // possible overlap to avoid awarding credit twice for the same line.
    let human = human.min(lines).saturating_sub(verified);
    let review = review_at.filter(|&t| t > 0 && t <= head).map_or(0.0, |t| {
        0.35 * 2.0_f64.powf(-(head.abs_diff(t) as f64) / (86400.0 * 365.0))
    });
    Some(
        (verified as f64
            + human as f64 * 0.55_f64.max(review)
            + (lines - verified - human) as f64 * review)
            / lines as f64,
    )
}

fn is_zero(count: &u64) -> bool {
    *count == 0
}

/// Disjoint explicit ranges at HEAD. Uncovered lines have neither class.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct RecordedLines {
    pub human: u64,
    pub agent: u64,
}

/// Resolve the same pinned HEAD records used by the source reader.
pub fn recorded_at_head(
    files: &Files,
    note: Option<&records::Records>,
    trace: Option<&records::Records>,
) -> Vec<RecordedLines> {
    if note.is_none() && trace.is_none() {
        return vec![RecordedLines::default(); files.entries.len()];
    }
    files
        .entries
        .iter()
        .map(|file| {
            let path = file.git_path();
            let n = note
                .and_then(|r| r.get(path))
                .map(Vec::as_slice)
                .unwrap_or_default();
            let t = trace
                .and_then(|r| r.get(path))
                .map(Vec::as_slice)
                .unwrap_or_default();
            // The two inputs can cover different, overlapping ranges. Resolve
            // once per interval boundary, without expanding records into lines.
            let mut boundaries: Vec<_> = n
                .iter()
                .chain(t)
                .flat_map(|s| [s.lines.start, s.lines.end])
                .collect();
            boundaries.sort_unstable();
            boundaries.dedup();
            let mut count = RecordedLines::default();
            for region in boundaries.windows(2) {
                let start = region[0];
                let len = (region[1] - start) as u64;
                match records::combine(records::at(n, start), records::at(t, start)) {
                    Some((_, Contributor::Human)) => count.human += len,
                    Some((_, Contributor::Ai)) => count.agent += len,
                    _ => {}
                }
            }
            count
        })
        .collect()
}

/// Restrict review evidence to a trailing block of trailers. A signed-off-by
/// is a certification of origin and does not establish review.
fn independent_review(c: &Commit) -> bool {
    let mut lines = c.message.trim_end().lines().rev();
    let mut reviewers = Vec::new();
    for line in lines.by_ref() {
        if line.trim().is_empty() {
            break;
        }
        let Some((key, value)) = line.split_once(':') else {
            return false;
        };
        if key.is_empty() || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
            return false;
        }
        if (key.eq_ignore_ascii_case("reviewed-by") || key.eq_ignore_ascii_case("approved-by"))
            && let Some((name, email)) = review_identity(value)
            && !attribution::machine_identity(name, email)
        {
            reviewers.push((name, email));
        }
    }
    if reviewers.is_empty()
        || !lines.any(|line| !line.trim().is_empty())
        || !valid_email(c.author_email.trim())
    {
        return false;
    }
    // A second author can also appear in the body of a squash commit. Different
    // spellings of the same person's address remain an unavoidable limitation.
    let coauthors = c.message.lines().filter_map(|line| {
        let (key, value) = line.trim().split_once(':')?;
        key.eq_ignore_ascii_case("co-authored-by")
            .then_some(value.trim())
    });
    reviewers.into_iter().any(|(name, email)| {
        let same_identity = |other_name: &str, other_email: &str| {
            email.eq_ignore_ascii_case(other_email)
                || (!name.is_empty() && name.eq_ignore_ascii_case(other_name))
        };
        !same_identity(c.author_name.trim(), c.author_email.trim())
            && !coauthors.clone().any(|value| {
                let (n, e) = review_identity(value).unwrap_or((value, value));
                same_identity(n, e)
            })
    })
}

fn valid_email(email: &str) -> bool {
    email.split_once('@').is_some_and(|(local, domain)| {
        !local.is_empty()
            && !domain.is_empty()
            && !domain.contains('@')
            && !email.contains(['<', '>'])
            && !email.chars().any(char::is_whitespace)
    })
}

fn review_identity(value: &str) -> Option<(&str, &str)> {
    let (name, email) = value.trim().strip_suffix('>')?.split_once('<')?;
    let email = email.trim();
    valid_email(email).then_some((name.trim(), email))
}

pub fn regions<'a>(
    history: &'a History,
    files: &Files,
    recorded: &[RecordedLines],
    head_time: i64,
) -> (BTreeMap<&'a str, PathHistory>, Vec<Region>) {
    // FileColumns emits path order even when its input inventory is unsorted.
    let mut entries: Vec<_> = files.entries.iter().zip(recorded).collect();
    entries.sort_by(|(a, _), (b, _)| a.path.cmp(&b.path));
    let ids: HashMap<_, _> = entries
        .iter()
        .enumerate()
        .map(|(i, (f, _))| (f.path.as_str(), i))
        .collect();
    let mut regions: Vec<_> = entries
        .iter()
        .map(|(_, lines)| Region {
            human_lines: lines.human,
            agent_lines: lines.agent,
            ..Region::default()
        })
        .collect();
    let mut authors = HashMap::new();
    let mut activity = BTreeMap::new();
    let months: BTreeSet<_> = history
        .commits
        .iter()
        .map(|c| month_of(c.author_time))
        .collect();
    let months: BTreeMap<_, _> = months
        .into_iter()
        .enumerate()
        .map(|(i, m)| (m, i as u64))
        .collect();
    let reviews: Vec<_> = history.commits.iter().map(independent_review).collect();
    let paths = aggregate::by_path_with(history, |ci, class, path, change| {
        let Some(&i) = ids.get(path) else { return };
        let c = &history.commits[ci];
        let r = &mut regions[i];
        // Filter before taking either maximum. A future author date must not
        // hide an older edit or review that was already eligible at HEAD.
        if (1..=head_time).contains(&c.author_time) && !c.is_merge() && !change.binary {
            if reviews[ci] && (change.added > 0 || change.deleted > 0) {
                r.review_at = r.review_at.max(Some(c.author_time));
            }
            if class == Class::Unsigned && change.added > 0 && change.deleted > 0 {
                r.edit_at = r.edit_at.max(Some(c.author_time));
            }
        }
        if !c.author_email.is_empty() {
            let (count, last) = authors
                .entry((i, c.author_email.as_str()))
                .or_insert((0, None));
            if *last != Some(ci) {
                *count += 1;
                *last = Some(ci);
                r.top_commits = r.top_commits.max(*count);
            }
        }
        if change.added == 0 {
            return;
        }
        let (added, agent) = activity
            .entry((i, months[&month_of(c.author_time)]))
            .or_insert((0, 0));
        *added += change.added;
        if class == Class::AgentAttributed {
            *agent += change.added;
        }
    });
    for ((id, month), (added, agent)) in activity {
        regions[id].months.extend([month, added, agent]);
    }
    for ((entry, _), region) in entries.iter().zip(&mut regions) {
        if region.human_lines > 0 || paths.contains_key(entry.path.as_str()) {
            region.score = score(
                entry.lines,
                region.human_lines,
                region.review_at,
                head_time,
                0,
            );
        }
    }
    (paths, regions)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn evidence_v2_matches_the_viewer_contract() {
        #[derive(serde::Deserialize)]
        struct Cases {
            model: String,
            head: i64,
            cases: Vec<Case>,
        }
        #[derive(serde::Deserialize)]
        struct Case {
            name: String,
            lines: i64,
            human: u64,
            review: Option<i64>,
            passed: u64,
            expected: Option<f64>,
        }
        let examples: Cases =
            serde_json::from_str(include_str!("../../../tests/evidence-v2.json")).unwrap();
        assert_eq!(examples.model, MODEL);
        for case in examples.cases {
            let actual = score(
                case.lines,
                case.human,
                case.review,
                examples.head,
                case.passed,
            );
            match (actual, case.expected) {
                (Some(a), Some(b)) => assert!((a - b).abs() < 1e-12, "{}", case.name),
                (a, b) => assert_eq!(a, b, "{}", case.name),
            }
        }
    }

    fn change(msg: &str) -> Commit {
        Commit {
            id: "a".repeat(40),
            parents: 1,
            shallow_boundary: false,
            author_name: "Fixture Author".into(),
            author_email: "author@example.invalid".into(),
            author_time: 1_800_000_000,
            commit_time: 0,
            message: msg.into(),
            changes: vec![],
        }
    }
    #[test]
    fn counts_only_explicit_disjoint_coverage_in_the_pinned_note()
    -> Result<(), Box<dyn std::error::Error>> {
        use kenmap_testkit::{Identity, RepoBuilder};

        let builder = RepoBuilder::new()?;
        builder.write("code", "1\n2\n3\n4\n5\n")?;
        builder.write("other", "unchanged\n")?;
        let head = builder.commit(
            Identity {
                name: "Fixture",
                email: "test@example.invalid",
            },
            1_800_000_000,
            "Add fixture",
        )?;
        let fixture = builder.finish()?;
        let repo = crate::repo::discover(&fixture.path())?;
        let files = crate::files::list(&repo)?;
        assert_eq!(
            recorded_at_head(&files, None, None),
            [RecordedLines::default(); 2]
        );
        let note = concat!(
            "code\n  h_0123456789abcd 1-4\n  0123456 2-3\n---\n",
            r#"{"schema_version":"authorship/3.0.0","base_commit_sha":"","humans":{"h_0123456789abcd":{}},"prompts":{"0123456":{}}}"#
        );
        fixture.git([
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=test@example.invalid",
            "notes",
            "--ref=refs/notes/ai",
            "add",
            "-m",
            note,
            &head,
        ])?;
        let notes = records::note_index(&repo, [head.as_str()])?;
        let paths = files.entries.iter().map(|f| f.git_path()).collect();
        let note = records::read_note(&repo, &notes[&head], &files.entries, &paths)?;
        assert_eq!(
            recorded_at_head(&files, Some(&note), None),
            [
                RecordedLines { human: 2, agent: 2 },
                RecordedLines::default()
            ]
        );
        Ok(())
    }

    #[test]
    fn independent_review_requires_a_distinct_reviewer_in_a_trailer_block() {
        assert!(independent_review(&change(
            "Fix parser\n\nReviewed-by: Reviewer <r@example.invalid>\nSigned-off-by: Fixture Author <author@example.invalid>"
        )));
        assert!(independent_review(&change(
            "Fix parser\r\n\r\nReviewed-by: Fixture Author <author@example.invalid>\r\nApproved-by: Other <other@example.invalid>\r\n"
        )));
        for message in [
            "Reviewed-by: Reviewer <r@example.invalid>",
            "Fix parser\n\nReviewed-by: Alias <CODEX@openai.com>",
            "Fix parser\n\nReviewed-by: Alias <987+COPILOT@users.noreply.github.com>",
            "Fix parser\n\nApproved-by: checks <123+checks[bot]@users.noreply.github.com>",
            "Fix parser\n\nReviewed-by: Alias <two addresses@example.invalid>",
            "Fix parser\n\nReviewed-by: Alias <@>",
            "Fix parser\n\nReviewed-by: Fixture Author <alias@example.invalid>",
            "Fix parser\n\nCo-authored-by: Coauthor <co@example.invalid>\nReviewed-by: Alias <CO@example.invalid>",
            "Squash\n\n    Co-authored-by: Coauthor <co@example.invalid>\n\nApproved-by: Coauthor <alias@example.invalid>",
            "Fix parser\nReviewed-by: Reviewer <r@example.invalid>\nmore prose",
            "Fix parser\n\nReviewed-by: Me <AUTHOR@example.invalid>",
            "Fix parser\n\nReviewed-by: checks[bot] <checks@example.invalid>",
            "Fix parser\n\nCo-authored-by: Reviewer <r@example.invalid>",
        ] {
            assert!(!independent_review(&change(message)));
        }
    }
}
