//! Hands two build-time facts to the crate: the target triple, which only
//! build scripts can see, and the commit a release was built from, which the
//! release workflow passes in `FOGLINE_BUILD_COMMIT`. The script never runs
//! git, so a build from a source archive works the same way.

use std::{env, fmt::Write, fs, path::PathBuf};

fn main() {
    embed_viewer();
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-env-changed=FOGLINE_BUILD_COMMIT");

    let target = env::var("TARGET").unwrap_or_else(|_| "unknown".to_owned());
    println!("cargo:rustc-env=FOGLINE_TARGET={target}");

    if let Ok(commit) = env::var("FOGLINE_BUILD_COMMIT")
        && !commit.is_empty()
    {
        println!("cargo:rustc-env=FOGLINE_BUILD_COMMIT={commit}");
    }
}

/// A normal Rust-only checkout can still scan without Node. Release builders
/// set FOGLINE_REQUIRE_VIEWER after building Vite's output from this checkout.
fn embed_viewer() {
    // Cargo may reuse the compiled build script across worktrees. Resolve the
    // current crate when the script runs so the packaged viewer is its sibling.
    let manifest_dir = env::var_os("CARGO_MANIFEST_DIR").expect("Cargo sets CARGO_MANIFEST_DIR");
    let dist = PathBuf::from(manifest_dir).join("../../packages/viewer/dist");
    let output = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo sets OUT_DIR"));
    let snapshot = output.join("viewer");
    println!("cargo:rerun-if-changed={}", dist.display());
    println!("cargo:rerun-if-env-changed=FOGLINE_REQUIRE_VIEWER");
    let mut files = Vec::new();
    if dist.join("index.html").is_file() {
        files.push(("index.html".to_owned(), "text/html; charset=utf-8"));
        for entry in fs::read_dir(dist.join("assets")).expect("read viewer assets") {
            let path = entry.expect("read viewer asset").path();
            if !path.is_file() {
                continue;
            }
            let mime = match path.extension().and_then(|ext| ext.to_str()) {
                Some("js") => "text/javascript; charset=utf-8",
                Some("css") => "text/css; charset=utf-8",
                Some("woff2") => "font/woff2",
                Some("svg") => "image/svg+xml",
                _ => continue,
            };
            let name = path
                .file_name()
                .and_then(|name| name.to_str())
                .expect("UTF-8 asset name");
            files.push((format!("assets/{name}"), mime));
        }
        assert!(
            files.iter().any(|(name, _)| name.ends_with(".js")),
            "viewer JavaScript is missing"
        );
        files.sort_unstable();
    } else if env::var_os("FOGLINE_REQUIRE_VIEWER").is_some() {
        panic!("Build the viewer first: pnpm --filter @fogline/viewer run build");
    }
    let mut generated = String::from("&[\n");
    fs::create_dir_all(snapshot.join("assets")).expect("create viewer snapshot directory");
    for (name, mime) in files {
        // rustc runs after this script. A Vite rebuild in between can unlink the
        // old hashed filenames, so include files from this Cargo build's copy.
        let pinned = snapshot.join(&name);
        fs::copy(dist.join(&name), &pinned).expect("snapshot built viewer asset");
        writeln!(
            generated,
            "({name:?}, {mime:?}, include_bytes!({pinned:?})),"
        )
        .expect("write array");
    }
    generated.push(']');
    fs::write(output.join("viewer_assets.rs"), generated).expect("write embedded asset table");
}
