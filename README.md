# JokerAssassin

A chess engine written from scratch in TypeScript: bitboard move generation, alpha-beta search, a tapered hand-crafted evaluation, a UCI interface that never blocks on search, a full test suite, strength-testing tools and everything needed to run it 24/7 as a Lichess bot.

- **Strength:** about 2600 on the Stockfish `UCI_Elo` scale (10+0.1, one thread, plus or minus 40). This is not a Lichess rating; see [Strength](#strength).
- **Speed:** roughly 1 to 2 million nodes per second on an Apple-silicon laptop, one thread.
- **No runtime dependencies:** running the engine needs only Node.js 20 or newer. The engine logic, move generator, search, evaluation and opening-book code are all in this repository.
- **Tested:** perft against published node counts, random-playout fuzzing of make/unmake and hashing, tactical suites, end-to-end UCI tests on the built engine, deterministic benchmark regression tests and CI on every push.

The engine name is set in `src/uci/engine-info.ts`.

## Quick start

Requirements: Node.js 20 or newer and npm.

```bash
git clone <your repository url> && cd ChessEngine
npm ci
npm run build     # compiles to dist/
npm test          # unit, perft, search and UCI protocol tests
npm start         # runs the engine; it reads UCI commands from stdin
```

A short session (type the lines after the prompt-less start):

```text
uci
isready
position startpos moves e2e4 e7e5
go movetime 2000
quit
```

The engine answers with `info depth ...` lines while it searches and ends with `bestmove ...`.

### Use it in a chess GUI

Add a new UCI engine in Arena, Cutechess or any other GUI with the command:

```bash
node /absolute/path/to/ChessEngine/dist/uci/main.js
```

Run `npm run build` first. No further arguments are needed.

### npm scripts

| Command                                 | What it does                                                           |
| --------------------------------------- | ---------------------------------------------------------------------- |
| `npm run build`                         | Compile `src/` to `dist/`                                              |
| `npm start`                             | Run the UCI engine (`dist/uci/main.js`)                                |
| `npm test`                              | Run all tests (the UCI tests build the engine first)                   |
| `npm run check`                         | Typecheck, lint and test                                               |
| `npm run typecheck`, `lint`, `format`   | Quality tools (`format:check` is used by CI)                           |
| `npm run perft -- 5 [--divide] ["fen"]` | Move generation node counts                                            |
| `npm run search -- 12 ["fen"]`          | Search a position, with `--no-lmr`, `--no-null`, `--no-rfp`            |
| `npm run analyze -- 14 "fen" [moves]`   | Score every root move separately                                       |
| `npm run bench -- 6 16`                 | Run the deterministic 32-position benchmark at depth 6 with 16 MB hash |
| `npm run bench -- 10 16`                | Run the benchmark at depth 10 with 16 MB hash                          |
| `npm run build-book -- book.txt ...`    | Build an opening book from PGN files                                   |
| `npm run make-openings -- 1000`         | Generate the EPD openings used for matches                             |
| `npm run sprt -- <base> <new>`          | SPRT match between two builds (needs fastchess)                        |
| `npm run anchor -- <engine> <elo>`      | Rating estimate against a rated anchor engine                          |
| `npm run elo -- --pgn FILE --engine X`  | Elo, error bar and LOS from a match PGN                                |
| `npm run lichess -- run`                | Native Lichess client (needs `LICHESS_BOT_TOKEN`)                      |

## UCI reference

### Options

| Option          | Type   | Default   | Range    | Meaning                                             |
| --------------- | ------ | --------- | -------- | --------------------------------------------------- |
| `Hash`          | spin   | 16        | 1 - 2048 | Transposition table size in MB (12 bytes per entry) |
| `Threads`       | spin   | 1         | 1 - 1    | Accepted for GUIs; only one search thread exists    |
| `Move Overhead` | spin   | 100       | 0 - 5000 | Milliseconds kept back on every move for latency    |
| `Clear Hash`    | button |           |          | Forget the transposition table and history          |
| `OwnBook`       | check  | false     |          | Play moves from the opening book before searching   |
| `BookFile`      | string | `<empty>` |          | Path of a book made with `npm run build-book`       |

### Commands

`uci`, `isready`, `ucinewgame`, `position startpos|fen <fen> [moves ...]`, `go`, `stop`, `setoption`, `quit`, and the debugging commands `d` (print the board), `eval`, `perft N`, `divide N` and `go perft N`.

`go` understands `wtime btime winc binc movestogo movetime depth nodes infinite`, and `mate N` (approximated as a depth limit of 2N plies). `ponder` and `searchmoves` are accepted and ignored.

### Behaviour worth knowing

- Searching runs in a worker thread, so `stop`, `isready` and `quit` are answered immediately, even in the middle of a search.
- `go infinite` (and a bare `go`) holds the `bestmove` until `stop`, as the protocol requires.
- The first search iteration is never interrupted, so there is always a legal best move. If a position has no legal move the answer is `bestmove (none)`.
- If the search thread ever crashes, the engine still answers with a legal move and starts a new worker.
- `info` lines use the order `depth seldepth score cp|mate nodes nps time hashfull pv`.

### Time management

For a clock-based `go`: `avail = timeLeft - MoveOverhead`; the soft limit is `avail / movesToGo + 0.75 * increment` (at most 40% of `avail`, `movesToGo` is `movestogo` or 30) and the hard limit is three times that, at most 80% of `avail`. No new iteration starts after the soft limit; the search aborts at the hard limit and plays the last completed iteration.

## How it works

```text
src/
  core/      types, bitboards, attack tables, Zobrist keys, FEN, board state
  movegen/   move encoding, legal move generator, make/unmake, perft
  eval/      params.ts (all weights, documented), eval.ts (tapered evaluation)
  search/    scores, transposition table, SEE, move ordering, the search
  uci/       protocol parsing, options, time management, worker thread, main
  book/      opening book: SAN and PGN reading, builder, loader (optional)
  bench/     fixed benchmark positions and benchmark runner
  lichess/   native Lichess client (API, game loop, challenge policy)
scripts/     perft, search, analysis, benchmark, book, openings, SPRT and anchor tools
tests/       unit, perft, search, UCI protocol, benchmark and tool tests
deploy/      lichess-bot config, native client config, Dockerfile, systemd, update script
docs/        strength testing, Lichess deployment, roadmap
```

### Board and moves

- **Bitboards** are two signed 32-bit halves (`lo` = squares 0-31, `hi` = 32-63) in typed arrays. BigInt is far too slow and JavaScript has no native 64-bit integer, so every bitboard operation is written for both halves. Nothing is allocated in the hot paths.
- **Sliding pieces** use ray tables plus a bit scan for the first blocker. `rookAttacks` and `bishopAttacks` are the main entry points, so alternative implementations such as magic-style lookups could replace them later.
- **Moves** are one int32: `from | to << 6 | promotion << 12 | flags << 15`, stored in preallocated `MoveList` buffers (one per search ply).
- **Legal move generation** works from the king's checkers and pins, so it needs no make-and-test. En passant is verified by simulating the occupancy.
- **Make/unmake** keeps the undo data in preallocated arrays and updates the Zobrist key incrementally. The en-passant file is hashed whenever the square is set.

### Search

Iterative deepening with aspiration windows, negamax with principal variation search, a quiescence search (captures, queen promotions, check evasions, SEE and delta pruning), a transposition table with depth-preferred replacement and ageing, move ordering (TT move, SEE-filtered MVV-LVA, killers, history), null-move pruning, late move reductions, reverse futility pruning, internal iterative reduction, check extensions, mate-distance pruning, and draw detection (repetition, fifty moves, insufficient material). Reverse futility, null move and late move reductions can be switched off for experiments (`Searcher.options`).

### Evaluation

Tapered middlegame/endgame evaluation: PeSTO material and piece-square tables, bishop pair, passed pawns, doubled and isolated pawns, rooks on open and semi-open files, mobility, king safety (pawn shield and attacker weights) and a tempo bonus. Every weight lives in `src/eval/params.ts`, so a tuner only needs to touch that file. The evaluation is exactly colour-symmetric (mirrored positions evaluate identically, which the tests check).

## Testing

```bash
npm test                       # everything
PERFT_DEEP=1 npm test -- perft # the deep perft depths, a few minutes
SLOW_TESTS=1 npm test -- search # one very deep tactical position
```

Node counts the move generator is checked against (from the Chess Programming Wiki):

| Position       | Depth |       Nodes |
| -------------- | ----: | ----------: |
| Start position |     5 |   4,865,609 |
| Start position |     6 | 119,060,324 |
| Kiwipete       |     4 |   4,085,603 |
| Kiwipete       |     5 | 193,690,690 |
| Position 3     |     6 |  11,030,083 |
| Position 4     |     5 |  15,833,292 |
| Position 5     |     5 |  89,941,194 |
| Position 6     |     5 | 164,075,551 |

Other suites: random playouts of thousands of games (board consistency, hash equality, make/unmake symmetry, no illegal positions), mate puzzles, tactical positions, SEE, evaluation symmetry, transposition table, time management, opening book, the Lichess client (against a fake local server) and end-to-end UCI tests that start the built engine as a child process.

GitHub Actions (`.github/workflows/ci.yml`) runs typecheck, lint, format check, build, the whole test suite and two perft checks on Node 20 and 22 for every push.

## Benchmarking

JokerAssassin includes a deterministic fixed-depth benchmark over 32 representative chess positions.

The benchmark is intended to measure search performance while detecting unintended changes in search behaviour.

Run it with:

```bash
npm run bench -- 6 16
npm run bench -- 10 16
```

Arguments:

```text
npm run bench -- <depth> <hash-mb>
```

The benchmark reports:

- Number of positions.
- Search depth.
- Hash-table size.
- Total nodes.
- Elapsed time.
- Nodes per second.
- SHA-256 search signature.

The benchmark uses a fixed position suite, a fixed search depth, a fixed hash size, single-threaded search, disabled opening book and no time-based stopping conditions.

### Baseline results

The current known-good baseline was measured on an Apple-silicon laptop.

| Metric        |        Depth 6 |       Depth 10 |
| ------------- | -------------: | -------------: |
| Positions     |             32 |             32 |
| Nodes         |        305,652 |      2,947,521 |
| Baseline time |     276–277 ms |       2,441 ms |
| Baseline NPS  | ~1.106 million | ~1.208 million |

The deterministic signatures are:

**Depth 6**

```text
4c5b5fbbc7ff6c4f8b2155b58833d92188921b0fa6cb8a44219f826631ccdcd4
```

**Depth 10**

```text
b4f2a473a99096a460119480e483545239c00ad9c931730f77ce9d07fe498f91
```

The signature includes each position's name, depth, score, best move and node count. It excludes elapsed time because execution time varies between runs.

For behaviour-preserving optimizations, the signature should remain unchanged.

A changed signature is not automatically a regression: intentional changes to search or evaluation can alter scores, moves or node counts. Such changes must be reviewed and tested separately.

For performance comparisons:

1. Use the same depth and hash size.
2. Run the benchmark multiple times.
3. Compare median elapsed times.
4. Confirm that the signature is unchanged when behaviour should be preserved.
5. Keep an optimization only when its performance improvement is repeatable.

The benchmark signature is covered by an automated regression test in the test suite.

## Strength

All strength claims come from matches, never from impressions.

- **Is a change better?** Play an SPRT between the old and new builds: `npm run sprt -- main HEAD`. Details, settings and how to read the result are in [docs/strength-testing.md](docs/strength-testing.md). Install [fastchess](https://github.com/Disservin/fastchess) first.
- **How strong is it?** `npm run anchor -- <stockfish> 2600` plays limited-strength Stockfish. Matches at 10+0.1 against anchors from 2500 to 2700 gave scores from 60% down to 34%, which puts the engine at about 2600 on that scale, plus or minus 40. Stockfish's scale is not the Lichess scale, so a Lichess rating can differ; treat the number as a baseline for comparing future versions against the same anchor.

## Opening book

The opening book is optional and lives apart from the engine core.

Example text-book generation:

```bash
npm run build-book -- book.txt --max-moves 4 --min-count 2 pgn/LiChess-openings.pgn
```

The deployed engine also supports the binary opening-book format.

Example UCI configuration:

```text
setoption name BookFile value /path/to/book.bin
setoption name OwnBook value true
```

`--max-moves N` keeps the N most frequent moves of each position. The book keys are the engine's Zobrist keys, so books must be rebuilt if `src/core/zobrist.ts` ever changes (a test pins the start-position key to catch that).

## Running on Lichess

Two ways, both documented step by step in [docs/lichess-deployment.md](docs/lichess-deployment.md): the official `lichess-bot` bridge (recommended) or the native TypeScript client in `src/lichess/`. Both run in Docker (`docker compose --profile bridge up -d --build`) or under systemd. The guide also covers the bot account, the token, the irreversible BOT upgrade, the go-live checklist and troubleshooting.

## Profiling and speed

Use Node.js CPU profiling to identify actual hot paths before attempting performance optimizations.

A benchmark can be profiled directly:

```bash
mkdir -p /tmp/joker-prof

node --prof \
  --logfile=/tmp/joker-prof/v8.log \
  --import tsx \
  scripts/bench.ts 10 16 \
  > /tmp/joker-prof/bench.txt 2>&1

PROFILE=$(find /tmp/joker-prof -maxdepth 1 \
  -name 'isolate-*-v8.log' -print | head -n 1)

node --prof-process "$PROFILE" \
  > /tmp/joker-prof/profile.txt

sed -n '1,180p' /tmp/joker-prof/profile.txt
```

The initial depth-10 profile identified evaluation and sliding-piece attack generation as the largest sampled CPU consumers:

- `evalSide`: 19.0%.
- `evalPiece`: 13.5%.
- `addPositiveRay`: 11.1%.
- `rookAttacks`: 7.2%.
- `bishopAttacks`: 6.5%.
- `isSquareAttacked`: 5.0%.

These figures are sampled CPU attribution, not independent exclusive execution-time measurements.

The first optimization experiments tested local occupancy caching in evaluation and conditional restructuring in ray generation. Both preserved the benchmark signatures but failed to demonstrate a repeatable performance improvement, so neither change was retained.

The current development priority is to investigate the measured evaluation and attack-generation hot paths using controlled experiments.

Benchmark performance should be compared using repeated runs and median execution time, not one-off NPS measurements.

## Known limitations

- One search thread; no pondering; no tablebases; no Chess960.
- The evaluation does not know that a far-advanced passed pawn can be unstoppable. It needs a 27-ply search to see the win in one test position (`SLOW_TESTS=1 npm test -- search`).
- `go mate N` is a depth limit, not a mate search.

## Roadmap

[docs/roadmap.md](docs/roadmap.md) is the prioritized list of what to do next to improve playing strength and performance: search optimization, pruning, evaluation, Texel and SPSA tuning, multithreading, tablebases and NNUE.

## License and credits

MIT, see [LICENSE](LICENSE).

- PeSTO piece-square tables and material values by Ronald Friederich.
- Perft positions and counts from the Chess Programming Wiki.
- Opening lines from the Lichess openings dataset (CC0).
- Lichess bot API and the [lichess-bot](https://github.com/lichess-bot-devs/lichess-bot) bridge (a separate project with its own license; the Docker image downloads it at build time, check its license before redistributing an image).
