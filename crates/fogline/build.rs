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
    let dist = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../packages/viewer/dist");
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
    for (name, mime) in files {
        writeln!(
            generated,
            "({name:?}, {mime:?}, include_bytes!({:?})),",
            dist.join(&name)
        )
        .expect("write array");
    }
    generated.push(']');
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").expect("Cargo sets OUT_DIR")).join("viewer_assets.rs"),
        generated,
    )
    .expect("write embedded asset table");
}
