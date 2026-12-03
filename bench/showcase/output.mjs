import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, realpath, rename, rmdir } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

async function physical(path) {
  if (existsSync(path)) return realpath(path);
  return join(await physical(dirname(path)), basename(path));
}

// Run before mkdir. A symlink or a linked worktree’s separate Git directory can
// otherwise put a staging directory amongst the objects Fogline is reading.
export async function guardOutput(output, cache, checkouts) {
  const destination = await physical(output);
  const inputs = [cache, ...checkouts];
  for (const checkout of checkouts) {
    if (!existsSync(checkout)) continue;
    for (const flag of ["--git-dir", "--git-common-dir"]) {
      const dir = execFileSync("git", ["-C", checkout, "rev-parse", flag], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
      inputs.push(resolve(checkout, dir));
    }
  }
  for (const input of inputs) {
    const distance = relative(await physical(input), destination);
    if (!distance || (distance.split(sep)[0] !== ".." && !isAbsolute(distance))) {
      throw Error("Choose an output outside the input repositories.");
    }
  }
}

export async function publish(staging, output) {
  // mkdir is the exclusive claim. Two builds can finish at the same time;
  // exactly one gets the destination, even if an empty directory appeared.
  await mkdir(output);
  const moved = [];
  try {
    for (const entry of ["maps", "gallery.css", "index.html"]) {
      await rename(join(staging, entry), join(output, entry));
      moved.push(entry);
    }
  } catch (error) {
    for (const entry of moved.reverse()) await rename(join(output, entry), join(staging, entry));
    await rmdir(output);
    throw error;
  }
}
