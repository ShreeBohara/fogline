// Audit the public reader response and rendered rows. Only aggregate counts leave this process.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

const require = createRequire(new URL("../packages/viewer/package.json", import.meta.url));
const { chromium } = require("playwright");
const { values } = parseArgs({
  options: { urls: { type: "string" }, bin: { type: "string", default: "target/release/fogline" } },
});
const pins = [
  ...(await readFile(new URL("corpus.toml", import.meta.url), "utf8")).matchAll(
    /^(\w+) = "([0-9a-f]{40})"/gm,
  ),
];
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
);
Object.assign(env, { GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "" });

function check(condition, message) {
  if (!condition) throw Error(message);
}
function git(repo, ...args) {
  try {
    return execFileSync("git", ["-C", repo, ...args], {
      env,
      maxBuffer: 16 << 20,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    throw Error("Git could not read the pinned objects");
  }
}
async function withServer(repo, existing, visit) {
  let child, lines, exited;
  try {
    if (!existing) {
      child = spawn(resolve(values.bin), ["open", repo, "--no-browser", "--json"], {
        env,
        stdio: ["ignore", "pipe", "ignore"],
      });
      exited = once(child, "exit");
      lines = createInterface({ input: child.stdout });
      const [announcement] = await Promise.race([
        once(lines, "line"),
        exited.then(() => {
          throw Error("server exited before opening");
        }),
      ]);
      existing = JSON.parse(announcement).url;
    }
    const url = new URL(existing);
    check(
      url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname),
      "expected a local reader",
    );
    await visit(url);
  } finally {
    if (child) {
      lines?.close();
      child.kill();
      await exited;
    }
  }
}
async function fact(base, file) {
  const response = await fetch(new URL(`bundle/${file}.json`, base), { redirect: "error" });
  check(response.ok, "reader request failed");
  return response.json();
}
function sample(files) {
  const eligible = files.path.flatMap((name, i) =>
    files.flags[i] === 0 &&
    files.lines[i] >= 1 &&
    files.lines[i] <= 1500 &&
    files.bytes[i] <= 200000
      ? [{ i, hash: createHash("sha256").update(name).digest("hex") }]
      : [],
  );
  const hashOrder = (a, b) => (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : a.i - b.i);
  const busy = eligible
    .toSorted((a, b) => files.commits[b.i] - files.commits[a.i] || hashOrder(a, b))
    .slice(0, 10);
  return [
    ...busy,
    ...eligible
      .filter((row) => !busy.includes(row))
      .sort(hashOrder)
      .slice(0, 10),
  ].map((row) => row.i);
}
// In escaped-byte mode valid Unicode was retained, invalid bytes became \xNN and
// every original backslash was doubled. Decode the transport before comparing.
function bytes(document) {
  if (document.encoding !== "escaped-bytes") return Buffer.from(document.text);
  const chunks = [];
  for (const match of document.text.matchAll(/[^\\]+|\\\\|\\x[0-9a-fA-F]{2}|\\/gu)) {
    const s = match[0];
    check(s !== "\\", "invalid escaped-byte representation");
    chunks.push(
      s.startsWith("\\x")
        ? Buffer.from([Number.parseInt(s.slice(2), 16)])
        : Buffer.from(s === "\\\\" ? "\\" : s),
    );
  }
  return Buffer.concat(chunks);
}
function oracle(repo, pin, name, count) {
  // Incremental headers have final coordinates and exact commit ids, including
  // for renamed files. Ignore the metadata lines, which can contain identities.
  const raw = git(
    repo,
    "-c",
    "blame.ignoreRevsFile=",
    "blame",
    "--incremental",
    "--no-textconv",
    pin,
    "--",
    name,
  );
  const commits = Array(count).fill(null);
  for (const match of raw.toString("latin1").matchAll(/^([0-9a-f]{40,64}) \d+ (\d+) (\d+)$/gm)) {
    const start = Number(match[2]) - 1,
      stop = start + Number(match[3]);
    check(
      start >= 0 &&
        start < stop &&
        stop <= count &&
        commits.slice(start, stop).every((x) => x === null),
      "inconsistent Git blame range",
    );
    commits.fill(match[1], start, stop);
  }
  check(commits.every(Boolean), "incomplete Git blame coverage");
  const ids = [...new Set(commits)];
  // Lowercase %ae uses the recorded address; aliases are deliberately distinct.
  const fields = git(repo, "log", "--no-walk", "-z", "--format=%H%x00%ae", ...ids, "--")
    .toString("utf8")
    .split("\0");
  const email = new Map();
  for (let i = 0; i + 1 < fields.length; i += 2) email.set(fields[i], fields[i + 1]);
  const ordinal = new Map();
  const authors = commits.map((id) => {
    check(email.has(id), "missing origin identity metadata");
    const value = email.get(id);
    if (!value || value.includes("\uFFFD")) return null;
    if (!ordinal.has(value)) ordinal.set(value, ordinal.size + 1);
    return ordinal.get(value);
  });
  return { commits, authors, groups: ordinal.size };
}
async function renderedFile(page, base, name, authors, theme) {
  await page.emulateMedia({ colorScheme: theme });
  const url = new URL(base);
  url.hash = new URLSearchParams({ file: name, colour: "author" }).toString();
  await page.goto(url.href);
  const lines = page.getByRole("region", { name: "Source lines" });
  await lines.waitFor();
  // Scroll the production virtual list. Only return line labels and resolved
  // border colours; the source text stays in the reader.
  const frames = await lines.evaluate(async (el) => {
    const result = [];
    const stride = Math.max(24, el.clientHeight - 48);
    for (let top = 0; top < el.scrollHeight + stride; top += stride) {
      el.scrollTop = top;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const pane = el.getBoundingClientRect();
      result.push(
        [...el.querySelectorAll(".code-row")]
          .filter((row) => {
            const b = row.getBoundingClientRect();
            return b.top >= pane.top - 1 && b.bottom <= pane.bottom + 1;
          })
          .map((row) => [
            row.querySelector("button").getAttribute("aria-label"),
            getComputedStyle(row).borderLeftColor,
          ]),
      );
      if (el.scrollTop + el.clientHeight + 1 >= el.scrollHeight) break;
    }
    return result;
  });
  const seen = new Set(),
    palette = new Map();
  let framesWithColourCollision = 0;
  for (const rows of frames) {
    const visible = new Map();
    for (const [label, colour] of rows) {
      const match = /^Line (\d+), Author (\d+|unavailable)$/u.exec(label);
      check(
        match &&
          authors[Number(match[1]) - 1] === (match[2] === "unavailable" ? null : Number(match[2])),
        "rendered author label disagrees with Git",
      );
      seen.add(Number(match[1]));
      const author = match[2];
      check(
        !palette.has(author) || palette.get(author) === colour,
        "one author has several gutter colours in one theme",
      );
      palette.set(author, colour);
      visible.set(author, colour);
    }
    if (new Set(visible.values()).size < visible.size) framesWithColourCollision++;
  }
  check(seen.size === authors.length, "scrolling did not inspect every physical line");
  return {
    rows: seen.size,
    frames: frames.length,
    labels: palette.size,
    distinctColours: new Set(palette.values()).size,
    framesWithColourCollision,
  };
}
async function audit(page, base, repo, pin) {
  check(git(repo, "rev-parse", "HEAD").toString().trim() === pin, "wrong checkout revision");
  const [manifest, files] = await Promise.all([fact(base, "manifest"), fact(base, "files")]);
  check(manifest.repo.head.sha === pin && manifest.options.source, "expected a pinned live reader");
  const totals = {
    head: pin,
    files: 0,
    lines: 0,
    multiAuthorFiles: 0,
    maxAuthorsInFile: 0,
    sourceMismatches: 0,
    originMismatches: 0,
    authorMismatches: 0,
    unknownAuthorLines: 0,
  };
  let representative;
  for (const i of sample(files)) {
    const name = files.path[i],
      count = files.lines[i];
    const doc = await fact(base, `source/${i}`);
    check(doc.id === i && doc.head === pin, "reader returned wrong file or revision");
    const exact = git(repo, "cat-file", "blob", `${pin}:${name}`);
    if (!exact.equals(bytes(doc))) totals.sourceMismatches++;
    const expected = oracle(repo, pin, name, count);
    let next = 1;
    for (const r of doc.ranges) {
      check(
        r.first === next && r.first <= r.last && r.last <= count,
        "noncontiguous reader ranges",
      );
      for (let n = r.first - 1; n < r.last; n++) {
        if (r.commit !== expected.commits[n]) totals.originMismatches++;
        if (r.author !== expected.authors[n]) totals.authorMismatches++;
        if (r.author === null) totals.unknownAuthorLines++;
      }
      next = r.last + 1;
    }
    check(next === count + 1, "incomplete reader ranges");
    if (!representative || expected.groups > representative.groups)
      representative = { name, authors: expected.authors, groups: expected.groups };
    totals.files++;
    totals.lines += count;
    if (expected.groups > 1) totals.multiAuthorFiles++;
    totals.maxAuthorsInFile = Math.max(totals.maxAuthorsInFile, expected.groups);
  }
  return {
    ...totals,
    browser: {
      light: await renderedFile(page, base, representative.name, representative.authors, "light"),
      dark: await renderedFile(page, base, representative.name, representative.authors, "dark"),
    },
  };
}
const result = {};
let browser;
try {
  const urls = values.urls ? JSON.parse(await readFile(values.urls, "utf8")) : {};
  browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    reducedMotion: "reduce",
  });
  for (const [, name, pin] of pins) {
    const repo = resolve("bench/repos", name);
    await withServer(repo, urls[name], async (base) => {
      result[name] = await audit(page, base, repo, pin);
    });
  }
  console.log(JSON.stringify(result, null, 2));
  if (
    Object.values(result).some(
      (r) =>
        r.sourceMismatches + r.originMismatches + r.authorMismatches > 0 ||
        Object.values(r.browser).some((theme) => theme.framesWithColourCollision > 0),
    )
  )
    process.exitCode = 1;
} catch (error) {
  // Tool errors can include a private URL, identity or quoted source. Output
  // only a vetted diagnostic from this script, or a generic failure.
  const local = error.stack?.split("\n")[1]?.includes("at check (");
  console.error(
    local
      ? error.message
      : "Could not complete the author audit; check the local corpus, release and Chromium installation.",
  );
  process.exitCode = 1;
} finally {
  await browser?.close();
}
