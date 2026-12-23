# fogline

Maps which parts of a codebase arrived in agent-attributed commits.

## Open a repository map

Once v0.1.0 is published, run this from a Git work tree with Git 2.25 or newer installed.

```bash
npx --yes fogline@0.1.0
```

For a repository you do not trust, start Fogline from a folder outside it and pass the path, as in `npx --yes fogline@0.1.0 path/to/repository`; [SECURITY.md](https://github.com/ShreeBohara/fogline/blob/main/SECURITY.md) explains why.

Fogline opens a local map in your browser. Select a file to inspect its history, or choose **About this data** to see how the estimates are calculated. Press Ctrl-C in the terminal to stop serving. For a source build or a static export, see the [project README](https://github.com/ShreeBohara/fogline#build-and-test).

## How this package works

This package is a small launcher with no dependencies. The program itself is a native binary, and npm installs it from one of five platform packages, chosen by your operating system and CPU:

| Platform | Package |
|---|---|
| macOS on Apple silicon | `@fogline/cli-darwin-arm64` |
| macOS on Intel | `@fogline/cli-darwin-x64` |
| Linux on x64 | `@fogline/cli-linux-x64` |
| Linux on Arm | `@fogline/cli-linux-arm64` |
| Windows on x64 | `@fogline/cli-win32-x64` |

The Linux binaries are static, so they run on any distribution, Alpine included.

No install script runs, so `--ignore-scripts` is safe. The platform packages are optional dependencies: an install that leaves those out (`--omit=optional`) has no binary to run, and the launcher says so.

To run a binary you built yourself, set `FOGLINE_BINARY` to its path.

## Licence

MIT
