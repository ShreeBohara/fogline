// Closing an exercise while its test runs must stop that test. The browser
// abandons the request; the map server must then remove the container and
// accept the next exercise at once, instead of refusing it until the
// abandoned test finishes.
//
// No Docker is needed: the stand-in from crates/fogline-testkit plays Docker
// and can be told to make every test run hang. Unix only (it is `sh`).
//
// With --real-docker it uses the local grader instead, with a project test
// that sleeps, and times the real container's removal:
//
//   node packages/viewer/test/drill-cancel.mjs target/release/fogline --real-docker
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const [binArg, mode] = process.argv.slice(2);
if (!binArg)
  throw Error("Usage: node packages/viewer/test/drill-cancel.mjs BINARY [--real-docker]");
const real = mode === "--real-docker";
const bin = resolve(binArg);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const scratch = await mkdtemp(join(tmpdir(), "fogline-drill-cancel-"));
const repo = join(scratch, "repo");
const docker = join(scratch, "bin");
const state = join(scratch, "state");

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(what, check, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const found = await check();
    if (found) return found;
    if (Date.now() > end) throw Error(`Timed out waiting for ${what}`);
    await wait(50);
  }
}
const calls = async () =>
  (await readFile(join(docker, "calls"), "utf8").catch(() => "")).split("\n");
// Every grader container, running or not.
const containers = () =>
  execFileSync(
    "docker",
    ["ps", "--all", "--filter", "name=fogline-drill-", "--format", "{{.Names}}"],
    {
      encoding: "utf8",
    },
  )
    .split("\n")
    .filter(Boolean);

let server;
try {
  await mkdir(repo);
  await writeFile(
    join(repo, "inventory.py"),
    "def balance(stock):\n    remaining = stock - 1\n    return max(0, remaining)\n",
  );
  // The prediction hides 39: a prediction never hides a whole number from
  // -9 to 9, and 39 appears nowhere on screen.
  await writeFile(
    join(repo, "test_stock.py"),
    real
      ? "import time\nfrom inventory import balance\ndef test_balance():\n    time.sleep(20)\n    assert balance(40) == 39\n"
      : "from inventory import balance\ndef test_balance():\n    assert balance(40) == 39\n",
  );
  const git = (...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args],
      {
        cwd: repo,
        stdio: "ignore",
      },
    );
  git("init", "--quiet");
  git("add", "--all");
  git("commit", "--quiet", "-m", "Add inventory");

  const env = { ...process.env, FOGLINE_STATE_DIR: state };
  if (!real) {
    await mkdir(docker);
    await copyFile(join(root, "crates/fogline-testkit/src/fake-docker.sh"), join(docker, "docker"));
    await chmod(join(docker, "docker"), 0o755);
    await writeFile(join(docker, "pass"), "balance(40) == 39");
    await writeFile(join(docker, "slow"), "");
    env.PATH = `${docker}:${process.env.PATH}`;
    delete env.DOCKER_HOST;
    delete env.DOCKER_CONTEXT;
  }
  server = spawn(bin, ["open", repo, "--json", "--no-browser", "--history", "none"], {
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const [line] = await once(createInterface({ input: server.stdout }), "line");
  const { url } = JSON.parse(line);
  const files = await (await fetch(new URL("bundle/files.json", url))).json();
  const file = files.path.indexOf("inventory.py");
  assert(file >= 0);
  const origin = new URL(url).origin;
  const start = (signal) =>
    fetch(new URL("drill/start", url), {
      method: "POST",
      signal,
      headers: { origin, "content-type": "application/json", "x-fogline-drill": "1" },
      body: JSON.stringify({ file, line: 2, kind: "predict" }),
    });

  if (real) {
    // The project test sleeps for 20 seconds. Close the exercise 3 seconds
    // into it and time the real container's removal.
    const before = new Set(containers());
    const closing = new AbortController();
    const abandoned = start(closing.signal).catch((error) => error);
    const name = await until(
      "the grader container to start",
      async () => containers().find((n) => !before.has(n)),
      60000,
    );
    await wait(3000);
    const closedAt = Date.now();
    closing.abort();
    assert.equal((await abandoned).name, "AbortError");
    await until("the container to be removed", async () => !containers().includes(name), 10000);
    const removedAfter = Date.now() - closedAt;
    // The next exercise is accepted: its own container starts.
    const reopening = new AbortController();
    const next = start(reopening.signal).catch((error) => error);
    await until("the next exercise's container", async () =>
      containers().some((n) => !before.has(n) && n !== name),
    );
    reopening.abort();
    assert.equal((await next).name, "AbortError");
    await until("no grader container left", async () => containers().every((n) => before.has(n)));
    console.log(
      `drill cancel (real Docker): container removed ${removedAfter} ms after closing, 3 s into a 20 s test`,
    );
  } else {
    // The first exercise hangs in its test. The person closes it.
    const closing = new AbortController();
    const abandoned = start(closing.signal).catch((error) => error);
    const running = await until("the hanging test to start", async () =>
      (await calls()).find((call) => call.startsWith("run ")),
    );
    const name = running.slice(4);
    const pid = Number((await readFile(join(docker, `${name}.pid`), "utf8")).trim());
    const closedAt = Date.now();
    closing.abort();
    assert.equal((await abandoned).name, "AbortError");

    // The server removes that container and its test stops.
    await until(
      "the container to be removed",
      async () => (await calls()).includes(`rm ${name}`),
      10000,
    );
    const removedAfter = Date.now() - closedAt;
    await until("the hanging test to stop", async () => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    });

    // The next exercise is accepted, not refused with "A local exercise is running".
    await unlink(join(docker, "slow"));
    const nextAt = Date.now();
    const next = await start();
    const body = await next.json();
    assert.equal(next.status, 200, JSON.stringify(body));
    assert.equal(body.prompt.symbol, "balance");
    const started = Date.now() - nextAt;
    console.log(
      `drill cancel (stand-in Docker): container removed ${removedAfter} ms after closing; next exercise ready in ${started} ms`,
    );
  }
} finally {
  if (server && server.exitCode === null) {
    const stopped = once(server, "exit");
    server.kill();
    await stopped;
  }
  await rm(scratch, { recursive: true, force: true });
}
