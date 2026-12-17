#!/bin/bash
# Installs, or removes, the launchd job that syncs Candlelight once a day
# from 12:30 (scripts/candlelight-sync.sh, docs/design/tracker.md §7.2). Run
# from the checkout you work in:
#
#   scripts/launchd/install.sh             # make the worktree, load the job
#   scripts/launchd/install.sh uninstall   # unload the job; the worktree stays
#
# The sync runs in its own worktree, `$SYNC_DIR` (~/vinyl-order-sync unless
# set), detached at origin/main, so the job runs merged code only.
set -euo pipefail

LABEL=vinyl-order.candlelight-sync
SYNC_DIR="${SYNC_DIR:-$HOME/vinyl-order-sync}"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/vinyl-order/candlelight-sync.log"
DOMAIN="gui/$(id -u)"

here=$(cd "$(dirname "$0")" && pwd)

case "${1:-install}" in
  install)
    if ! security find-generic-password -s vinyl-order-neon >/dev/null 2>&1; then
      echo "No Neon URL in the Keychain yet. Add it first:" >&2
      echo "  security add-generic-password -s vinyl-order-neon -a sync -w '<direct URL>'" >&2
      exit 1
    fi

    if [ ! -d "$SYNC_DIR" ]; then
      git -C "$here" fetch --quiet origin main
      git -C "$here" worktree add --quiet --detach "$SYNC_DIR" origin/main
    fi
    if [ ! -f "$SYNC_DIR/scripts/candlelight-sync.sh" ]; then
      echo "origin/main has no scripts/candlelight-sync.sh yet: merge it first" >&2
      exit 1
    fi

    mkdir -p "$(dirname "$PLIST")" "$(dirname "$LOG")"
    sed -e "s|__LABEL__|$LABEL|" -e "s|__SYNC_DIR__|$SYNC_DIR|" -e "s|__LOG__|$LOG|g" \
      "$here/candlelight-sync.plist" >"$PLIST"
    # Loaded before: unload, so the new plist is the one read.
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    launchctl bootstrap "$DOMAIN" "$PLIST"

    echo "Loaded $LABEL: once a day from 12:30, from $SYNC_DIR"
    echo "Run it now: $SYNC_DIR/scripts/candlelight-sync.sh"
    echo "Its log:    $LOG"
    ;;
  uninstall)
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    rm -f "$PLIST"
    echo "Unloaded $LABEL. The worktree stays: git worktree remove $SYNC_DIR"
    ;;
  *)
    echo "usage: $0 [install|uninstall]" >&2
    exit 2
    ;;
esac
