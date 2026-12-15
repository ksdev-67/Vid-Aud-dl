#!/usr/bin/env bash
# Pushes small build logs and pictures to the "ci-logs" branch, so a failed build can be read
# without signing in to GitHub. Usage: ci-publish-logs.sh <folder name> <file>...
set -uo pipefail
name="$1"; shift
src="$PWD"
repo="https://x-access-token:${GITHUB_TOKEN}@github.com/${GITHUB_REPOSITORY}.git"
work="$(mktemp -d)"; cd "$work"
git init -q -b ci-logs
git remote add origin "$repo"
for attempt in 1 2 3 4; do
  git fetch -q --depth 1 origin ci-logs 2>/dev/null && git reset -q --hard FETCH_HEAD
  rm -rf "$name"; mkdir -p "$name"
  for f in "$@"; do
    [ -f "$src/$f" ] || continue
    case "$f" in
      *.png) [ "$(stat -c %s "$src/$f")" -lt 1500000 ] && cp "$src/$f" "$name/" ;;
      *) tail -c 80000 "$src/$f" > "$name/$(basename "$f")" ;;
    esac
  done
  echo "run $GITHUB_RUN_ID, commit $GITHUB_SHA" > "$name/RUN.txt"
  git add -A
  git -c user.name="ci" -c user.email="ci@users.noreply.github.com" commit -q -m "logs: $name (run $GITHUB_RUN_ID)" || exit 0
  git push -q origin HEAD:ci-logs 2>/dev/null && exit 0
  sleep $((attempt * 3))
done
