#!/usr/bin/env bash
#
# SPRT match between two builds of the engine, played with fastchess.
#
#   scripts/sprt.sh <base> <new>        (or: npm run sprt -- <base> <new>)
#
# <base> and <new> are each one of:
#   a git ref        main, HEAD~1, a1b2c3d ...
#   WORKTREE         the current working tree (uncommitted changes included)
#   a build folder   a directory containing dist/uci/main.js
#
# Settings (environment variables, defaults in brackets):
#   TC [8+0.08]        time control, seconds: base+increment
#   ELO0 [0] ELO1 [5]  SPRT hypotheses (H0: gain <= ELO0, H1: gain >= ELO1)
#   ALPHA [0.05] BETA [0.05]
#   OPENINGS [openings/random8.epd]   EPD file (create it with: npm run make-openings -- 1000)
#   ROUNDS [100000]    upper limit; each round = 2 games with colours swapped
#   CONCURRENCY        parallel games (default: fast cores - 2, see scripts/lib/cpu.sh)
#   HASH [16]          engine Hash in MB
#   OVERHEAD [20]      engine Move Overhead in ms (empty = engine default)
#   SEED [1]           opening order seed
#   SPRT_MODEL         optional fastchess SPRT model (e.g. logistic); empty = fastchess default
#   NO_SPRT [0]        1 = play ROUNDS rounds without SPRT (smoke tests)
#   FASTCHESS [fastchess]   path of the fastchess binary
#   SPRT_DIR [~/.chess-engine-sprt]   where builds, PGNs and logs are stored

set -euo pipefail

usage() {
  cat <<'EOF'
usage: scripts/sprt.sh <base> <new>

  <base>, <new>: a git ref, WORKTREE, or a build directory (containing dist/uci/main.js)

Examples:
  scripts/sprt.sh main WORKTREE
  ELO0=0 ELO1=10 TC=5+0.05 scripts/sprt.sh HEAD~1 HEAD
  NO_SPRT=1 ROUNDS=4 scripts/sprt.sh WORKTREE WORKTREE      # smoke test

See docs/strength-testing.md for the full description.
EOF
}

if [ $# -ne 2 ] || [ "$1" = "--help" ] || [ "$1" = "-h" ]; then
  usage
  exit 1
fi

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
WORK=${SPRT_DIR:-$HOME/.chess-engine-sprt}

# shellcheck source=lib/cpu.sh
source "$ROOT/scripts/lib/cpu.sh"

TC=${TC:-8+0.08}
HASH=${HASH:-16}
OVERHEAD=${OVERHEAD-20}
ELO0=${ELO0:-0}
ELO1=${ELO1:-5}
ALPHA=${ALPHA:-0.05}
BETA=${BETA:-0.05}
OPENINGS=${OPENINGS:-openings/random8.epd}
ROUNDS=${ROUNDS:-100000}
SEED=${SEED:-1}
CONCURRENCY=${CONCURRENCY:-}
SPRT_MODEL=${SPRT_MODEL:-}
NO_SPRT=${NO_SPRT:-0}
FASTCHESS=${FASTCHESS:-fastchess}

cd "$ROOT"

if ! command -v "$FASTCHESS" >/dev/null 2>&1; then
  echo "fastchess not found. Install it (see docs/strength-testing.md) or set FASTCHESS=/path/to/fastchess" >&2
  exit 1
fi
NODE=$(command -v node)

case $OPENINGS in
  /*) ;;
  *) OPENINGS="$ROOT/$OPENINGS" ;;
esac
if [ ! -f "$OPENINGS" ]; then
  echo "opening file not found: $OPENINGS" >&2
  echo "create one with: npm run make-openings -- 1000" >&2
  exit 1
fi

if [ -z "$CONCURRENCY" ]; then
  CONCURRENCY=$(default_concurrency)
fi

resolve_build() {
  local spec=$1 label=$2
  if [ -f "$spec/dist/uci/main.js" ]; then
    (cd "$spec" && pwd)
    return 0
  fi
  local out="$WORK/builds/$label"
  bash "$ROOT/scripts/build-engine.sh" "$spec" "$out" >&2
  echo "$out"
}

BASE_DIR=$(resolve_build "$1" base)
NEW_DIR=$(resolve_build "$2" new)

RUN_DIR="$WORK/runs/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$RUN_DIR"

ENGINE_OPTIONS=("option.Hash=$HASH")
if [ -n "$OVERHEAD" ]; then
  ENGINE_OPTIONS+=("option.Move Overhead=$OVERHEAD")
fi

ARGS=(
  -engine "name=new" "cmd=$NODE" "args=$NEW_DIR/dist/uci/main.js"
  -engine "name=base" "cmd=$NODE" "args=$BASE_DIR/dist/uci/main.js"
  -each "tc=$TC" "proto=uci" "${ENGINE_OPTIONS[@]}"
  -openings "file=$OPENINGS" "format=epd" "order=random"
  -srand "$SEED"
  -rounds "$ROUNDS" -games 2 -repeat
  -concurrency "$CONCURRENCY"
  -draw movenumber=40 movecount=8 score=10
  -resign movecount=4 score=700
  -ratinginterval 10
  -pgnout "file=$RUN_DIR/games.pgn"
)

if [ "$NO_SPRT" != "1" ]; then
  ARGS+=(-sprt "elo0=$ELO0" "elo1=$ELO1" "alpha=$ALPHA" "beta=$BETA")
  if [ -n "$SPRT_MODEL" ]; then
    ARGS+=("model=$SPRT_MODEL")
  fi
fi

echo "base:  $BASE_DIR"
echo "new:   $NEW_DIR"
echo "run:   $RUN_DIR"
echo "concurrency: $CONCURRENCY"
printf '+ '
printf '%q ' "$FASTCHESS" "${ARGS[@]}"
echo

"$FASTCHESS" "${ARGS[@]}" 2>&1 | tee "$RUN_DIR/output.log"

echo
echo "games and log saved in: $RUN_DIR"

TIMEOUTS=$(awk '/Timeouts:/ { sum += $2 } END { print sum + 0 }' "$RUN_DIR/output.log")
if [ "$TIMEOUTS" -gt 0 ]; then
  echo "WARNING: $TIMEOUTS game(s) ended with a timeout. Timeouts count as losses and skew the result." >&2
  echo "         Lower CONCURRENCY (now $CONCURRENCY) and/or raise OVERHEAD (now ${OVERHEAD:-engine default})." >&2
fi

echo "exact score of 'new' from the PGN:"
(cd "$ROOT" && npx tsx scripts/elo.ts --pgn "$RUN_DIR/games.pgn" --engine new) || true