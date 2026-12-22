#!/bin/sh
# A stand-in for the Docker command line, for tests that must run without
# Docker. It answers the few commands Fogline sends, and grades by reading the
# answer Fogline streams to it. `fogline_testkit::docker` installs it as
# `docker` in a folder of its own, beside these files:
#
#   pass      Text the edited file must contain for the test to pass, on one
#             line or several. The pinned tree holds it once, so a passing
#             answer adds a second copy.
#   creating  While this file exists, Docker is still creating the container
#             of every run. Docker creates a container it was asked for even if
#             the command that asked is killed meanwhile, and so does this.
#   slow      While this file exists, every run waits until it is killed.
#   say       While this file exists, every run reports no verdict, with this
#             file's contents as its reason: what a hostile test could forge.
#             Write it already escaped for a JSON string.
#   removing  While this file exists, Docker is still removing the container of
#             every test that ended: the report is out, but the command that
#             ran the test has not ended yet.
#   calls     Written here: a line when a container is asked for (`create`),
#             exists (`created`), runs its test (`run`), has ended its test
#             (`ended`) and was removed (`rm`), each with its name.
#   NAME.container  Kept here while the container NAME exists.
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
  # docker rm -f NAME, which succeeds even when there is no such container.
  rm -f "$here/$3.container"
  if [ -f "$here/$3.pid" ]; then
    kill "$(cat "$here/$3.pid")" 2> /dev/null || true
  fi
  # Logged last: a check that waits for this line can then let Docker create
  # the container, and knows that this removal came too early for it.
  echo "rm $3" >> "$here/calls"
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
  container="$here/$name.container"
  echo "create $name" >> "$here/calls"
  # In a process of its own, which outlives this one if it is killed.
  (
    while [ -f "$here/creating" ]; do sleep 0.05; done
    : > "$container"
    echo "created $name" >> "$here/calls"
  ) > /dev/null 2>&1 &
  wait "$!"
  input="$here/$name.in"
  # The invocation, the pinned tree and the answer arrive as gzip members.
  gzip -dc > "$input"
  # Removed before its test could start.
  [ -f "$container" ] || exit 125
  echo "run $name" >> "$here/calls"
  if [ -f "$here/slow" ]; then
    sleep 60 > /dev/null 2>&1 &
    echo $! > "$here/$name.pid"
    wait
    exit 137
  fi
  passed='"outcome":"passed","passed":1,"failed":0,"case":"'$case_id'"'
  failed='"outcome":"failed","passed":0,"failed":1,"case":"'$case_id'"'
  if [ -f "$here/say" ]; then
    report='"outcome":"unavailable","reason":"'$(cat "$here/say")'"'
  elif head -n 1 "$input" | grep -q '"edit":null'; then
    report=$passed
  elif grep -aq FOGLINE_COVERAGE_PROBE "$input"; then
    report=$failed',"probe":true'
  elif [ "$(one_line "$input" | LC_ALL=C grep -aoF -- "$(one_line "$here/pass")" | wc -l)" -ge 2 ]; then
    report=$passed
  else
    report=$failed
  fi
  printf '{%s}\n' "$report"
  echo "ended $name" >> "$here/calls"
  while [ -f "$here/removing" ]; do sleep 0.05; done
  rm -f "$container"
  ;;
*)
  echo "fake docker: unexpected command: $*" >&2
  exit 2
  ;;
esac
