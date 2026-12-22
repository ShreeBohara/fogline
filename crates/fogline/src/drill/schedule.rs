//! Derive the FSRS review queue from immutable, locally graded sessions.
//! Dates use UTC days so a time zone change cannot create an extra review.
use super::receipts::{self, Receipt};
use fogline_core::{bundle::utc_date, files, repo};
use fsrs::FSRS;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::io::{self, Write};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

pub(super) const DAY: u64 = 86_400;
const RETENTION: f32 = 0.9;

pub(super) fn now() -> Result<u64, String> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .map_err(|_| "The local clock precedes the Unix epoch.".into())
}

pub(super) fn iso_date(day: u64) -> Result<String, String> {
    let timestamp = day
        .checked_mul(DAY)
        .and_then(|t| i64::try_from(t).ok())
        .ok_or("Review date is outside the supported calendar.")?;
    let (year, month, date) = utc_date(timestamp);
    Ok(format!("{year:04}-{month:02}-{date:02}"))
}

fn due_day(fsrs: &FSRS, days: &BTreeSet<u64>) -> Result<u64, String> {
    let mut state = None;
    let mut last = None;
    let mut due = None;
    for &day in days {
        let elapsed = last.map_or(0, |previous| day - previous);
        let next = fsrs
            .next_states(
                state,
                RETENTION,
                u32::try_from(elapsed)
                    .map_err(|_| "Review interval exceeds the supported range.")?,
            )
            .map_err(|e| e.to_string())?
            .good;
        let interval = next.interval.round().max(1.0) as u64;
        due = day.checked_add(interval);
        state = Some(next.memory);
        last = Some(day);
    }
    due.ok_or_else(|| "No eligible successful review day.".into())
}

pub(super) fn next_date(
    receipts: &[Receipt],
    target: &Receipt,
    now: u64,
) -> Result<String, String> {
    let days = receipts
        .iter()
        .filter(|r| {
            r.path == target.path
                && r.blob == target.blob
                && r.symbol == target.symbol
                && r.first == target.first
                && r.last == target.last
                && r.recorded_at > 0
                && r.recorded_at <= now
        })
        .map(|r| r.recorded_at / DAY)
        .collect();
    iso_date(due_day(&FSRS::default(), &days)?)
}

#[derive(Serialize)]
struct Review<'a> {
    path: &'a str,
    symbol: &'a str,
    first: usize,
    last: usize,
    reviewed_days: usize,
    due_date: String,
    due: bool,
}

fn queue<'a>(
    receipts: &'a [Receipt],
    files: &files::Files,
    now: u64,
    all: bool,
) -> Result<Vec<Review<'a>>, String> {
    let mut groups = BTreeMap::new();
    let current: BTreeMap<_, _> = files
        .entries
        .iter()
        .map(|file| (file.git_path(), file))
        .collect();
    for receipt in receipts {
        let Some(file) = current.get(receipt.path.as_bytes()) else {
            continue;
        };
        if receipt.blob != file.blob_id
            || receipt.last > usize::try_from(file.lines).unwrap_or(0)
            || receipt.recorded_at == 0
            || receipt.recorded_at > now
        {
            continue;
        }
        let key = (
            receipt.path.as_str(),
            receipt.first,
            receipt.last,
            receipt.symbol.as_str(),
        );
        groups
            .entry(key)
            .or_insert_with(BTreeSet::new)
            .insert(receipt.recorded_at / DAY);
    }
    let mut reviews = Vec::new();
    let fsrs = FSRS::default();
    for ((path, first, last, symbol), days) in groups {
        let day = due_day(&fsrs, &days)?;
        let due = day <= now / DAY;
        if all || due {
            reviews.push((
                day,
                Review {
                    path,
                    symbol,
                    first,
                    last,
                    reviewed_days: days.len(),
                    due_date: iso_date(day)?,
                    due,
                },
            ));
        }
    }
    // The map traversal already breaks ties by path and source position.
    reviews.sort_by_key(|(day, _)| *day);
    Ok(reviews.into_iter().map(|(_, review)| review).collect())
}

pub(crate) fn run(path: &Path, all: bool, json: bool) -> Result<(), String> {
    let repo = repo::discover(path).map_err(|e| e.to_string())?;
    let receipts = receipts::read(&repo)?;
    let now = now()?;
    let reviews = if receipts.is_empty() {
        Vec::new()
    } else {
        let paths = receipts.iter().map(|r| r.path.as_bytes()).collect();
        let files = files::list_paths(&repo, &paths).map_err(|e| e.to_string())?;
        queue(&receipts, &files, now, all)?
    };
    let mut out = io::stdout().lock();
    if json {
        let report = serde_json::json!({"head":repo.head, "as_of":iso_date(now / DAY)?,
            "scheduler":"FSRS-7", "desired_retention":0.9, "reviews":reviews});
        // Paths and names are repository text.
        writeln!(out, "{}", super::terminal::inert_json(&report)?).map_err(|e| e.to_string())?;
    } else if reviews.is_empty() {
        let message = if all {
            "No practiced functions at this revision."
        } else {
            "No reviews due today."
        };
        writeln!(out, "{message}").map_err(|e| e.to_string())?;
    } else {
        for row in reviews {
            let line = format!(
                "{} UTC  {:?}:{}–{}  {:?}",
                row.due_date, row.path, row.first, row.last, row.symbol
            );
            writeln!(out, "{}", super::terminal::terminal_text(&line))
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}
