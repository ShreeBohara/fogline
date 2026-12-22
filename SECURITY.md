# Security

## Reporting a problem

Please report security problems privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. If that option is not shown, open an issue that says only that you have a security report, with no details, and the maintainer will arrange a private channel.

Fogline is pre-alpha and has no supported releases yet. Reports are still welcome, and fixes land on `main`.

## What the tool promises

These are design rules, and a break in any of them is a security bug:

- **It does not modify what it scans.** A scan reads a repository through git and writes nothing inside it.
- **The scanner reads local objects.** Scans and line reports use the checked-out Git history, and the engine has no HTTP client.
- **A scan starts nothing that the repository brings along.** A repository can name programs in its git configuration, its attributes and its hooks. Fogline keeps git from starting any of them. A repository can also hold a file named `git`. Fogline looks for git only in the entries of your `PATH` that are full paths, because any other, such as `.`, can lead into the scanned folder. A full path into that folder still counts, and `npx` adds one when you start it inside the repository. For a repository you do not trust, start Fogline from a folder outside it and pass the path.
- **The map is local.** The viewer binds a loopback port with a random capability URL. A static export contains source only on explicit request and has no test-execution endpoint.
- **Practice runs offline.** The terminal setup command builds the grader from public packages. A browser-initiated test uses the installed image in a fresh local container with external networking disabled and no host mounts. A request that starts work has to present the capability, the exact local origin and the expected JSON headers.
- **Learning records stay local.** A passed test writes an immutable receipt outside the scanned checkout. The file report and map read it at the matching revision and blob. A repeat open can reuse local aggregate line counts. The temporary grader snapshot excludes Git metadata, untracked files and filesystem links.

[Local grader and trust boundary](docs/adr/0008-local-test-grading.md) · [Exercise specification](docs/specs/phase-5.md) · [How git is called, with the known limits](docs/specs/phase-1.md#53-how-git-is-called)
