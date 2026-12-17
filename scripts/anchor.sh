#!/usr/bin/env bash
#
# Estimates the engine's rating by playing a rated anchor engine (e.g. Stockfish with a strength limit).
#
#   scripts/anchor.sh <anchor-binary> <anchor-elo> [engine]
#
#   anchor-binary   path of the anchor engine (a UCI engine, e.g. stockfish)
#   anchor-elo      the rating the anchor is set to play at (Stockfish: UCI_Elo)
#   engine          git ref, WORKTREE (default) or a build directory
#
# Settings (environment variables, defaults in brackets):
#   TC [30+0.3]  ROUNDS [100]  (each round = 2 games)  CONCURRENCY  HASH [16]  OVERHEAD [20]
#   OPENINGS [openings/random8.epd]  SEED [1]  FASTCHESS [fastchess]  SPRT_DIR
#   ANCHOR_OPTIONS   space-separated fastchess options for the anchor
#                    [option.UCI_LimitStrength=true option.UCI_Elo=<anchor-elo> option.Threads=1]

set -euo pipefail

if [ $# -lt 2 ] || [ $# -gt 3 ]; then
  echo "usage: $0 <anchor-binary> <anchor-elo> [engine: git-ref | WORKTREE | build-dir]" >&2
  exit 1
fi

ANCHOR=$1
ANCHOR_ELO=$2
SPEC=${3:-WORKTREE}

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
WORK=${SPRT_DIR:-$HOME/.chess-engine-sprt}

# shellcheck source=lib/cpu.sh
source "$ROOT/scripts/lib/cpu.sh"

TC=${TC:-30+0.3}
ROUNDS=${ROUNDS:-100}
HASH=${HASH:-16}
OVERHEAD=${OVERHEAD-20}
OPENINGS=${OPENINGS:-openings/random8.epd}
SEED=${SEED:-1}
CONCURRENCY=${CONCURRENCY:-}
FASTCHESS=${FASTCHESS:-fastchess}
ANCHOR_OPTIONS=${ANCHOR_OPTIONS:-"option.UCI_LimitStrength=true option.UCI_Elo=$ANCHOR_ELO option.Threads=1"}

cd "$ROOT"

if ! command -v "$FASTCHESS" >/dev/null 2>&1; then
  echo "fastchess not found; set FASTCHESS=/path/to/fastchess" >&2
  exit 1
fi
if [ ! -x "$ANCHOR" ] && ! command -v "$ANCHOR" >/dev/null 2>&1; then
  echo "anchor engine not found or not executable: $ANCHOR" >&2
  exit 1
fi
NODE=$(command -v node)

case $OPENINGS in
  /*) ;;
  *) OPENINGS="$ROOT/$OPENINGS" ;;
esac
if [ ! -f "$OPENINGS" ]; then
  echo "opening file not found: $OPENINGS (create it with: npm run make-openings -- 1000)" >&2
  exit 1
fi

if [ -z "$CONCURRENCY" ]; then
  CONCURRENCY=$(default_concurrency)
fi

if [ -f "$SPEC/dist/uci/main.js" ]; then
  NEW_DIR=$(cd "$SPEC" && pwd)
else
  NEW_DIR="$WORK/builds/new"
  bash "$ROOT/scripts/build-engine.sh" "$SPEC" "$NEW_DIR" >&2
fi

RUN_DIR="$WORK/runs/anchor-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$RUN_DIR"

OUR_OPTIONS=("option.Hash=$HASH")
if [ -n "$OVERHEAD" ]; then
  OUR_OPTIONS+=("option.Move Overhead=$OVERHEAD")
fi

# ANCHOR_OPTIONS is split on spaces on purpose (the anchor options contain no spaces).
# shellcheck disable=SC2206
ANCHOR_OPTION_ARRAY=($ANCHOR_OPTIONS)

ARGS=(
  -engine "name=new" "cmd=$NODE" "args=$NEW_DIR/dist/uci/main.js" "${OUR_OPTIONS[@]}"
  -engine "name=anchor" "cmd=$ANCHOR" "${ANCHOR_OPTION_ARRAY[@]}"
  -each "tc=$TC" "proto=uci"
  -openings "file=$OPENINGS" "format=epd" "order=random"
  -srand "$SEED"
  -rounds "$ROUNDS" -games 2 -repeat
  -concurrency "$CONCURRENCY"
  -ratinginterval 10
  -pgnout "file=$RUN_DIR/games.pgn"
)

echo "run: $RUN_DIR"
echo "concurrency: $CONCURRENCY"
printf '+ '
printf '%q ' "$FASTCHESS" "${ARGS[@]}"
echo

"$FASTCHESS" "${ARGS[@]}" 2>&1 | tee "$RUN_DIR/output.log"

echo
TIMEOUTS=$(awk '/Timeouts:/ { sum += $2 } END { print sum + 0 }' "$RUN_DIR/output.log")
if [ "$TIMEOUTS" -gt 0 ]; then
  echo "WARNING: $TIMEOUTS game(s) ended with a timeout. Timeouts count as losses and skew the rating." >&2
  echo "         Lower CONCURRENCY (now $CONCURRENCY) and/or raise OVERHEAD (now ${OVERHEAD:-engine default})." >&2
fi

echo "rating estimate (anchor = $ANCHOR_ELO):"
npx tsx "$ROOT/scripts/elo.ts" --pgn "$RUN_DIR/games.pgn" --engine new --anchor "$ANCHOR_ELO"