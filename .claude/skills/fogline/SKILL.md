---
name: fogline
description: Use the local Fogline CLI to explore a Git repository’s evidence map, explain surviving line origins, or inspect recorded attribution for a file.
argument-hint: "[repository or file and question]"
---

Resolve the requested repository and its Git-relative file path. Use the installed `fogline` executable, or `target/release/fogline` when working in a built Fogline checkout. Pass paths as separate, quoted arguments. Read the requested repository at its pinned HEAD.

- For a repository overview, run `fogline scan --json "$repo"`. Read the revision, shallow-history flag, totals and caveats. Distinguish agent-attributed additions from surviving lines.
- To explain a file, run `fogline who --repo "$repo" -- "$file"`. Read the JSON ranges covering the requested physical lines. Each spans `first_line` through `last_line`, inclusive. For a human-readable report, pass `--format terminal` or `--format markdown` before the path separator. Report the path, line range, origin commit and evidence source. The optional `--agent-trace` argument accepts an explicitly supplied local trace file. Keep contributor names and addresses out of replies.
- When the user wants the map, run `fogline open --no-browser --json "$repo"`, keep its process running and give the user its local URL. The guide ranks files using evidence, change frequency and resolved incoming imports. The reader’s Copy link action preserves the file and selected line.
- If the user requests an export, choose a new directory outside the scanned repository and run `fogline export "$repo" --out "$destination"`. Add `--include-source` only when they explicitly request source text in that export.

Describe Fogline scores as estimates of recorded engagement. Give the pinned revision and distinguish an unsigned edit, a qualified review trailer and an explicit line record. A low score can coexist with knowledge acquired outside Git. An unavailable observation has no numerical score.
