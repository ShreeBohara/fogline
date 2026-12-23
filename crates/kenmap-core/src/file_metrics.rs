//! Metrics for one selected path in the pinned snapshot.
//!
//! Surviving-line ownership groups exact, nonempty author emails recorded in
//! origin commits. The grouping is local, and commits with unavailable author
//! identity stay in the denominator. Accidental aliases and shared accounts
//! affect the grouping. These counts say nothing about who understands a file.
//!
//! Co-change and age use the current spelling of the path as recorded in
//! non-merge changes, including additions and deletions. A rename appears under
//! its destination. Work under a prior name is omitted, and reuse of a name can
//! combine unrelated histories. Only the commits touching this path contribute
//! co-changes, so the calculation does not build a repository-wide pair index.
//! A shallow clone limits both history metrics to the available commits.

use std::collections::{HashMap, HashSet};

use serde::Serialize;

use crate::history::History;

const TOP_CO_CHANGES: usize = 5;
const SECONDS_PER_DAY: u64 = 86_400;

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Share {
    pub numerator: u64,
    pub denominator: u64,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Ownership {
    pub distinct_authors: usize,
    /// Share of all surviving lines for the most represented identified author.
    /// Absent when there are no identifiable authors.
    pub largest_share: Option<Share>,
    pub unidentified_lines: u64,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct CoChange {
    pub path: String,
    pub commits: u64,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct FileMetrics {
    pub ownership: Ownership,
    /// At most five paths, sorted by descending commit count then ascending path.
    pub co_changes: Vec<CoChange>,
    /// Whole days from the earliest positive author timestamp for a recorded
    /// change at this path to the pinned HEAD committer timestamp. Dates come
    /// from commit metadata and can be skewed. A missing or inverted span is absent.
    pub age_days: Option<u64>,
    /// False when a lossy history path can collide with the selected spelling.
    pub path_history_available: bool,
}

/// Compute aggregate metrics for one selected path. Each origin is a commit ID,
/// repeated once for each surviving line that traces to that commit.
pub fn for_file<'a>(
    history: &History,
    path: impl AsRef<[u8]>,
    origins: impl IntoIterator<Item = &'a str>,
    head_committed_at: i64,
) -> FileMetrics {
    let mut origin_counts = HashMap::new();
    let mut lines = 0;
    for id in origins {
        *origin_counts.entry(id).or_insert(0) += 1;
        lines += 1;
    }

    let mut authors = HashMap::<&str, u64>::new();
    let mut identified = 0;
    let mut co_changes = HashMap::<&str, u64>::new();
    let mut changed_in_commit = HashSet::new();
    let mut earliest = None::<i64>;
    let unambiguous =
        |path: &str| !history.lossy_paths || !path.contains(char::REPLACEMENT_CHARACTER);
    let spelling = std::str::from_utf8(path.as_ref()).ok();
    let path_history_available = spelling.is_some_and(unambiguous);
    let path = spelling.unwrap_or_default();

    for commit in &history.commits {
        if !commit.shallow_boundary
            && let Some(count) = origin_counts.get(commit.id.as_str())
            && let Some(email) = commit.author_identity()
        {
            *authors.entry(email).or_default() += count;
            identified += count;
        }

        if !path_history_available
            || commit.is_merge()
            || !commit.changes.iter().any(|change| change.path == path)
        {
            continue;
        }
        if commit.author_time > 0 {
            earliest =
                Some(earliest.map_or(commit.author_time, |time| time.min(commit.author_time)));
        }
        changed_in_commit.clear();
        for change in &commit.changes {
            let other = change.path.as_str();
            if other != path && unambiguous(other) && changed_in_commit.insert(other) {
                *co_changes.entry(other).or_default() += 1;
            }
        }
    }

    // Keep only the five best entries during ranking. Borrow paths from history
    // until we know which ones need to be copied into the public result.
    let mut top = Vec::with_capacity(TOP_CO_CHANGES);
    for (path, commits) in co_changes {
        let index = top.partition_point(|&(other_path, other_count)| {
            other_count > commits || (other_count == commits && other_path < path)
        });
        if index == TOP_CO_CHANGES {
            continue;
        }
        if top.len() == TOP_CO_CHANGES {
            top.pop();
        }
        top.insert(index, (path, commits));
    }

    FileMetrics {
        ownership: Ownership {
            distinct_authors: authors.len(),
            largest_share: authors.values().max().map(|&numerator| Share {
                numerator,
                denominator: lines,
            }),
            unidentified_lines: lines - identified,
        },
        co_changes: top
            .into_iter()
            .map(|(path, commits)| CoChange {
                path: path.to_owned(),
                commits,
            })
            .collect(),
        age_days: earliest
            .filter(|&time| time <= head_committed_at)
            .map(|time| head_committed_at.abs_diff(time) / SECONDS_PER_DAY),
        path_history_available,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::{Change, Commit};

    #[test]
    fn a_lossy_selected_name_never_inherits_a_different_paths_metrics() {
        let same_display = "bad�";
        let history = History {
            commits: vec![commit("root", 0, "a", 1, &[same_display, "neighbor"])],
            lossy_paths: false,
        };
        let metrics = for_file(&history, b"bad\xff", ["root"], 200000);
        assert!(!metrics.path_history_available);
        assert!(metrics.co_changes.is_empty());
        assert_eq!(metrics.age_days, None);
        assert_eq!(metrics.ownership.distinct_authors, 1);
    }

    fn commit(id: &str, parents: usize, author: &str, day: i64, paths: &[&str]) -> Commit {
        Commit {
            id: id.to_owned(),
            parents,
            shallow_boundary: false,
            author_time: day * SECONDS_PER_DAY as i64,
            commit_time: 0,
            author_name: "Private Name".to_owned(),
            author_email: author.to_owned(),
            message: String::new(),
            changes: paths
                .iter()
                .map(|path| Change {
                    path: (*path).to_owned(),
                    renamed_from: None,
                    added: 1,
                    deleted: 0,
                    binary: false,
                })
                .collect(),
        }
    }

    #[test]
    fn ownership_groups_origins_by_email_without_exposing_identities() -> serde_json::Result<()> {
        let history = History {
            commits: vec![
                commit("merge", 2, "first@example.invalid", 6, &[]),
                commit("recent", 1, "first@example.invalid", 5, &["file"]),
                commit("older", 1, "second@example.invalid", 4, &["file"]),
                commit("no_author", 0, "", 3, &["file"]),
            ],
            lossy_paths: false,
        };
        let metrics = for_file(
            &history,
            "file",
            ["merge", "recent", "recent", "older", "no_author", "absent"],
            7 * SECONDS_PER_DAY as i64,
        );
        assert_eq!(
            metrics.ownership,
            Ownership {
                distinct_authors: 2,
                largest_share: Some(Share {
                    numerator: 3,
                    denominator: 6
                }),
                unidentified_lines: 2,
            }
        );
        let output = serde_json::to_string(&metrics)?;
        for private in [
            "Private Name",
            "first@example.invalid",
            "second@example.invalid",
            "merge",
        ] {
            assert!(!output.contains(private));
        }
        Ok(())
    }

    #[test]
    fn co_changes_and_age_only_use_current_non_merge_path() {
        let mut rename = commit(
            "rename",
            1,
            "",
            4,
            &["file", "z", "b", "f", "e", "a", "d", "c"],
        );
        rename.changes[0].renamed_from = Some("previous".to_owned());
        let history = History {
            commits: vec![
                commit("latest", 1, "", 8, &["file", "file", "z", "z", "b"]),
                commit("merge", 2, "", 6, &["file", "merge-only"]),
                rename,
                commit("past", 0, "", 1, &["previous", "old-path-only"]),
            ],
            lossy_paths: false,
        };
        let metrics = for_file(&history, "file", [], 9 * SECONDS_PER_DAY as i64 + 123);
        let ranked: Vec<_> = metrics
            .co_changes
            .iter()
            .map(|entry| (entry.path.as_str(), entry.commits))
            .collect();
        assert_eq!(ranked, [("b", 2), ("z", 2), ("a", 1), ("c", 1), ("d", 1)]);
        assert_eq!(metrics.age_days, Some(5));
        assert_eq!(metrics.ownership.largest_share, None);
    }

    #[test]
    fn missing_skewed_and_lossy_path_history_is_handled_conservatively() {
        let history = History {
            commits: vec![commit(
                "future",
                1,
                "",
                5,
                &["file", "ambiguous\u{FFFD}", "unambiguous"],
            )],
            lossy_paths: true,
        };
        let snapshot = 2 * SECONDS_PER_DAY as i64;
        let metrics = for_file(&history, "file", ["future"], snapshot);
        assert!(metrics.path_history_available);
        assert_eq!(metrics.age_days, None);
        assert_eq!(metrics.co_changes[0].path, "unambiguous");
        assert_eq!(metrics.ownership.unidentified_lines, 1);
        assert_eq!(for_file(&history, "missing", [], snapshot).age_days, None);
        let ambiguous = for_file(&history, "ambiguous\u{FFFD}", [], snapshot);
        assert!(!ambiguous.path_history_available);
        assert!(ambiguous.co_changes.is_empty());
        assert_eq!(ambiguous.age_days, None);
    }
}
