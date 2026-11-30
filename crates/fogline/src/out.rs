//! `--out`: the folder a scan writes its bundle into (spec section 5.1).
//!
//! A scan never writes into the repository it reads. So before anything is
//! scanned, [`check`] makes sure the folder is outside the repository:
//! outside its work tree and outside its git folders. Folders are compared
//! as folders on disk, not as text, so another way of writing the same
//! folder still counts as that folder: through a symbolic link, or in other
//! capitals on macOS and Windows, where file names ignore case.
//!
//! The folder must not hold anything but a bundle either, so that writing
//! one cannot replace a file of the user's. It may not exist yet, be empty,
//! or hold the files of an earlier bundle.

use std::fs;
use std::io;
use std::path::{self, Component, Path, PathBuf};

use fogline_core::bundle::{self, Bundle};
use fogline_core::repo::Repository;

use crate::scan::shown;
use crate::{EXIT_FAILURE, EXIT_USAGE, Failure};

/// The names of a bundle's files. A folder that holds only these holds an
/// earlier bundle, which a new one replaces.
const NAMES: [&str; 4] = [
    bundle::MANIFEST,
    bundle::FILES,
    bundle::TIMELINE,
    bundle::RUN,
];

/// Checks the folder that `--out` names, and returns it as it will be
/// written to.
pub fn check(dir: &Path, found: &Repository) -> Result<PathBuf, Failure> {
    let target = resolve(dir).map_err(|err| {
        Failure::new(
            EXIT_USAGE,
            format!("cannot write the bundle to {}: {err}", shown(dir)),
        )
    })?;

    let folders = found
        .folders()
        .map_err(|err| Failure::new(EXIT_FAILURE, err.to_string()))?;
    if folders.iter().any(|folder| is_inside(&target, folder)) {
        return Err(Failure::new(
            EXIT_USAGE,
            format!(
                "{} is inside the repository being scanned, and fogline never writes there. \
                 Pass a folder outside the repository to --out.",
                shown(dir)
            ),
        ));
    }

    if target.exists() && !target.is_dir() {
        return Err(Failure::new(
            EXIT_USAGE,
            format!("{} is not a folder. Pass a folder to --out.", shown(dir)),
        ));
    }
    let entries = match fs::read_dir(&target) {
        Ok(entries) => entries,
        // It is made when the bundle is written.
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(target),
        Err(err) => {
            return Err(Failure::new(
                EXIT_FAILURE,
                format!("could not read {}: {err}", shown(dir)),
            ));
        }
    };
    for entry in entries {
        let entry = entry.map_err(|err| {
            Failure::new(
                EXIT_FAILURE,
                format!("could not read {}: {err}", shown(dir)),
            )
        })?;
        let name = entry.file_name();
        let is_a_file = entry.file_type().is_ok_and(|kind| kind.is_file());
        if !is_a_file || !NAMES.iter().any(|known| name == *known) {
            return Err(Failure::new(
                EXIT_USAGE,
                format!(
                    "{} already holds something that is not part of a bundle: {}. Pass a new \
                     or empty folder to --out.",
                    shown(dir),
                    name.to_string_lossy()
                ),
            ));
        }
    }
    Ok(target)
}

/// Writes the bundle into the folder that [`check`] returned, and makes the
/// folder first if it does not exist. The manifest goes last: it names the
/// other files, so whoever finds it finds them complete.
pub fn write(dir: &Path, bundle: &Bundle, run: &[u8]) -> Result<(), Failure> {
    let failed = |path: &Path, err: io::Error| {
        Failure::new(
            EXIT_FAILURE,
            format!("could not write the bundle to {}: {err}", shown(path)),
        )
    };
    fs::create_dir_all(dir).map_err(|err| failed(dir, err))?;
    let files: [(&str, &[u8]); 4] = [
        (bundle::FILES, &bundle.files),
        (bundle::TIMELINE, &bundle.timeline),
        (bundle::RUN, run),
        (bundle::MANIFEST, &bundle.manifest),
    ];
    for (name, bytes) in files {
        let path = dir.join(name);
        fs::write(&path, bytes).map_err(|err| failed(&path, err))?;
    }
    Ok(())
}

/// The folder as it will be written to: absolute, and with every symbolic
/// link and every `..` resolved by the system in the part of it that
/// exists. The part that does not exist yet will be made of new folders,
/// which are not links, so a `..` there takes off the folder before it.
fn resolve(dir: &Path) -> io::Result<PathBuf> {
    let absolute = path::absolute(dir)?;
    let mut existing = PathBuf::new();
    let mut rest = Vec::new();
    for component in absolute.components() {
        if rest.is_empty() && existing.join(component).exists() {
            existing.push(component);
        } else {
            rest.push(component);
        }
    }
    let mut resolved = fs::canonicalize(&existing)?;
    for component in rest {
        match component {
            Component::ParentDir => {
                resolved.pop();
            }
            Component::CurDir => {}
            other => resolved.push(other),
        }
    }
    Ok(resolved)
}

/// True when `path` is `folder`, or is somewhere inside it.
///
/// `path` has to be resolved already. Each folder above it is then the
/// folder that holds it on disk, and is compared with `folder` by what the
/// system says it is, not by its name.
fn is_inside(path: &Path, folder: &Path) -> bool {
    let Some(folder) = identity(folder) else {
        return false;
    };
    path.ancestors()
        .any(|above| identity(above).is_some_and(|it| it == folder))
}

/// What tells one folder on disk from another. On Unix it is the device and
/// the inode, which every name of a folder shares: one in other capitals on
/// a disk that ignores case, which `fs::canonicalize` corrects on macOS and
/// does not on Linux, and one where the same folder is mounted twice.
#[cfg(unix)]
fn identity(path: &Path) -> Option<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    fs::metadata(path).ok().map(|meta| (meta.dev(), meta.ino()))
}

/// Windows has no such number in Rust's standard library. There, though,
/// the system's own form of a path names a folder as it is stored, in its
/// own capitals and with links resolved, so two names of one folder give
/// the same path.
#[cfg(not(unix))]
fn identity(path: &Path) -> Option<PathBuf> {
    fs::canonicalize(path).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_that_does_not_exist_yet_resolves_under_the_part_that_does() {
        let temp = tempfile::tempdir().unwrap();
        let base = fs::canonicalize(temp.path()).unwrap();
        assert_eq!(resolve(&temp.path().join("a/b")).unwrap(), base.join("a/b"));
        // A `..` in the new part takes off the folder before it.
        assert_eq!(
            resolve(&temp.path().join("a/../b/./c")).unwrap(),
            base.join("b/c")
        );
        // In the part that exists, the system resolves it.
        fs::create_dir(temp.path().join("x")).unwrap();
        assert_eq!(
            resolve(&temp.path().join("x/../y")).unwrap(),
            base.join("y")
        );
    }

    #[test]
    fn a_folder_is_inside_itself_and_its_parents_but_not_its_neighbours() {
        let temp = tempfile::tempdir().unwrap();
        let repo = fs::canonicalize(temp.path()).unwrap().join("repo");
        fs::create_dir_all(repo.join("src")).unwrap();
        fs::create_dir(repo.with_file_name("repo-out")).unwrap();

        assert!(is_inside(&repo, &repo));
        assert!(is_inside(&repo.join("src"), &repo));
        assert!(is_inside(&repo.join("new/deeper"), &repo));
        assert!(!is_inside(&repo.with_file_name("repo-out"), &repo));
        assert!(!is_inside(repo.parent().unwrap(), &repo));
    }

    /// The folder is compared as a folder, not as text: given through a
    /// link, it is still the folder the link leads to.
    #[cfg(unix)]
    #[test]
    fn a_folder_given_by_another_name_is_still_that_folder() {
        let temp = tempfile::tempdir().unwrap();
        let repo = fs::canonicalize(temp.path()).unwrap().join("repo");
        fs::create_dir(&repo).unwrap();
        let other_name = temp.path().join("other-name");
        std::os::unix::fs::symlink(&repo, &other_name).unwrap();
        assert!(is_inside(&repo.join("bundle"), &other_name));
    }

    #[cfg(unix)]
    #[test]
    fn a_symbolic_link_into_a_folder_is_inside_it() {
        let temp = tempfile::tempdir().unwrap();
        let repo = temp.path().join("repo");
        fs::create_dir(&repo).unwrap();
        let link = temp.path().join("link");
        std::os::unix::fs::symlink(&repo, &link).unwrap();
        assert!(is_inside(&resolve(&link.join("out")).unwrap(), &repo));
    }
}
