// Local launcher only. The static gallery displays this command as plain text.
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { repositories } from "./repositories.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const { values, positionals } = parseArgs({
  options: { "no-browser": { type: "boolean" } },
  allowPositionals: true,
});
const examples = (await repositories()).filter((r) => r.practice);
const repo = examples.find((r) => r.slug === positionals[0]);
if (positionals.length !== 1 || !repo) {
  throw Error(
    `Usage: node bench/showcase/practice.mjs ${examples.map((r) => r.slug).join("|")} [--no-browser]`,
  );
}
const corpus = process.env.FOGLINE_DRILL_CORPUS;
const checkout = corpus
  ? resolve(corpus, repo.slug)
  : [
      join(root, "bench/repos", repo.slug),
      join(root, "target/showcase-repositories", repo.slug),
    ].find(existsSync);
if (!checkout || !existsSync(checkout)) {
  throw Error(
    `Missing pinned ${repo.name} checkout. See bench/README.md or set FOGLINE_DRILL_CORPUS to its parent.`,
  );
}
const built = join(
  root,
  "target/release",
  process.platform === "win32" ? "fogline.exe" : "fogline",
);
const binary = process.env.FOGLINE_BIN || (existsSync(built) ? built : "fogline");
const server = spawn(binary, ["open", checkout, "--json", "--no-browser"], {
  stdio: ["ignore", "pipe", "inherit"],
});
const stopped = new Promise((done) => {
  server.once("error", (error) => done({ error }));
  server.once("exit", (code) => done({ code }));
});
const stop = () => server.kill();
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
try {
  const lines = createInterface({ input: server.stdout });
  let address;
  for await (const line of lines) {
    address = new URL(JSON.parse(line).url);
    break;
  }
  if (!address) {
    const { error, code } = await stopped;
    throw Error(error?.message || `Fogline exited before opening the map (status ${code}).`);
  }
  if (
    address.protocol !== "http:" ||
    address.hostname !== "127.0.0.1" ||
    !/^\/[a-f0-9]{32}\/$/.test(address.pathname)
  )
    throw Error("Expected a private Fogline map URL.");
  async function bundle(name) {
    const response = await fetch(new URL(`bundle/${name}.json`, address), { redirect: "error" });
    if (!response.ok)
      throw Error(`Could not read the local ${name} bundle (HTTP ${response.status}).`);
    return response.json();
  }
  const manifest = await bundle("manifest");
  if (manifest.repo.head.sha !== repo.head || manifest.repo.shallow) {
    throw Error(
      `This example requires the full ${repo.name} repository at ${repo.head}. See bench/README.md.`,
    );
  }
  const [files, structure] = await Promise.all([bundle("files"), bundle("structure")]);
  const { path, symbol, kind } = repo.practice;
  const id = files.path.indexOf(path);
  const matches = structure.files
    .find((f) => f.id === id)
    ?.symbols.filter((s) => s.name === symbol);
  if (
    structure.head !== repo.head ||
    matches?.length !== 1 ||
    !Number.isSafeInteger(matches[0].start)
  ) {
    throw Error(`Could not locate the pinned declaration of ${symbol} in ${path}.`);
  }
  address.hash = new URLSearchParams({
    file: path,
    line: String(matches[0].start),
    kind,
  }).toString();
  console.log(address.href);
  console.error(
    `${repo.name} · ${symbol}. Choose “Practice this function” to start. Press Ctrl-C to stop the map.`,
  );
  if (!values["no-browser"]) {
    const [program, ...args] =
      process.platform === "darwin"
        ? ["open"]
        : process.platform === "win32"
          ? ["rundll32.exe", "url.dll,FileProtocolHandler"]
          : ["xdg-open"];
    execFile(program, [...args, address.href], (error) => {
      if (error) console.error("Open the printed source URL in your browser.");
    });
  }
  const { code, error } = await stopped;
  if (error || code) throw Error(error?.message || `Fogline exited with status ${code}.`);
} finally {
  stop();
  process.removeListener("SIGINT", stop);
  process.removeListener("SIGTERM", stop);
}
