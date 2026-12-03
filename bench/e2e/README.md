# Embedded viewer browser benchmark

Install the workspace and its pinned Chromium build, build the viewer, then
build the release binary with the assets embedded.

```sh
pnpm install --frozen-lockfile
pnpm --filter @fogline/viewer exec playwright install chromium
pnpm --filter @fogline/viewer run build
FOGLINE_REQUIRE_VIEWER=1 cargo build --locked --release -p fogline
cargo xtask bench e2e
```

Set the build environment variable in your shell on Windows. The benchmark
itself works with Node 26 and the pinned Playwright Chromium on macOS, Linux
and Windows. Linux runners use Playwright's `install --with-deps chromium`.
Choose `--engine firefox` or `--engine webkit` to run the same benchmark with that
Playwright browser. Install it first with `pnpm --filter @fogline/viewer exec playwright install firefox webkit`.
The measurements file records the version under the selected engine's name.

The default test creates a disposable Git fixture with a synthetic tool marker.
It starts the release executable and loads the viewer over its loopback server.
It checks the ready event, painted cells, keyboard layer switching, hover and
selection, the caveats dialog, and every page request. It saves `fixture.png`
and checks that restoring the original layer restores the canvas screenshot
captured in the same browser. The loaded JavaScript must fit in 700,000 bytes
gzipped. Screenshots and `measurements.json` go to `target/bench/e2e/` by default.

Run the timing benchmark on a local checkout at the pinned Django commit in
`bench/corpus.toml`. It requires full history. Each timed trial starts a fresh CLI process and browser context, including the first trial.

```sh
cargo xtask bench e2e --django bench/repos/django --runs 5 --artifacts target/bench/django
```

Use `--repo DIR` to time another local repository, or `--bin FILE` to use a
different build. Repository benchmarks save the first loaded frame as
`repository.png`. Use an artifacts directory outside the supplied repository. The report records the
commit, Chromium version, platform, each sample and the medians. The browser
is already running for every sample, with a fresh context. Startup is measured
from spawn to the viewer's first `fogline:ready` event. Paint is measured from
the last bundle response to the frame after the renderer reports ready. The
15 s startup ceiling applies to every timed Django sample. The 500 ms first-frame ceiling applies to every Django sample. The run also checks that surviving-line colours and an attributed physical source row at `django/db/models/base.py:382`, and distinct visible commit-author gutters on the same real file each paint within 10 seconds of starting the CLI. The report retains the earlier 8 s startup target.

For a live Phase 2 bundle, the first map can paint while Fogline traces
surviving lines. Pass `--measure-origins` to also record
`survivingReadyMs`, the elapsed time from process spawn until the
surviving-line layer appears and paints. Initial map timing still uses
`fogline:ready` and excludes the provenance response. Pass
`--baseline-bin FILE` to compare against another build under the same
Chromium session and fixture. The benchmark alternates which build runs
first and reports the baseline samples and medians separately.

## Production pan and zoom at 7,000 and 50,000 files

```sh
cargo xtask bench e2e --synthetic-7000 --runs 3 --artifacts target/bench/synthetic-7000
cargo xtask bench e2e --synthetic-50000 --runs 3 --artifacts target/bench/synthetic-50000
```

This creates a two-commit Git fixture containing the requested number of drawable text files.
It checks the same release server and first-frame budget on that input.
The first-frame result is separate from the pinned Django measurement.

The benchmark drives pan keys, small alternating wheel events and a continuous
zoom from the overview into individual files and back. Each phase lasts 1.5 seconds. It counts actual map draw submissions and reports their
cadence, 95th-percentile interval and 95th-percentile synchronous draw
time. Browser animation ticks schedule the inputs. They are excluded
from the draw count. The Canvas probe counts filled rectangles. The WebGL2 probe
counts instances submitted per draw and records the renderer exposed by the browser.
The 50,000-file trial requires at least 55 draws per second and a p95 interval
no longer than 33.4 ms in each operation, using the medians across runs. It also
opens a range by double-click, reloads its link and navigates back. These are application draw
measurements. They do not measure the monitor's presentation cadence.
Use `FOGLINE_CHROME` with the path to a local hardware-accelerated Chrome
binary when comparing GPU performance. A reported software backend or
unverified acceleration should be recorded with its own results.
