//! Benchmark adapter. Read sampled paths from stdin and print their line SHAs.

use std::io;
use std::path::Path;

use kenmap_core::{files, origins, repo};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1);
    let root = args.next().ok_or("expected a corpus repository path")?;
    let pin = args.next().ok_or("expected an exact commit ID")?;
    if args.next().is_some() {
        return Err("expected only a repository path and commit ID".into());
    }
    let repository = repo::discover(Path::new(&root))?;
    if repository.head != pin.to_string_lossy() || repository.shallow || repository.partial_clone {
        return Err("expected a full copy of the pinned repository".into());
    }

    let paths: Vec<String> = serde_json::from_reader(io::stdin().lock())?;
    let entries = files::list(&repository)?.entries;
    let sample = paths
        .iter()
        .map(|path| {
            let index = entries
                .binary_search_by(|entry| entry.path.cmp(path))
                .ok()?;
            Some(entries[index].clone())
        })
        .collect::<Option<Vec<_>>>()
        .ok_or("sample path missing from repository")?;
    let started = std::time::Instant::now();
    let replay = origins::replay(&repository, &sample, 8)?;
    eprintln!("replay took {:.3}s", started.elapsed().as_secs_f64());
    let shas: Vec<Vec<&str>> = replay
        .lines
        .iter()
        .map(|file| {
            file.iter()
                .map(|&index| replay.commits[index as usize].as_str())
                .collect()
        })
        .collect();
    serde_json::to_writer(io::stdout().lock(), &shas)?;
    Ok(())
}
