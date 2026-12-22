#!/bin/sh
# A stand-in for the Docker command line, for tests that must run without
# Docker. It answers the few commands Fogline sends, and grades by reading the
# answer Fogline streams to it. `fogline_testkit::docker` installs it as
# `docker` in a folder of its own, beside these files:
#
#   pass   Text the edited file must contain for the test to pass, on one line
#          or several. The pinned tree holds it once, so a passing answer adds
#          a second copy.
#   slow   While this file exists, every run waits until it is killed.
#   say    While this file exists, every run reports no verdict, with this
#          file's contents as its reason: what a hostile test could forge.
#          Write it already escaped for a JSON string.
#   calls  Written here: one line for each container run and removal.
set -u
here=$(cd "$(dirname "$0")" && pwd)
# grep looks at one line at a time, so line breaks become another character.
one_line() { LC_ALL=C tr '\n' '\036' < "$1"; }
case_id=cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc
if [ "${1:-}" = "--host" ]; then
  shift 2
fi
case "${1:-}" in
context)
  echo "unix:///nonexistent/fake-docker.sock"
  ;;
image)
  echo "sha256:1111111111111111111111111111111111111111111111111111111111111111"
  ;;
rm)
  # docker rm -f NAME
  echo "rm $3" >> "$here/calls"
  if [ -f "$here/$3.pid" ]; then
    kill "$(cat "$here/$3.pid")" 2> /dev/null
  fi
  ;;
run)
  name=""
  previous=""
  for argument in "$@"; do
    if [ "$previous" = "--name" ]; then
      name=$argument
    fi
    previous=$argument
  done
  input="$here/$name.in"
  # The invocation, the pinned tree and the answer arrive as gzip members.
  gzip -dc > "$input"
  echo "run $name" >> "$here/calls"
  if [ -f "$here/slow" ]; then
    sleep 60 > /dev/null 2>&1 &
    echo $! > "$here/$name.pid"
    wait
    exit 1
  fi
  if [ -f "$here/say" ]; then
    printf '{"outcome":"unavailable","reason":"%s"}\n' "$(cat "$here/say")"
    exit 0
  fi
  if head -n 1 "$input" | grep -q '"edit":null'; then
    outcome=passed
  elif grep -aq FOGLINE_COVERAGE_PROBE "$input"; then
    printf '{"outcome":"failed","passed":0,"failed":1,"probe":true,"case":"%s"}\n' "$case_id"
    exit 0
  elif [ "$(one_line "$input" | LC_ALL=C grep -aoF -- "$(one_line "$here/pass")" | wc -l)" -ge 2 ]; then
    outcome=passed
  else
    outcome=failed
  fi
  if [ "$outcome" = passed ]; then
    printf '{"outcome":"passed","passed":1,"failed":0,"case":"%s"}\n' "$case_id"
  else
    printf '{"outcome":"failed","passed":0,"failed":1,"case":"%s"}\n' "$case_id"
  fi
  ;;
*)
  echo "fake docker: unexpected command: $*" >&2
  exit 2
  ;;
esac
