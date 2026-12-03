//! Run the browser benchmark with the viewer's own Playwright version.

use std::env;
use std::path::Path;
use std::process::Command;

pub(super) fn run(root: &Path, args: &[String]) -> Result<(), String> {
    let cwd =
        env::current_dir().map_err(|err| format!("could not find current directory: {err}"))?;
    let status = Command::new("node")
        .arg(root.join("bench/e2e/run.mjs"))
        .args(args)
        .env("FOGLINE_E2E_CWD", cwd)
        .current_dir(root)
        .status()
        .map_err(|err| format!("could not start Node for the browser benchmark: {err}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("browser benchmark failed ({status})"))
    }
}
