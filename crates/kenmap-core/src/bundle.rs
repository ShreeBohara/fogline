//! The bundle (spec section 5.5): what a scan writes into the folder that
//! `--out` names, and what the viewer reads.
//!
//! Equal scan inputs give equal bytes in the manifest, files and timeline,
//! regardless of the number of jobs. Inputs include the checkout name,
//! ref, available history and Git's scan capabilities. The fourth file,
//! `run.json`, records one run and may differ.
//!
//! Why the bytes are the same every time:
//!
//! - Every value comes from git, from the parsers, or from the sums in
//!   [`crate::aggregate`], which do not depend on how the work of reading
//!   the history was divided.
//! - Every list has one order: files by path, languages by name, months
//!   oldest first, signatures and caveats in the order of their tables.
//! - The structs below are written by serde in the order their fields are
//!   declared, there is no map whose order could vary, and every number is
//!   an integer, which JSON writes in one way only.
//!
//! A bundle holds no remote URL, which can hold credentials, and no
//! author's name or email, because bundles get published.

use std::collections::BTreeMap;

use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::aggregate::{self, PathHistory};
use crate::attribution::{self, Class};
use crate::caveats;
use crate::files::{FileEntry, Files};
use crate::history::{Commit, History};
use crate::repo::Repository;
use crate::signatures;

/// The format of the bundle. The viewer reads this one and refuses others.
pub const SCHEMA: &str = "kenmap.bundle/0";

/// The names of the four files.
pub const MANIFEST: &str = "manifest.json";
pub const FILES: &str = "files.json";
pub const TIMELINE: &str = "timeline.json";
pub const RUN: &str = "run.json";
/// The facts per line, beside the four files of a viewer map.
pub const LAND: &str = "land.json";

/// How the lines of history are counted, as the manifest records it: git's
/// default diff, asked for by name (spec section 5.3).
const DIFF: &str = "myers";
/// A deleted and an added file that are at least 50% alike are one renamed
/// file. A test checks both of these against the command that runs.
const RENAMES: &str = "M50";

/// The schemas describe each file as the writer serializes it.
#[cfg(feature = "bundle-schema")]
pub fn schemas() -> [(&'static str, schemars::Schema); 7] {
    use schemars::generate::SchemaSettings;

    let settings = SchemaSettings::draft2020_12().for_serialize();
    [
        (
            MANIFEST,
            settings
                .clone()
                .into_generator()
                .into_root_schema_for::<Manifest>(),
        ),
        (
            FILES,
            settings
                .clone()
                .into_generator()
                .into_root_schema_for::<FileColumns>(),
        ),
        (
            TIMELINE,
            settings
                .clone()
                .into_generator()
                .into_root_schema_for::<Timeline>(),
        ),
        (
            RUN,
            settings
                .clone()
                .into_generator()
                .into_root_schema_for::<Run>(),
        ),
        (
            LAND,
            settings
                .clone()
                .into_generator()
                .into_root_schema_for::<crate::land::Land>(),
        ),
        (
            "structure.json",
            settings
                .clone()
                .into_generator()
                .into_root_schema_for::<crate::structure::Structure>(),
        ),
        (
            "source.json",
            settings
                .into_generator()
                .into_root_schema_for::<crate::source_document::SourceDocument>(),
        ),
    ]
}

#[cfg(feature = "bundle-schema")]
fn schema_id(_: &mut schemars::SchemaGenerator) -> schemars::Schema {
    schemars::json_schema!({ "const": SCHEMA })
}

/// The bytes of the three files derived from the scan inputs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Bundle {
    pub manifest: Vec<u8>,
    pub files: Vec<u8>,
    pub timeline: Vec<u8>,
}

/// The two independent counts in the same sorted file order as the listing.
#[derive(Debug, Serialize, serde::Deserialize)]
pub struct SurvivingCounts {
    pub surviving_agent: Vec<u64>,
    pub surviving_automation: Vec<u64>,
}

/// A static bundle contains the finished columns. A live map can obtain them
/// after drawing, and a scan without history cannot supply them.
pub enum LineLayer {
    Unavailable,
    Live,
    Ready(SurvivingCounts),
}

/// Makes the bundle of a scan. `history` is `None` when the scan was told
/// not to read it.
pub fn build(
    found: &Repository,
    files: &Files,
    history: Option<&History>,
    layer: LineLayer,
) -> Bundle {
    build_with_evidence(found, files, history, layer, None)
}

pub struct ViewerOptions<'a> {
    pub recorded: Option<&'a [crate::evidence::RecordedLines]>,
    pub source: bool,
    pub land: bool,
}

/// Viewer maps carry the dated inputs behind fog and playback. Ordinary scan
/// output keeps its existing compact contract.
pub fn build_with_evidence(
    found: &Repository,
    files: &Files,
    history: Option<&History>,
    layer: LineLayer,
    viewer: Option<ViewerOptions<'_>>,
) -> Bundle {
    let recorded = viewer.as_ref().and_then(|v| v.recorded);
    let (paths, regions) = match (history, recorded) {
        (Some(h), Some(recorded)) => {
            let (paths, regions) = crate::evidence::regions(h, files, recorded, found.committed_at);
            (paths, Some(regions))
        }
        _ => (history.map(aggregate::by_path).unwrap_or_default(), None),
    };
    let live_origins = matches!(layer, LineLayer::Live);
    let mut columns = FileColumns::new(files, &paths);
    if let LineLayer::Ready(counts) = layer {
        columns.surviving_agent = Some(counts.surviving_agent);
        columns.surviving_automation = Some(counts.surviving_automation);
    }
    let files_json = json(&columns);
    let timeline_json = json(&Timeline::new(history, regions));

    let manifest = Manifest {
        schema: SCHEMA,
        engine: Engine {
            name: "kenmap",
            version: env!("CARGO_PKG_VERSION"),
            signatures: signatures::VERSION,
        },
        repo: Repo {
            name: found.name.clone(),
            head: Head {
                sha: found.head.clone(),
                branch: found.branch.clone(),
                committed_at: found.committed_at,
            },
            object_format: found.object_format.as_str(),
            shallow: found.shallow,
            submodules_skipped: files.submodules_skipped,
        },
        options: Options {
            history: if history.is_some() { "all" } else { "none" },
            diff: DIFF,
            renames: RENAMES,
            live_origins,
            source: viewer.as_ref().is_some_and(|v| v.source),
            structure: viewer.is_some(),
            land: viewer.as_ref().is_some_and(|v| v.land),
        },
        totals: Totals::new(files, history),
        caveats: caveats::that_apply(found, files, history)
            .into_iter()
            .map(|caveat| caveat.id())
            .collect(),
        // The checksums are of the bytes that are written, so they come
        // after those bytes exist.
        files: Link {
            href: FILES,
            sha256: sha256(&files_json),
        },
        timeline: Link {
            href: TIMELINE,
            sha256: sha256(&timeline_json),
        },
    };

    Bundle {
        manifest: json(&manifest),
        files: files_json,
        timeline: timeline_json,
    }
}

/// `manifest.json`: what was scanned and how, what it adds up to, and the
/// caveats that come with the numbers. It names the other files with a
/// checksum of each, so a reader can tell when files from two scans were
/// mixed up.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct Manifest {
    /// [`SCHEMA`].
    #[cfg_attr(feature = "bundle-schema", schemars(schema_with = "schema_id"))]
    pub schema: &'static str,
    pub engine: Engine,
    pub repo: Repo,
    pub options: Options,
    pub totals: Totals,
    /// The ids of the caveats that apply, in the order of spec section 5.2.
    pub caveats: Vec<&'static str>,
    pub files: Link,
    pub timeline: Link,
}

/// The engine that made the bundle.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct Engine {
    pub name: &'static str,
    pub version: &'static str,
    /// The version of the table of agent signatures.
    pub signatures: &'static str,
}

/// The repository and the commit that was scanned.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct Repo {
    /// The name of the repository's folder.
    pub name: String,
    pub head: Head,
    /// `sha1` or `sha256`.
    pub object_format: &'static str,
    pub shallow: bool,
    /// Submodule entries at HEAD, which are not files and are left out.
    pub submodules_skipped: u64,
}

/// The commit that was scanned.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct Head {
    /// Its full id.
    pub sha: String,
    /// The branch HEAD was on, or null when HEAD was detached.
    #[serde(rename = "ref")]
    pub branch: Option<String>,
    /// Its committer's date, in seconds since 1970.
    pub committed_at: i64,
}

/// How the numbers were made.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct Options {
    /// `all`, or `none` when history was not read.
    pub history: &'static str,
    /// The diff that counted the lines of history.
    pub diff: &'static str,
    /// How alike a deleted file and an added file have to be to count as
    /// one renamed file.
    pub renames: &'static str,
    /// The loopback server can supply surviving.json after the map opens.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub live_origins: bool,
    /// Source sidecars are available locally or through an explicit export.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub source: bool,
    /// The structure sidecar contains parser-derived symbols and import edges.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub structure: bool,
    /// land.json says where each line comes from. The live map makes it on
    /// request, and an export holds it as a file.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub land: bool,
}

/// What the repository adds up to. With history not read, every number
/// about history is 0, and `options.history` says why.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct Totals {
    pub files: u64,
    pub binary_files: u64,
    /// The lines of the files that are not binary.
    pub lines: u64,
    /// Every commit HEAD can reach, merges included.
    pub commits: u64,
    pub merge_commits: u64,
    /// At least this many commits are agent-attributed.
    pub commits_agent: u64,
    /// Commits made by bots, with no mark of an agent.
    pub commits_automation: u64,
    pub added: u64,
    /// Estimates: all the lines of a commit go to the commit's class.
    pub added_agent: u64,
    pub added_automation: u64,
    pub deleted: u64,
    /// Each signature that decided a commit's class, in the order of the
    /// table. A commit with the marks of two agents counts for both.
    pub by_signature: Vec<SignatureTotals>,
}

impl Totals {
    fn new(files: &Files, history: Option<&History>) -> Self {
        let sums = history.map(aggregate::totals);
        let by_signature = history.map(aggregate::by_signature).unwrap_or_default();
        let about_history = |pick: fn(&aggregate::Totals) -> u64| sums.as_ref().map_or(0, pick);
        Totals {
            files: files.entries.len() as u64,
            binary_files: files.binary() as u64,
            lines: files.lines(),
            commits: about_history(|sums| sums.commits),
            merge_commits: about_history(|sums| sums.merges),
            commits_agent: about_history(|sums| sums.commits_agent),
            commits_automation: about_history(|sums| sums.commits_automation),
            added: about_history(|sums| sums.added),
            added_agent: about_history(|sums| sums.added_agent),
            added_automation: about_history(|sums| sums.added_automation),
            deleted: about_history(|sums| sums.deleted),
            by_signature: by_signature
                .into_iter()
                .map(|sum| SignatureTotals {
                    id: sum.id,
                    commits: sum.commits,
                    added: sum.added,
                })
                .collect(),
        }
    }
}

/// What the commits that carry one signature add up to.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct SignatureTotals {
    /// The signature's id in the table of spec section 5.4.
    pub id: &'static str,
    pub commits: u64,
    /// An estimate, as for [`Totals::added_agent`].
    pub added: u64,
}

/// Another file of the bundle.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct Link {
    /// Its name, relative to the manifest.
    pub href: &'static str,
    /// The SHA-256 of its bytes, in lowercase hexadecimal.
    pub sha256: String,
}

/// `files.json`: one entry for each file at HEAD, as columns of equal
/// length, sorted by path. Columns keep the file small and are what the
/// viewer works with.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct FileColumns {
    /// The number of files, which is the length of every column.
    pub n: u64,
    /// The languages found, by name. `lang` points into this list.
    pub langs: Vec<&'static str>,
    /// Paths relative to the repository, with `/` between folders, in byte
    /// order.
    pub path: Vec<String>,
    pub bytes: Vec<u64>,
    /// −1 for a binary file.
    pub lines: Vec<i64>,
    /// An index into `langs`, or −1 when the language is unknown.
    pub lang: Vec<i64>,
    /// Bit 0 binary, 1 generated, 2 vendored, 3 symbolic link.
    pub flags: Vec<u8>,
    /// What history says about the file, under every name it had. All 0
    /// for a file with no history, and for every file when history was not
    /// read.
    pub commits: Vec<u64>,
    pub commits_agent: Vec<u64>,
    pub added: Vec<u64>,
    pub added_agent: Vec<u64>,
    pub added_automation: Vec<u64>,
    pub deleted: Vec<u64>,
    /// How many different author emails, as a count only.
    pub authors: Vec<u64>,
    /// The earliest and the latest author date, in seconds since 1970.
    pub first_at: Vec<i64>,
    pub last_at: Vec<i64>,
    /// Lines at HEAD whose origin commit carries an agent signature.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "bundle-schema", schemars(with = "Vec<u64>"))]
    pub surviving_agent: Option<Vec<u64>>,
    /// Lines at HEAD traced to a recognized bot without an agent signature.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "bundle-schema", schemars(with = "Vec<u64>"))]
    pub surviving_automation: Option<Vec<u64>>,
}

impl FileColumns {
    fn new(files: &Files, paths: &BTreeMap<&str, PathHistory>) -> Self {
        // The listing is already in byte order. The bundle promises that
        // order, so it does not rely on the listing for it.
        let mut entries: Vec<&FileEntry> = files.entries.iter().collect();
        entries.sort_by(|a, b| a.path.cmp(&b.path));

        let mut langs: Vec<&'static str> = entries.iter().filter_map(|e| e.language).collect();
        langs.sort_unstable();
        langs.dedup();

        let none = PathHistory {
            commits: 0,
            commits_agent: 0,
            added: 0,
            added_agent: 0,
            added_automation: 0,
            deleted: 0,
            authors: 0,
            first_at: 0,
            last_at: 0,
        };
        let mut columns = FileColumns {
            n: entries.len() as u64,
            langs: Vec::new(),
            path: Vec::with_capacity(entries.len()),
            bytes: Vec::with_capacity(entries.len()),
            lines: Vec::with_capacity(entries.len()),
            lang: Vec::with_capacity(entries.len()),
            flags: Vec::with_capacity(entries.len()),
            commits: Vec::with_capacity(entries.len()),
            commits_agent: Vec::with_capacity(entries.len()),
            added: Vec::with_capacity(entries.len()),
            added_agent: Vec::with_capacity(entries.len()),
            added_automation: Vec::with_capacity(entries.len()),
            deleted: Vec::with_capacity(entries.len()),
            authors: Vec::with_capacity(entries.len()),
            first_at: Vec::with_capacity(entries.len()),
            last_at: Vec::with_capacity(entries.len()),
            surviving_agent: None,
            surviving_automation: None,
        };
        for entry in entries {
            let history = paths.get(entry.path.as_str()).unwrap_or(&none);
            let lang = entry
                .language
                .and_then(|name| langs.binary_search(&name).ok())
                .map_or(-1, |index| index as i64);
            columns.path.push(entry.path.clone());
            columns.bytes.push(entry.bytes);
            columns.lines.push(entry.lines);
            columns.lang.push(lang);
            columns.flags.push(entry.flags.bits());
            columns.commits.push(history.commits);
            columns.commits_agent.push(history.commits_agent);
            columns.added.push(history.added);
            columns.added_agent.push(history.added_agent);
            columns.added_automation.push(history.added_automation);
            columns.deleted.push(history.deleted);
            columns.authors.push(history.authors);
            columns.first_at.push(history.first_at);
            columns.last_at.push(history.last_at);
        }
        columns.langs = langs;
        columns
    }
}

/// `timeline.json`: what each month added up to, for the sparkline in the
/// viewer's header. Columns of equal length again.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct Timeline {
    /// Model that produced each region's optional score.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "bundle-schema", schemars(with = "String"))]
    pub evidence_model: Option<&'static str>,
    /// Per-file history inputs in files.json order. Absent from earlier maps.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(
        feature = "bundle-schema",
        schemars(with = "Vec<crate::evidence::Region>")
    )]
    pub regions: Option<Vec<crate::evidence::Region>>,
    /// Always `month`.
    pub bucket: &'static str,
    /// The months that have at least one commit, as `YYYY-MM`, oldest
    /// first. A commit belongs to the month of its author date, in UTC.
    /// Months with no commit are left out, so a commit with a wild date
    /// cannot make the file huge.
    pub t: Vec<String>,
    pub commits: Vec<u64>,
    pub commits_agent: Vec<u64>,
    pub added: Vec<u64>,
    /// An estimate, as for [`Totals::added_agent`].
    pub added_agent: Vec<u64>,
}

impl Timeline {
    fn new(history: Option<&History>, regions: Option<Vec<crate::evidence::Region>>) -> Self {
        #[derive(Default)]
        struct Month {
            commits: u64,
            commits_agent: u64,
            added: u64,
            added_agent: u64,
        }

        let commits: &[Commit] = history.map_or(&[], |history| &history.commits);
        // A sorted map, so that the months come out oldest first.
        let mut months: BTreeMap<(i64, u32), Month> = BTreeMap::new();
        for commit in commits {
            let added: u64 = commit.changes.iter().map(|change| change.added).sum();
            let month = months.entry(month_of(commit.author_time)).or_default();
            month.commits += 1;
            month.added += added;
            if attribution::of(commit).class == Class::AgentAttributed {
                month.commits_agent += 1;
                month.added_agent += added;
            }
        }

        let mut timeline = Timeline {
            evidence_model: regions.as_ref().map(|_| crate::evidence::MODEL),
            regions,
            bucket: "month",
            t: Vec::with_capacity(months.len()),
            commits: Vec::with_capacity(months.len()),
            commits_agent: Vec::with_capacity(months.len()),
            added: Vec::with_capacity(months.len()),
            added_agent: Vec::with_capacity(months.len()),
        };
        for ((year, month), sums) in months {
            timeline.t.push(format!("{year:04}-{month:02}"));
            timeline.commits.push(sums.commits);
            timeline.commits_agent.push(sums.commits_agent);
            timeline.added.push(sums.added);
            timeline.added_agent.push(sums.added_agent);
        }
        timeline
    }
}

/// The year and the month, in UTC, of a moment given in seconds since 1970.
///
/// This is Howard Hinnant's `civil_from_days`, which counts in eras of 400
/// years. Each era has the same number of days, 146,097, which makes the
/// leap years simple: the day of the era gives the year of the era, and the
/// day of that year gives the month. It works for any date, before 1970
/// too. The year is taken to start in March here, so that February, with
/// its leap day, comes last.
pub(crate) fn month_of(seconds: i64) -> (i64, u32) {
    let (year, month, _) = utc_date(seconds);
    (year, month)
}

/// Gregorian calendar day for a Unix timestamp in seconds.
pub fn utc_date(seconds: i64) -> (i64, u32, u32) {
    let days = seconds.div_euclid(86_400);
    // Days since 0000-03-01, the start of an era.
    let days = days + 719_468;
    let era = days.div_euclid(146_097);
    let day_of_era = days.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    // March is 0 and February is 11.
    let month_from_march = (5 * day_of_year + 2) / 153;
    let month = if month_from_march < 10 {
        month_from_march + 3
    } else {
        month_from_march - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    let day = day_of_year - (153 * month_from_march + 2) / 5 + 1;
    (year, month as u32, day as u32)
}

/// `run.json`: how one run went. The only file of the bundle that is
/// allowed to differ from one scan to the next. It names no person and no
/// machine: the system, the processor and the number of cores only.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct Run {
    /// When the scan started, in seconds since 1970.
    pub started_at: i64,
    pub host: Host,
    /// The version of git that read the repository.
    pub git: String,
    /// The number of git processes the scan was allowed to use for
    /// history (`--jobs`).
    pub jobs: u64,
    /// How many it used, which is fewer when there are fewer commits to
    /// read. 0 when history was not read.
    pub processes: u64,
    pub timings_ms: Timings,
}

/// The machine, as Rust names it.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct Host {
    /// Such as `linux`, `macos` or `windows`.
    pub os: &'static str,
    /// Such as `x86_64` or `aarch64`.
    pub arch: &'static str,
    pub cores: u64,
}

/// How long each step of the run took, in milliseconds.
#[derive(Debug, Serialize)]
#[cfg_attr(feature = "bundle-schema", derive(schemars::JsonSchema))]
pub struct Timings {
    /// Finding the repository and the commit.
    pub discover: u64,
    /// Listing the files and counting their lines.
    pub files: u64,
    /// Reading the history: 0 when it was not read.
    pub history: u64,
    /// Making the other three files of the bundle.
    pub bundle: u64,
    /// From the start until the bundle was made. Writing it is not
    /// included.
    pub total: u64,
}

impl Run {
    /// The bytes of `run.json`.
    pub fn to_json(&self) -> Vec<u8> {
        json(self)
    }
}

/// The bytes of one file of the bundle: compact JSON, then a line break.
fn json(value: &impl Serialize) -> Vec<u8> {
    // Writing into memory fails only when a value cannot be written as
    // JSON, such as a map whose keys are not strings. The types of the
    // bundle have no maps and no hand-written serialization, so it cannot.
    let mut bytes =
        serde_json::to_vec(value).expect("the types of the bundle always serialize to JSON");
    bytes.push(b'\n');
    bytes
}

/// The SHA-256 of some bytes, in lowercase hexadecimal.
fn sha256(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use crate::classify::Flags;
    use crate::git::Version;
    use crate::history::{Change, DIFF_TREE};
    use crate::repo::ObjectFormat;

    fn build(repo: &Repository, files: &Files, history: Option<&History>) -> Bundle {
        super::build(repo, files, history, LineLayer::Unavailable)
    }

    fn repository() -> Repository {
        Repository {
            root: PathBuf::from("/work/demo"),
            name: "demo".to_owned(),
            bare: false,
            inside_git_dir: false,
            shallow: false,
            object_format: ObjectFormat::Sha1,
            head: "822e3536cbae5f3404efab40519ba1de1102e6a0".to_owned(),
            branch: Some("main".to_owned()),
            committed_at: 1_770_000_000,
            git: Version::ATTRIBUTES_FROM_COMMIT,
            partial_clone: false,
        }
    }

    fn file(path: &str, lines: i64, language: Option<&'static str>, flags: Flags) -> FileEntry {
        FileEntry {
            raw_path: None,
            blob_id: String::new(),
            path: path.to_owned(),
            bytes: 100,
            lines,
            language,
            flags,
        }
    }

    fn files(entries: Vec<FileEntry>) -> Files {
        Files {
            entries,
            submodules_skipped: 0,
            lossy_paths: false,
            attributes_from_commit: true,
        }
    }

    fn change(path: &str, added: u64) -> Change {
        Change {
            path: path.to_owned(),
            renamed_from: None,
            added,
            deleted: 1,
            binary: false,
        }
    }

    fn commit(time: i64, email: &str, message: &str, changes: Vec<Change>) -> Commit {
        Commit {
            id: "0".repeat(40),
            parents: 1,
            shallow_boundary: false,
            author_time: time,
            commit_time: 0,
            author_name: "Someone".to_owned(),
            author_email: email.to_owned(),
            message: message.to_owned(),
            changes,
        }
    }

    const CLAUDE: &str = "Fix\n\nCo-authored-by: Claude <noreply@anthropic.com>\n";

    /// Newest first, as git lists commits: one in March 2026 by an agent,
    /// two in January 2026, one of them by a bot.
    fn history() -> History {
        History {
            commits: vec![
                commit(
                    1_772_755_200,
                    "ada@example.com",
                    CLAUDE,
                    vec![change("b.rs", 5)],
                ),
                Commit {
                    author_name: "dependabot[bot]".to_owned(),
                    ..commit(
                        1_768_000_000,
                        "bot@example.com",
                        "Bump\n",
                        vec![change("a.rs", 2)],
                    )
                },
                commit(
                    1_767_300_000,
                    "ada@example.com",
                    "Start\n",
                    vec![change("a.rs", 10), change("gone.rs", 4)],
                ),
            ],
            lossy_paths: false,
        }
    }

    fn parsed(bytes: &[u8]) -> serde_json::Value {
        assert_eq!(bytes.last(), Some(&b'\n'), "a file ends with a line break");
        serde_json::from_slice(bytes).expect("valid JSON")
    }

    #[test]
    fn the_manifest_names_the_commit_the_engine_and_the_options() {
        let bundle = build(&repository(), &files(vec![]), Some(&history()));
        let manifest = parsed(&bundle.manifest);
        assert_eq!(manifest["schema"], "kenmap.bundle/0");
        assert_eq!(manifest["engine"]["name"], "kenmap");
        assert_eq!(manifest["engine"]["version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(manifest["engine"]["signatures"], signatures::VERSION);
        assert_eq!(
            manifest["repo"]["head"]["sha"],
            "822e3536cbae5f3404efab40519ba1de1102e6a0"
        );
        assert_eq!(manifest["repo"]["head"]["ref"], "main");
        assert_eq!(manifest["repo"]["head"]["committed_at"], 1_770_000_000);
        assert_eq!(manifest["repo"]["object_format"], "sha1");
        assert_eq!(manifest["options"]["history"], "all");
        assert_eq!(manifest["options"]["diff"], "myers");
        assert_eq!(manifest["options"]["renames"], "M50");
    }

    #[test]
    fn the_options_are_the_ones_the_engine_runs_with() {
        assert!(DIFF_TREE.contains(&format!("--diff-algorithm={DIFF}").as_str()));
        assert!(DIFF_TREE.contains(&format!("-{RENAMES}%").as_str()));
    }

    #[test]
    fn a_detached_head_has_a_null_ref() {
        let mut found = repository();
        found.branch = None;
        let manifest = parsed(&build(&found, &files(vec![]), None).manifest);
        assert!(manifest["repo"]["head"]["ref"].is_null());
    }

    #[test]
    fn the_keys_come_in_the_documented_order() {
        let bundle = build(&repository(), &files(vec![]), Some(&history()));
        let text = String::from_utf8(bundle.manifest).unwrap();
        let keys = [
            "\"schema\"",
            "\"engine\"",
            "\"repo\"",
            "\"options\"",
            "\"totals\"",
            "\"caveats\"",
            "\"files\":{",
            "\"timeline\":{",
        ];
        let positions: Vec<usize> = keys.iter().map(|key| text.find(key).unwrap()).collect();
        assert!(positions.is_sorted(), "{text}");
        // Compact: no space or line break anywhere but at the very end.
        assert_eq!(text.find('\n'), Some(text.len() - 1));
        assert!(!text.contains(": "), "{text}");
    }

    #[test]
    fn the_totals_add_up_the_files_and_the_history() {
        let files = files(vec![
            file("a.rs", 11, Some("Rust"), Flags::default()),
            file("b.rs", 5, Some("Rust"), Flags::default()),
            file("logo.png", -1, None, Flags::BINARY),
        ]);
        let totals = &parsed(&build(&repository(), &files, Some(&history())).manifest)["totals"];
        assert_eq!(totals["files"], 3);
        assert_eq!(totals["binary_files"], 1);
        assert_eq!(totals["lines"], 16);
        assert_eq!(totals["commits"], 3);
        assert_eq!(totals["merge_commits"], 0);
        assert_eq!(totals["commits_agent"], 1);
        assert_eq!(totals["commits_automation"], 1);
        assert_eq!(totals["added"], 21);
        assert_eq!(totals["added_agent"], 5);
        assert_eq!(totals["added_automation"], 2);
        assert_eq!(totals["deleted"], 4);
        assert_eq!(
            totals["by_signature"],
            serde_json::json!([
                { "id": "claude-code", "commits": 1, "added": 5 },
                { "id": "bot", "commits": 1, "added": 2 }
            ])
        );
    }

    #[test]
    fn without_history_the_numbers_about_history_are_zero() {
        let files = files(vec![file("a.rs", 11, Some("Rust"), Flags::default())]);
        let bundle = build(&repository(), &files, None);
        let manifest = parsed(&bundle.manifest);
        assert_eq!(manifest["options"]["history"], "none");
        assert_eq!(manifest["totals"]["lines"], 11);
        assert_eq!(manifest["totals"]["commits"], 0);
        assert_eq!(manifest["totals"]["by_signature"], serde_json::json!([]));
        assert!(
            manifest["caveats"]
                .as_array()
                .unwrap()
                .contains(&"history_off".into())
        );

        let columns = parsed(&bundle.files);
        assert_eq!(columns["commits"], serde_json::json!([0]));
        assert_eq!(columns["first_at"], serde_json::json!([0]));
        let timeline = parsed(&bundle.timeline);
        assert_eq!(timeline["t"], serde_json::json!([]));
    }

    #[test]
    fn the_caveats_are_the_ones_that_apply() {
        let manifest = parsed(&build(&repository(), &files(vec![]), Some(&history())).manifest);
        assert_eq!(
            manifest["caveats"],
            serde_json::json!([
                "head_only",
                "commit_level_attribution",
                "signatures_undercount",
                "added_not_surviving",
                "renames_by_similarity",
                "surviving_lines"
            ])
        );
    }

    #[test]
    fn the_files_are_columns_sorted_by_path_with_their_history() {
        // Out of order on purpose: the bundle sorts them itself.
        let files = files(vec![
            file("src/b.rs", 5, Some("Rust"), Flags::default()),
            file("README.md", 3, Some("Markdown"), Flags::default()),
            file("data.bin", -1, None, Flags::BINARY),
            file("a.rs", 11, Some("Rust"), Flags::default()),
        ]);
        let mut history = history();
        history.commits[0].changes = vec![change("src/b.rs", 5)];
        let columns = parsed(&build(&repository(), &files, Some(&history)).files);

        assert_eq!(columns["n"], 4);
        assert_eq!(columns["langs"], serde_json::json!(["Markdown", "Rust"]));
        assert_eq!(
            columns["path"],
            serde_json::json!(["README.md", "a.rs", "data.bin", "src/b.rs"])
        );
        assert_eq!(columns["lines"], serde_json::json!([3, 11, -1, 5]));
        assert_eq!(columns["lang"], serde_json::json!([0, 1, -1, 1]));
        assert_eq!(columns["flags"], serde_json::json!([0, 0, 1, 0]));
        // a.rs: two commits, 12 lines added; src/b.rs: the agent's commit.
        assert_eq!(columns["commits"], serde_json::json!([0, 2, 0, 1]));
        assert_eq!(columns["commits_agent"], serde_json::json!([0, 0, 0, 1]));
        assert_eq!(columns["added"], serde_json::json!([0, 12, 0, 5]));
        assert_eq!(columns["added_agent"], serde_json::json!([0, 0, 0, 5]));
        assert_eq!(columns["deleted"], serde_json::json!([0, 2, 0, 1]));
        assert_eq!(columns["authors"], serde_json::json!([0, 2, 0, 1]));
        assert_eq!(
            columns["first_at"],
            serde_json::json!([0, 1_767_300_000, 0, 1_772_755_200])
        );
        assert_eq!(
            columns["last_at"],
            serde_json::json!([0, 1_768_000_000, 0, 1_772_755_200])
        );
        // Every column has one entry per file.
        for (key, column) in columns.as_object().unwrap() {
            if let Some(column) = column.as_array().filter(|_| key != "langs") {
                assert_eq!(column.len(), 4, "{key}");
            }
        }
    }

    #[test]
    fn the_timeline_counts_each_month_that_has_commits() {
        let timeline = parsed(&build(&repository(), &files(vec![]), Some(&history())).timeline);
        assert_eq!(timeline["bucket"], "month");
        // Nothing happened in February, so it is left out.
        assert_eq!(timeline["t"], serde_json::json!(["2026-01", "2026-03"]));
        assert_eq!(timeline["commits"], serde_json::json!([2, 1]));
        assert_eq!(timeline["commits_agent"], serde_json::json!([0, 1]));
        assert_eq!(timeline["added"], serde_json::json!([16, 5]));
        assert_eq!(timeline["added_agent"], serde_json::json!([0, 5]));
    }

    #[test]
    fn regions_follow_sorted_files_and_renames_and_select_each_eligible_date() {
        let files = files(vec![
            file("z.rs", 20, None, Flags::default()),
            file("a.rs", 10, None, Flags::default()),
        ]);
        let review_trailer = "Reviewed-by: Reviewer <review@example.invalid>";
        let review = format!("Change\n\n{review_trailer}");
        let edit = 1_767_300_000; // January
        let reviewed = 1_769_904_000; // February
        let renamed = 1_772_755_200; // March
        let later = 1_775_433_600; // April, later than HEAD's committer clock
        let history = History {
            commits: vec![
                commit(
                    later,
                    "fix@example.invalid",
                    &review,
                    vec![change("z.rs", 1)],
                ),
                commit(
                    renamed,
                    "fix@example.invalid",
                    &review,
                    vec![Change {
                        renamed_from: Some("old.rs".into()),
                        deleted: 0,
                        ..change("z.rs", 0)
                    }],
                ),
                commit(
                    reviewed,
                    "fix@example.invalid",
                    &format!("{CLAUDE}{review_trailer}"),
                    vec![change("old.rs", 5)],
                ),
                commit(
                    edit,
                    "fix@example.invalid",
                    "Replacement",
                    vec![change("old.rs", 3)],
                ),
            ],
            lossy_paths: false,
        };
        let repo = Repository {
            committed_at: renamed,
            ..repository()
        };
        let viewer = Some(ViewerOptions {
            source: false,
            land: false,
            recorded: Some(&[
                crate::evidence::RecordedLines { human: 4, agent: 3 },
                Default::default(),
            ]),
        });
        let bundle = build_with_evidence(
            &repo,
            &files,
            Some(&history),
            LineLayer::Unavailable,
            viewer,
        );
        let timeline = parsed(&bundle.timeline);
        let columns = parsed(&bundle.files);
        assert_eq!(columns["path"], serde_json::json!(["a.rs", "z.rs"]));
        assert_eq!(columns["commits"], serde_json::json!([0, 4]));
        assert_eq!(columns["added_agent"], serde_json::json!([0, 5]));
        assert_eq!(
            timeline["regions"][0],
            serde_json::json!({
                "human_lines": 0, "top_commits": 0, "edit_at": null, "review_at": null, "months": []
            })
        );
        let mut region = timeline["regions"][1].clone();
        let score = region
            .as_object_mut()
            .expect("region")
            .remove("score")
            .and_then(|s| s.as_f64())
            .expect("numeric score");
        assert!((score - 0.3729914446795592).abs() < 1e-12);
        assert_eq!(
            region,
            serde_json::json!({
                "human_lines": 4, "agent_lines": 3, "top_commits": 4, "edit_at": edit, "review_at": reviewed,
                "months": [0,3,0, 1,5,5, 3,1,0]
            })
        );
        assert_eq!(
            timeline["t"],
            serde_json::json!(["2026-01", "2026-02", "2026-03", "2026-04"])
        );
        assert!(!String::from_utf8_lossy(&bundle.timeline).contains("example.invalid"));
    }

    #[test]
    fn months_are_counted_in_utc_across_leap_years_and_before_1970() {
        let cases = [
            (0, (1970, 1)),
            (-1, (1969, 12)),
            (951_782_400, (2000, 2)), // 2000-02-29 00:00:00
            (951_868_799, (2000, 2)), // 2000-02-29 23:59:59
            (951_868_800, (2000, 3)), // 2000-03-01 00:00:00
            (1_709_251_199, (2024, 2)),
            (1_709_251_200, (2024, 3)),
            (4_102_444_799, (2099, 12)),
            (4_102_444_800, (2100, 1)),
            (1_794_700_000, (2026, 11)),
        ];
        for (seconds, expected) in cases {
            assert_eq!(month_of(seconds), expected, "{seconds}");
        }
    }

    #[test]
    fn the_manifest_holds_the_checksums_of_the_other_files() {
        let bundle = build(&repository(), &files(vec![]), Some(&history()));
        let manifest = parsed(&bundle.manifest);
        assert_eq!(manifest["files"]["href"], "files.json");
        assert_eq!(manifest["files"]["sha256"], sha256(&bundle.files));
        assert_eq!(manifest["timeline"]["href"], "timeline.json");
        assert_eq!(manifest["timeline"]["sha256"], sha256(&bundle.timeline));
    }

    #[test]
    fn sha256_matches_the_published_test_vectors() {
        // FIPS 180-2, appendix B.1, and the hash of nothing.
        assert_eq!(
            sha256(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            sha256(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
    }

    #[test]
    fn the_same_scan_gives_the_same_bytes() {
        let files = files(vec![
            file("a.rs", 11, Some("Rust"), Flags::default()),
            file("b.rs", 5, Some("Rust"), Flags::default()),
        ]);
        let first = build(&repository(), &files, Some(&history()));
        let second = build(&repository(), &files, Some(&history()));
        assert_eq!(first, second);
    }

    #[test]
    fn a_bundle_holds_no_author() {
        let bundle = build(&repository(), &files(vec![]), Some(&history()));
        for bytes in [&bundle.manifest, &bundle.files, &bundle.timeline] {
            let text = String::from_utf8_lossy(bytes);
            assert!(!text.contains("example.com"), "{text}");
            assert!(!text.contains("Someone"), "{text}");
            assert!(!text.contains("dependabot"), "{text}");
        }
    }

    #[test]
    fn run_json_is_one_compact_line() {
        let run = Run {
            started_at: 1_794_700_000,
            host: Host {
                os: "linux",
                arch: "x86_64",
                cores: 4,
            },
            git: "2.52.0".to_owned(),
            jobs: 4,
            processes: 2,
            timings_ms: Timings {
                discover: 1,
                files: 2,
                history: 3,
                bundle: 4,
                total: 10,
            },
        };
        assert_eq!(
            String::from_utf8(run.to_json()).unwrap(),
            "{\"started_at\":1794700000,\"host\":{\"os\":\"linux\",\"arch\":\"x86_64\",\
             \"cores\":4},\"git\":\"2.52.0\",\"jobs\":4,\"processes\":2,\"timings_ms\":\
             {\"discover\":1,\"files\":2,\"history\":3,\"bundle\":4,\"total\":10}}\n"
        );
    }
}
