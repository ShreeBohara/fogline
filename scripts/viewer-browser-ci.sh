#!/bin/sh
# Run from the checkout root after pnpm install and the viewer build.
set -eu

screenshots=target/bench/e2e/screenshots
mkdir -p "$screenshots"
# Firefox's system fonts can change line wraps and the map's drawing area.
# Pin the Linux fonts and browser binaries together with the Playwright version.
image=mcr.microsoft.com/playwright:v1.65.1-noble@sha256:1507cbfc550a63a6b7396791ca4f00df17beb56342d2447b3f106c306f525579
in_browsers() {
  docker run --rm --platform linux/amd64 --network none --read-only \
    --shm-size 384m --tmpfs /tmp --tmpfs /root --tmpfs /run \
    --volume "$PWD:/repo:ro" --volume "$PWD/$screenshots:/screenshots" \
    --workdir /repo "$image" node "$@"
}
in_browsers packages/viewer/test/browser.mjs tests/contract/f2 /screenshots
in_browsers packages/viewer/test/land/browser.mjs /screenshots
