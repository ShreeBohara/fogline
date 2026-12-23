//! Read the content of many files at the pinned commit, one after another.
//!
//! One `git cat-file --batch` answers for all of them. Its requests are
//! object ids, so an unusual file name cannot confuse it, and the files of
//! the work tree are never opened. All ids are sent at once instead of one
//! per answer: on Django's 7,000 files, waiting for each answer before
//! asking for the next file would add thousands of pauses.

use std::io::{self, BufRead, BufReader, Read, Write};
use std::process::Stdio;
use std::thread;

use crate::files::FileEntry;
use crate::git;
use crate::repo::Repository;

/// Calls `each` with the index of a file in `files` and its content, for
/// every file that `wanted` picks, in order. The content is only lent, so
/// memory holds one file at a time.
pub(crate) fn read_each(
    repo: &Repository,
    files: &[FileEntry],
    wanted: impl Fn(&FileEntry) -> bool,
    mut each: impl FnMut(usize, &[u8]),
) -> Result<(), git::Error> {
    let picked: Vec<(usize, &FileEntry)> = files
        .iter()
        .enumerate()
        .filter(|(_, file)| wanted(file))
        .collect();
    if picked.is_empty() {
        return Ok(());
    }
    const ARGS: [&str; 3] = ["cat-file", "--batch", "--buffer"];
    let mut git = git::command()
        .current_dir(&repo.root)
        .args(ARGS)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|err| git::could_not_start(err, &repo.root))?;
    let mut stdin = git.stdin.take().expect("piped git stdin");
    let mut answers = BufReader::new(git.stdout.take().expect("piped git stdout"));
    let ids: String = picked
        .iter()
        .map(|(_, file)| format!("{}\n", file.blob_id))
        .collect();
    let result = thread::scope(|scope| {
        // Git starts to answer before it has read every id, so a second
        // thread does the writing. It drops stdin at the end, which tells
        // git that the list is complete.
        let writer = scope.spawn(move || stdin.write_all(ids.as_bytes()));
        let result: io::Result<()> = (|| {
            let mut content = Vec::new();
            for (index, file) in picked {
                read_one(&mut answers, file, &mut content)?;
                each(index, &content);
            }
            Ok(())
        })();
        if result.is_err() {
            let _ = git.kill();
        }
        // Closing our end first: a git that still writes would never exit.
        drop(answers);
        let status = git.wait();
        let written = writer.join().expect("the id writer does not panic");
        result?;
        written?;
        if !status?.success() {
            return Err(io::Error::other("git cat-file did not finish"));
        }
        Ok(())
    });
    result.map_err(git::Error::Io)
}

/// One answer is `<id> blob <size>`, a line break, the content, and one
/// more line break.
fn read_one(answers: &mut impl BufRead, file: &FileEntry, content: &mut Vec<u8>) -> io::Result<()> {
    let expected = format!("{} blob {}\n", file.blob_id, file.bytes);
    content.resize(expected.len(), 0);
    answers.read_exact(content)?;
    if content.as_slice() != expected.as_bytes() {
        return Err(io::Error::other("git cat-file answered for another file"));
    }
    content.clear();
    answers.take(file.bytes).read_to_end(content)?;
    let mut end = [0];
    answers.read_exact(&mut end)?;
    if content.len() as u64 != file.bytes || end != *b"\n" {
        return Err(io::Error::other("git cat-file sent an incomplete file"));
    }
    Ok(())
}
