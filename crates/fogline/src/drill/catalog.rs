//! Fast paths for real project tests. Both files and the function must still
//! exist at the scanned revision; every exercise passes ordinary preflight.
use fogline_core::files::Files;
use serde::Serialize;

type Example = (&'static str, &'static str, &'static str, &'static str);
const EXAMPLES: &[Example] = &[
    (
        "apps/api/src/core/github/repo_manager.py",
        "parse_github_url",
        "apps/api/tests/unit/test_repo_manager.py",
        "test_parse_github_url_extracts_owner_and_repo",
    ),
    (
        "apps/api/src/core/github/repo_manager.py",
        "get_file_content",
        "apps/api/tests/unit/test_repo_manager.py",
        "test_get_file_content_reads_valid_repo_file",
    ),
    (
        "src/search/identifier-segments.ts",
        "splitIdentifierSegments",
        "__tests__/identifier-segments.test.ts",
        "handles acronym runs — HTML stays one segment",
    ),
    (
        "src/search/identifier-segments.ts",
        "segmentLookupVariants",
        "__tests__/identifier-segments.test.ts",
        "bare-s plurals no longer mint a bogus -es sibling (#1145)",
    ),
    (
        "src/search/query-paths.ts",
        "queryMightContainPaths",
        "__tests__/query-paths.test.ts",
        "fires on slashes and dotted basenames",
    ),
    (
        "graphify/paths.py",
        "write_text_atomic",
        "tests/test_atomic_writes.py",
        "test_write_text_atomic_writes_and_leaves_no_tmp",
    ),
    (
        "graphify/paths.py",
        "write_json_atomic",
        "tests/test_atomic_writes.py",
        "test_write_json_atomic_roundtrip",
    ),
    (
        "django/utils/termcolors.py",
        "colorize",
        "tests/utils_tests/test_termcolors.py",
        "TermColorTests::test_colorize_fg_bg",
    ),
    (
        "django/utils/termcolors.py",
        "parse_color_setting",
        "tests/utils_tests/test_termcolors.py",
        "TermColorTests::test_simple_palette",
    ),
    (
        "packages/viewer/src/source.ts",
        "readSource",
        "packages/viewer/src/source.test.ts",
        "preserves blank lines, CRLF, and the unterminated final line",
    ),
    (
        "packages/viewer/src/map/colors.ts",
        "fileLabelColor",
        "packages/viewer/src/map/colors.test.ts",
        "keeps the label and selection mark legible on every file fill",
    ),
];

pub(super) fn known(path: &str, symbol: &str) -> Option<(&'static str, &'static str)> {
    EXAMPLES
        .iter()
        .find(|e| e.0 == path && e.1 == symbol)
        .map(|e| (e.2, e.3))
}

#[derive(Serialize)]
pub(crate) struct Starter {
    pub(crate) file: usize,
    pub(crate) symbol: String,
}

pub(crate) fn starters(files: &Files) -> Vec<Starter> {
    let index = |p: &str| {
        files
            .entries
            .binary_search_by(|f| f.git_path().cmp(p.as_bytes()))
            .ok()
    };
    EXAMPLES
        .iter()
        .filter_map(|&(path, symbol, test, _)| {
            let file = index(path)?;
            index(test)?;
            Some(Starter {
                file,
                symbol: symbol.to_owned(),
            })
        })
        .collect()
}
