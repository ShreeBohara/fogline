// Closing an exercise must stop its test and leave no container behind,
// whenever the person closes it. The browser abandons the request; the map
// server must then remove the container and accept the next exercise at once,
// instead of refusing it until the abandoned test finishes. A verdict the
// test has already given still counts. If Docker is slow or hangs, the next
// exercise is refused, and the reason must point at Docker.
//
// No Docker is needed: the stand-in from crates/fogline-testkit plays Docker,
// and files beside it hold it at the moment a check needs. Unix only (it is
// `sh`).
//
// With --real-docker it uses the local grader instead. It times a container's
// removal in the middle of a test that sleeps, then closes exercises at many
// moments while Docker creates and starts their containers. It counts every
// grader container on this computer, so run it while nothing else is grading:
//
//   node packages/viewer/test/drill-cancel.mjs target/release/fogline --real-docker
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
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
// The stand-in's log, and the containers that exist in it.
const calls = async () =>
  (await readFile(join(docker, "calls"), "utf8").catch(() => "")).split("\n");
const existing = async () => (await readdir(docker)).filter((name) => name.endsWith(".container"));
// Holds the stand-in at one stage of every run: "creating" the container, in
// its "slow" test, or "removing" the container.
const hold = (stage) => writeFile(join(docker, stage), "");
const release = (stage) => unlink(join(docker, stage));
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
  // The predictions hide 39 and 480: a prediction never hides a whole number
  // from -9 to 9, and neither value appears on screen.
  await writeFile(
    join(repo, "test_stock.py"),
    real
      ? "import time\nfrom inventory import balance\ndef test_balance():\n    time.sleep(20)\n    assert balance(40) == 39\n"
      : "from inventory import balance\ndef test_balance():\n    assert balance(40) == 39\n",
  );
  await writeFile(
    join(repo, "orders.py"),
    "def total(items):\n    price = items * 12\n    return max(0, price)\n",
  );
  await writeFile(
    join(repo, "test_orders.py"),
    "from orders import total\ndef test_total():\n    assert total(40) == 480\n",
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
  const origin = new URL(url).origin;
  const post = (endpoint, body, signal) =>
    fetch(new URL(`drill/${endpoint}`, url), {
      method: "POST",
      signal,
      headers: { origin, "content-type": "application/json", "x-fogline-drill": "1" },
      body: JSON.stringify(body),
    });
  const start = (path, signal) => {
    const file = files.path.indexOf(path);
    assert(file >= 0, path);
    return post("start", { file, line: 2, kind: "predict" }, signal);
  };
  // Sends a request and returns what closes the exercise: the browser then
  // abandons that request.
  const closable = (send) => {
    const closing = new AbortController();
    const abandoned = send(closing.signal).catch((error) => error);
    return async () => {
      closing.abort();
      assert.equal((await abandoned).name, "AbortError");
    };
  };
  const prepared = async (path) => {
    const response = await start(path);
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  };
  // A new exercise waits until the closed one is dealt with, so its answer
  // shows what closing left behind.
  const usedToday = async (path) => {
    const response = await start(path);
    const body = await response.json();
    assert.equal(response.status, 422, JSON.stringify(body));
    assert.match(body.error, /already has a graded answer today/);
  };
  const proofs = async () => (await (await fetch(new URL("drill/proofs", url))).json()).proofs;

  if (real) {
    // The project test sleeps for 20 seconds. Close the exercise 3 seconds
    // into it and time the real container's removal.
    const before = new Set(containers());
    const close = closable((signal) => start("inventory.py", signal));
    const name = await until(
      "the grader container to start",
      async () => containers().find((n) => !before.has(n)),
      60000,
    );
    await wait(3000);
    const closedAt = Date.now();
    await close();
    await until("the container to be removed", async () => !containers().includes(name), 10000);
    const removedAfter = Date.now() - closedAt;
    // The next exercise is accepted: its own container starts.
    const closeNext = closable((signal) => start("inventory.py", signal));
    await until("the next exercise's container", async () =>
      containers().some((n) => !before.has(n) && n !== name),
    );
    await closeNext();
    await until("no grader container left", async () => containers().every((n) => before.has(n)));
    // An answer to an unknown exercise starts nothing and is refused only once
    // the closed exercise is dealt with.
    let closed = 0;
    for (let ms = 0; ms <= 300; ms += 20) {
      const closeEarly = closable((signal) => start("orders.py", signal));
      await wait(ms);
      await closeEarly();
      await post("answer", { id: "0".repeat(32), answer: "480" });
      closed++;
    }
    const left = containers().filter((n) => !before.has(n));
    assert.equal(left.length, 0, `left behind: ${left.join(", ")}`);
    console.log(
      `drill cancel (real Docker): container removed ${removedAfter} ms after closing, 3 s into a 20 s test; none left after closing ${closed} exercises 0 to 300 ms after starting them`,
    );
  } else {
    // Waits for a new line of one kind in the stand-in's log and returns the
    // container it names.
    const logged = async (kind, seen) => {
      const line = await until(`a new "${kind}" line`, async () =>
        (await calls()).find((call) => call.startsWith(`${kind} `) && !seen.includes(call)),
      );
      return line.slice(kind.length + 1);
    };
    const removing = (name) =>
      until(`"rm ${name}"`, async () => (await calls()).includes(`rm ${name}`), 10000);
    const hangingTest = async (name) =>
      Number(
        await until("the hanging test", () =>
          readFile(join(docker, `${name}.pid`), "utf8").catch(() => ""),
        ),
      );

    // The first exercise hangs in its test. The person closes it.
    await hold("slow");
    const close = closable((signal) => start("inventory.py", signal));
    const name = await logged("run", []);
    const pid = await hangingTest(name);
    const closedAt = Date.now();
    await close();

    // The server removes that container and its test stops.
    await removing(name);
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
    await release("slow");
    const nextAt = Date.now();
    const balance = await prepared("inventory.py");
    const readyAfter = Date.now() - nextAt;
    assert.equal(balance.prompt.symbol, "balance");

    // Docker is still creating the container when the person closes the
    // exercise, and it goes on to create it. That container is removed too.
    const createAndRemove = async (name) => {
      await release("creating");
      await until("Docker to finish creating the container", async () =>
        (await calls()).includes(`created ${name}`),
      );
      await until("the late container to be removed", async () => !(await existing()).length, 5000);
    };
    let seen = await calls();
    await hold("creating");
    await hold("slow");
    const closeEarly = closable((signal) => start("orders.py", signal));
    const late = await logged("create", seen);
    await closeEarly();
    await removing(late);
    await createAndRemove(late);

    // While Docker is busy with one exercise, the next is refused after 10
    // seconds. The reason tells one that still runs from one that was closed.
    const refusal = async () => {
      const response = await start("inventory.py");
      const body = await response.json();
      assert.equal(response.status, 409, JSON.stringify(body));
      return body.error;
    };
    seen = await calls();
    await hold("creating");
    const closeWaiting = closable((signal) => start("orders.py", signal));
    const waiting = await logged("create", seen);
    assert.match(await refusal(), /exercise is running/);
    await closeWaiting();
    await removing(waiting);
    assert.match(await refusal(), /you closed has not stopped yet.+Docker/);
    await createAndRemove(waiting);

    // Closing before the test gives a verdict uses nothing: the same answer
    // is graded below.
    seen = await calls();
    const closeUngraded = closable((signal) =>
      post("answer", { id: balance.id, answer: "39" }, signal),
    );
    await hangingTest(await logged("create", seen));
    await closeUngraded();
    await release("slow");

    // The test has given its verdict, and Docker is still removing the
    // container, when the person closes the exercise. The verdict counts.
    const closeAfterVerdict = async (id, answer) => {
      const seen = await calls();
      await hold("removing");
      const close = closable((signal) => post("answer", { id, answer }, signal));
      const ended = await logged("ended", seen);
      await close();
      await removing(ended);
      await release("removing");
    };
    assert.deepEqual(await proofs(), []);
    await closeAfterVerdict(balance.id, "39");
    await usedToday("inventory.py");
    assert.equal((await proofs()).length, 1, "a pass is recorded");
    const total = await prepared("orders.py");
    await closeAfterVerdict(total.id, "481");
    await usedToday("orders.py");
    assert.equal((await proofs()).length, 1, "a failure records nothing");
    assert.deepEqual(await existing(), []);
    console.log(
      `drill cancel (stand-in Docker): container removed ${removedAfter} ms after closing; next exercise ready in ${readyAfter} ms; none left when closed during creation; a verdict given before closing counts`,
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
