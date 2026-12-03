// Python's standard directory server also matches the README's offline serving command.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";

export async function withServer(directory, visit) {
  const child = spawn(
    "python3",
    [
      "-u",
      "-c",
      `
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import sys
server = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=sys.argv[1]))
print(server.server_port, flush=True)
server.serve_forever()
`,
      directory,
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  const lines = createInterface({ input: child.stdout });
  const exit = once(child, "exit");
  try {
    const [port] = await Promise.race([
      once(lines, "line"),
      exit.then(() => {
        throw Error("Could not start the local gallery server");
      }),
    ]);
    await visit(`http://127.0.0.1:${Number(port)}/`);
  } finally {
    lines.close();
    child.kill();
    await exit;
  }
}
