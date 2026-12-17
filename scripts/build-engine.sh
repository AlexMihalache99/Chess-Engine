#!/usr/bin/env bash
#
# Builds a standalone copy of the engine that can run next to other builds.
#
#   scripts/build-engine.sh <git-ref | WORKTREE> <output-dir>
#
#   git-ref    any commit-ish (branch, tag, SHA, HEAD~1 ...); built from `git archive`
#   WORKTREE   the current working tree, including uncommitted changes
#
# The output directory contains package.json and dist/. Run the engine with:
#   node <output-dir>/dist/uci/main.js
# (the engine has no runtime dependencies, so no node_modules is needed there).

set -euo pipefail

if [ $# -ne 2 ]; then
  echo "usage: $0 <git-ref | WORKTREE> <output-dir>" >&2
  exit 1
fi

SPEC=$1
OUT=$2
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

case $OUT in
  /*) ;;
  *) OUT="$PWD/$OUT" ;;
esac

if [ ! -x "$ROOT/node_modules/typescript/bin/tsc" ] && [ ! -f "$ROOT/node_modules/typescript/bin/tsc" ]; then
  echo "typescript is not installed in $ROOT; run npm install first" >&2
  exit 1
fi

rm -rf "$OUT"
mkdir -p "$OUT"

if [ "$SPEC" = "WORKTREE" ]; then
  SRC=$ROOT
else
  cd "$ROOT"
  if ! git rev-parse --verify --quiet "$SPEC^{commit}" >/dev/null; then
    echo "unknown git ref: $SPEC" >&2
    exit 1
  fi
  SRC=$(mktemp -d)
  trap 'rm -rf "$SRC"' EXIT
  git archive "$SPEC" | tar -x -C "$SRC"
  ln -s "$ROOT/node_modules" "$SRC/node_modules"
fi

(cd "$SRC" && node node_modules/typescript/bin/tsc -p tsconfig.build.json --outDir "$OUT/dist")
cp "$SRC/package.json" "$OUT/package.json"

if [ ! -f "$OUT/dist/uci/main.js" ]; then
  echo "build of '$SPEC' has no dist/uci/main.js (the UCI front end exists from Phase 4 on)" >&2
  exit 1
fi

echo "built $SPEC -> $OUT" >&2