//! `--out`: the folder a scan writes its bundle into (spec section 5.1).
//!
//! A scan never writes into the repository it reads. So before anything is
//! scanned, [`check`] makes sure the folder is outside the repository:
//! outside its work tree and outside its git folders. Folders are compared
//! as folders on disk, not as text, so another way of writing the same
//! folder still counts as that folder: through a symbolic link, or in other
//! capitals on macOS and Windows, where file names ignore case.
//!
//! A bundle is assembled next to the destination and published as a
//! directory. The destination must be new or empty so publication cannot
//! replace existing files or mix generations of a bundle.

use std::fs;
use std::io::{self, Write};
use std::path::{self, Component, Path, PathBuf};

use kenmap_core::bundle::{self, Bundle};
use kenmap_core::repo::Repository;

use crate::scan::shown;
use crate::{EXIT_FAILURE, EXIT_USAGE, Failure};

/// Checks the folder that `--out` names, and returns it as it will be
/// written to.
pub fn check(dir: &Path, found: &Repository) -> Result<PathBuf, Failure> {
    let target = outside_repository(dir, found)?;
    check_empty(&target)?;
    Ok(target)
}

/// Resolve the physical directory before storing private state or staging an exercise.
pub(crate) fn outside_repository(dir: &Path, found: &Repository) -> Result<PathBuf, Failure> {
    if found.inside_git_dir && !found.bare {
        return Err(Failure::new(
            EXIT_USAGE,
            "Pass a path in the work tree to scan with --out. The scan started inside \
             the Git directory and cannot establish which work tree to protect.",
        ));
    }

    let target = resolve(dir).map_err(|err| {
        Failure::new(
            EXIT_USAGE,
            format!("cannot write the bundle to {}: {err}", shown(dir)),
        )
    })?;

    let folders = found
        .folders()
        .map_err(|err| Failure::new(EXIT_FAILURE, err.to_string()))?;
    for folder in folders {
        if is_inside(&target, &folder).map_err(|err| {
            Failure::new(
                EXIT_FAILURE,
                format!("could not verify the location of {}: {err}", shown(dir)),
            )
        })? {
            return Err(Failure::new(
                EXIT_USAGE,
                format!(
                    "{} is inside the repository being scanned, and kenmap never writes there. \
                     Pass a folder outside the repository to --out.",
                    shown(dir)
                ),
            ));
        }
    }

    if target.exists() && !target.is_dir() {
        return Err(Failure::new(
            EXIT_USAGE,
            format!("{} is not a folder. Pass a folder to --out.", shown(dir)),
        ));
    }
    Ok(target)
}

fn check_empty(dir: &Path) -> Result<(), Failure> {
    let mut entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        // It is made when the bundle is written.
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(err) => {
            return Err(Failure::new(
                EXIT_FAILURE,
                format!("could not read {}: {err}", shown(dir)),
            ));
        }
    };
    if let Some(entry) = entries.next() {
        entry.map_err(|err| {
            Failure::new(
                EXIT_FAILURE,
                format!("could not read {}: {err}", shown(dir)),
            )
        })?;
        return Err(Failure::new(
            EXIT_USAGE,
            format!(
                "{} is not empty. Pass a new or empty folder to --out.",
                shown(dir)
            ),
        ));
    }
    Ok(())
}

/// Publishes all four files in one directory rename. Staging beside the
/// destination keeps the rename on one filesystem. Failed staging leaves
/// the destination untouched and the temporary directory cleans itself up.
pub fn write(dir: &Path, bundle: &Bundle, run: &[u8]) -> Result<(), Failure> {
    publish(dir, |stage| write_bundle(stage, bundle, run))
}

/// What an export holds beside the four files of a bundle.
pub struct Made<'a> {
    pub structure: &'a [u8],
    /// Without history there is no land.
    pub land: Option<&'a [u8]>,
    /// Only when the person asked to include it.
    pub source: Option<&'a crate::source::SourceReader>,
}

pub fn write_export(
    dir: &Path,
    bundle: &Bundle,
    run: &[u8],
    made: Made<'_>,
    jobs: usize,
) -> Result<(), Failure> {
    publish(dir, |stage| {
        for &(name, _, bytes) in crate::viewer::ASSETS {
            let target = stage.join(name);
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::write(target, bytes)?;
        }
        let data = stage.join("bundle");
        fs::create_dir(&data)?;
        write_bundle(&data, bundle, run)?;
        fs::write(data.join("structure.json"), made.structure)?;
        if let Some(land) = made.land {
            fs::write(data.join(bundle::LAND), land)?;
        }
        if let Some(source) = made.source {
            source.write_all(&data.join("source"), jobs)?;
        }
        Ok(())
    })
}

fn write_bundle(stage: &Path, bundle: &Bundle, run: &[u8]) -> io::Result<()> {
    let files: [(&str, &[u8]); 4] = [
        (bundle::FILES, &bundle.files),
        (bundle::TIMELINE, &bundle.timeline),
        (bundle::RUN, run),
        (bundle::MANIFEST, &bundle.manifest),
    ];
    for (name, bytes) in files {
        fs::File::create_new(stage.join(name)).and_then(|mut file| file.write_all(bytes))?;
    }

    Ok(())
}

fn publish(dir: &Path, fill: impl FnOnce(&Path) -> io::Result<()>) -> Result<(), Failure> {
    let failed = |path: &Path, err: io::Error| {
        Failure::new(
            EXIT_FAILURE,
            format!("could not write the bundle to {}: {err}", shown(path)),
        )
    };
    let parent = dir
        .parent()
        .ok_or_else(|| Failure::new(EXIT_USAGE, "Pass a new or empty folder to --out."))?;
    fs::create_dir_all(parent).map_err(|err| failed(parent, err))?;
    let mut staging = tempfile::Builder::new();
    staging.prefix(".kenmap-");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        staging.permissions(fs::Permissions::from_mode(0o700));
    }
    let staged = staging
        .tempdir_in(parent)
        .map_err(|err| failed(parent, err))?;
    fill(staged.path()).map_err(|err| failed(dir, err))?;
    check_empty(dir)?;
    // Unix can rename over an existing empty directory. Windows requires
    // removing it first. remove_dir fails if another scan has populated it.
    #[cfg(windows)]
    match fs::remove_dir(dir) {
        Ok(()) => {}
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(err) => return Err(failed(dir, err)),
    }
    fs::rename(staged.path(), dir).map_err(|err| failed(dir, err))?;
    let _ = staged.keep();
    Ok(())
}

/// The folder as it will be written to: absolute, and with every symbolic
/// link and every `..` resolved by the system in the part of it that
/// exists. The part that does not exist yet will be made of new folders,
/// which are not links, so a `..` there takes off the folder before it.
fn resolve(dir: &Path) -> io::Result<PathBuf> {
    let absolute = path::absolute(dir)?;
    let mut resolved = PathBuf::new();
    for component in absolute.components() {
        match component {
            Component::ParentDir => {
                resolved.pop();
            }
            Component::CurDir => {}
            Component::Prefix(_) | Component::RootDir => resolved.push(component),
            Component::Normal(_) => {
                resolved.push(component);
                match fs::symlink_metadata(&resolved) {
                    Ok(_) => resolved = fs::canonicalize(&resolved)?,
                    Err(err) if err.kind() == io::ErrorKind::NotFound => {}
                    Err(err) => return Err(err),
                }
            }
        }
    }
    Ok(resolved)
}

/// True when `path` is `folder`, or is somewhere inside it.
///
/// `path` has to be resolved already. Each folder above it is then the
/// folder that holds it on disk, and is compared with `folder` by what the
/// system says it is, not by its name.
fn is_inside(path: &Path, folder: &Path) -> io::Result<bool> {
    let folder = identity(folder)?;
    for ancestor in path
        .ancestors()
        .take_while(|ancestor| ancestor.is_absolute())
    {
        match identity(ancestor) {
            Ok(candidate) if candidate == folder => return Ok(true),
            Ok(_) => {}
            Err(err) if err.kind() == io::ErrorKind::NotFound => {}
            Err(err) => return Err(err),
        }
    }
    Ok(false)
}

/// What tells one folder on disk from another. On Unix it is the device and
/// the inode, which every name of a folder shares: one in other capitals on
/// a disk that ignores case, which `fs::canonicalize` corrects on macOS and
/// does not on Linux, and one where the same folder is mounted twice.
#[cfg(unix)]
fn identity(path: &Path) -> io::Result<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    fs::metadata(path).map(|meta| (meta.dev(), meta.ino()))
}

/// Windows has no such number in Rust's standard library. There, though,
/// the system's own form of a path names a folder as it is stored, in its
/// own capitals and with links resolved, so two names of one folder give
/// the same path.
#[cfg(not(unix))]
fn identity(path: &Path) -> io::Result<PathBuf> {
    fs::canonicalize(path)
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

        assert!(is_inside(&repo, &repo).unwrap());
        assert!(is_inside(&repo.join("src"), &repo).unwrap());
        assert!(is_inside(&repo.join("new/deeper"), &repo).unwrap());
        assert!(!is_inside(&repo.with_file_name("repo-out"), &repo).unwrap());
        assert!(!is_inside(repo.parent().unwrap(), &repo).unwrap());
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
        assert!(is_inside(&repo.join("bundle"), &other_name).unwrap());
    }

    #[cfg(unix)]
    #[test]
    fn a_symbolic_link_into_a_folder_is_inside_it() {
        let temp = tempfile::tempdir().unwrap();
        let repo = temp.path().join("repo");
        fs::create_dir(&repo).unwrap();
        let link = temp.path().join("link");
        std::os::unix::fs::symlink(&repo, &link).unwrap();
        assert!(is_inside(&resolve(&link.join("out")).unwrap(), &repo).unwrap());
    }
}
