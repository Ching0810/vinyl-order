#!/bin/bash
# Syncs Candlelight's catalog into the production database from this laptop,
# once a day from 12:30, by launchd (scripts/launchd/, docs/design/tracker.md
# §7.2).
# Its CDN refuses GitHub's runners, so the nightly workflow skips it; it
# answers a laptop, and this is that same command, `catalog:sync candlelight`,
# on a schedule.
#
# It runs in its own checkout, a worktree at origin/main that nothing else
# uses: `catalog:sync` builds the code it runs from, and in the checkout I
# work in that may be a branch half done. Each run moves the worktree to the
# latest origin/main first.
#
# The Neon URL is read from the login Keychain, never a file:
#
#   security add-generic-password -s vinyl-order-neon -a sync -w '<direct URL>'
#
# The output, counts and timings only, goes to the log the plist names. A
# failure also shows a notification, since no one watches the log.
#
# launchd starts it every 15 minutes with --scheduled, and it decides whether
# to run: from 12:30, until a run of the day succeeds or MAX_ATTEMPTS have
# failed. A laptop asleep at 12:30 so catches up when it wakes. Run by hand,
# without --scheduled, it always runs.
#
#   scripts/candlelight-sync.sh             # update, build, sync
#   scripts/candlelight-sync.sh --dry-run   # build only: no update, no sync
set -euo pipefail

KEYCHAIN_SERVICE=vinyl-order-neon
START_AFTER=1230
MAX_ATTEMPTS=3
# `<date> <attempts> started|done`, the day's runs so far. Outside the
# worktree, which every run checks out anew.
STATE_FILE="$HOME/Library/Application Support/vinyl-order/candlelight-sync.state"

# One reading of the clock, so a run that crosses midnight is still the day
# it started.
read -r TODAY NOW <<<"$(date '+%F %H%M')"

# Today's state; a line from another day counts as none.
attempts=0
day_status=none
if [ -f "$STATE_FILE" ]; then
  read -r state_date state_attempts state_status <"$STATE_FILE"
  if [ "$state_date" = "$TODAY" ]; then
    attempts=$state_attempts
    day_status=$state_status
  fi
fi

# The whole run is a function, called on the last line: bash reads a script
# as it goes, and the update below may rewrite this very file. A function is
# read whole before it runs.
main() {
  local dry_run=false
  [ "${1:-}" = --dry-run ] && dry_run=true

  local root
  root=$(cd "$(dirname "$0")/.." && pwd)
  cd "$root"

  # The worktree only: moving to origin/main in the main checkout would take
  # away whatever is checked out there.
  if [ "$(git rev-parse --git-dir)" = "$(git rev-parse --git-common-dir)" ]; then
    echo "Not in the sync worktree: $root (scripts/launchd/install.sh makes it)" >&2
    return 1
  fi

  echo "== $(date '+%F %T') Candlelight sync$($dry_run && echo ' (dry run)')"

  if ! $dry_run; then
    # Counted before anything can fail: a run killed or stopped short reads
    # as a failed attempt, since it never writes done.
    attempts=$((attempts + 1))
    mkdir -p "$(dirname "$STATE_FILE")"
    echo "$TODAY $attempts started" >"$STATE_FILE"

    # Over HTTPS: the repository is public, and a launchd job has no SSH
    # agent to fetch through origin's SSH remote with.
    local origin
    origin=$(git remote get-url origin)
    git fetch --quiet "https://github.com/${origin#*:}" main
    git checkout --quiet --detach FETCH_HEAD
    echo "at $(git rev-parse --short HEAD)"
  fi

  # launchd starts a job with almost no PATH: Node comes from nvm, the
  # version from .nvmrc.
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  # Checked first: macOS's bash 3.2, sourcing a file that isn't there, ends
  # the script with status 0, and the failure would read as done.
  if [ ! -s "$NVM_DIR/nvm.sh" ]; then
    echo "No nvm at $NVM_DIR" >&2
    return 1
  fi
  # shellcheck source=/dev/null
  . "$NVM_DIR/nvm.sh"
  nvm use --silent

  # As the nightly workflow builds: the API and what it depends on, then
  # @vinyl-order/shared's dist, which the API reads at runtime.
  pnpm install --frozen-lockfile --filter "api..." --reporter=silent
  pnpm --filter "api^..." build >/dev/null

  if $dry_run; then
    echo "built; dry run, so no sync"
    return 0
  fi

  local neon
  neon=$(security find-generic-password -s "$KEYCHAIN_SERVICE" -w)
  # Direct, not pooled, and verify-full spelled out, as the workflow connects.
  DATABASE_URL="${neon/sslmode=require/sslmode=verify-full}" \
    pnpm --filter api catalog:sync candlelight
  echo "$TODAY $attempts done" >"$STATE_FILE"
}

# On exit, not `if main`: inside a function called as a condition, bash
# ignores `set -e`, and a failed step would run on into the next.
finish() {
  local status=$1
  if [ "$status" -eq 0 ]; then
    echo "== $(date '+%F %T') done"
    return
  fi
  echo "== $(date '+%F %T') failed ($status)" >&2
  osascript -e 'display notification "See ~/Library/Logs/vinyl-order/candlelight-sync.log" with title "Candlelight sync failed"' || true
}

# Not yet time, done today, or out of tries: quietly, and before the trap, as
# launchd asks every 15 minutes all day.
if [ "${1:-}" = --scheduled ]; then
  if ((10#$NOW < START_AFTER)) || [ "$day_status" = done ] ||
    ((attempts >= MAX_ATTEMPTS)); then
    exit 0
  fi
fi

# A dark wake (Power Nap) wakes a lid-closed laptop for a few seconds, without
# the display, and launchd runs a job it missed there. A sync started in one
# crawls along a few seconds a wake, and its first query outlives Neon's
# connection (2026-12-05, -12, -16). Graphics is the capability a dark wake
# lacks. Read whole, not piped to `grep -q`: under pipefail, grep leaving
# early can fail pmset's write and the pipe with it. Checked before the trap:
# a skip is neither done nor failed.
system_state=$(pmset -g systemstate)
if [[ $system_state != *Graphics* ]]; then
  echo "== $(date '+%F %T') dark wake, skipped"
  exit 0
fi

trap 'finish $?' EXIT

# `exit` on the same line, which bash has read whole: after main, the next
# line would be read from a file the update may have rewritten.
main "$@"; exit
