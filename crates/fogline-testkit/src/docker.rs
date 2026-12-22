//! A stand-in for Docker, so tests of the exercise flow run anywhere.
//!
//! Fogline grades an answer by running a project's test in a Docker
//! container. The script installed here answers Fogline's Docker commands
//! instead and grades by looking for a piece of text in the answer, so a
//! test can say which answers pass. It needs only `sh` and `gzip`, which is
//! why it exists for Unix only.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// The script, also read by the viewer's Node tests.
pub const SCRIPT: &str = include_str!("fake-docker.sh");

/// A folder holding the stand-in as `docker`. Put [`FakeDocker::bin`] first
/// on `PATH` of the program under test.
pub struct FakeDocker {
    dir: tempfile::TempDir,
}

impl FakeDocker {
    /// Installs the stand-in. An answer passes when the edited file contains
    /// `pass`, which may span lines.
    pub fn new(pass: &str) -> io::Result<Self> {
        let dir = tempfile::tempdir()?;
        let program = dir.path().join("docker");
        fs::write(&program, SCRIPT)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&program, fs::Permissions::from_mode(0o755))?;
        }
        fs::write(dir.path().join("pass"), pass)?;
        Ok(Self { dir })
    }

    /// The folder to put first on `PATH`.
    pub fn bin(&self) -> &Path {
        self.dir.path()
    }

    /// `PATH` with the stand-in first, so `docker` finds it.
    pub fn path_variable(&self) -> std::ffi::OsString {
        let mut folders = vec![self.bin().to_path_buf()];
        if let Some(path) = std::env::var_os("PATH") {
            folders.extend(std::env::split_paths(&path));
        }
        std::env::join_paths(folders).expect("PATH folders join")
    }

    /// While slow, every test run waits until Fogline removes its container.
    pub fn set_slow(&self, slow: bool) -> io::Result<()> {
        let flag = self.dir.path().join("slow");
        if slow {
            fs::write(flag, "")
        } else {
            match fs::remove_file(flag) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
                _ => Ok(()),
            }
        }
    }

    /// While set, every run reports no verdict with this reason, as test
    /// code sharing the grader's container could forge. `None` clears it.
    /// The text must already be escaped for a JSON string.
    pub fn say(&self, reason: Option<&str>) -> io::Result<()> {
        let file = self.dir.path().join("say");
        match reason {
            Some(text) => fs::write(file, text),
            None => match fs::remove_file(file) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
                _ => Ok(()),
            },
        }
    }

    /// The stand-in's log so far, such as a test run (`run NAME`) or a
    /// removal (`rm NAME`). The script lists every kind of line.
    pub fn calls(&self) -> Vec<String> {
        fs::read_to_string(self.dir.path().join("calls"))
            .unwrap_or_default()
            .lines()
            .map(str::to_owned)
            .collect()
    }

    /// The input of every run so far, decompressed, oldest first.
    pub fn inputs(&self) -> Vec<PathBuf> {
        self.calls()
            .iter()
            .filter_map(|call| call.strip_prefix("run "))
            .map(|name| self.dir.path().join(format!("{name}.in")))
            .collect()
    }
}
