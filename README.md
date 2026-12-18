# JokerAssassin

A chess engine written from scratch in TypeScript: bitboard move generation, alpha-beta search,
a tapered hand-crafted evaluation, a UCI interface that never blocks on search, a full test
suite, strength-testing tools and everything needed to run it 24/7 as a Lichess bot.

- **Strength:** about 2600 on the Stockfish `UCI_Elo` scale (10+0.1, one thread, plus or minus
  40). This is not a Lichess rating, see [Strength](#strength).
- **Speed:** roughly 1 to 2 million nodes per second on an Apple-silicon laptop, one thread.
- **No runtime dependencies:** running the engine needs only Node.js 20 or newer. The engine
  logic, the move generator, the search, the evaluation and the opening book code are all in this
  repository.
- **Tested:** perft against the published node counts, random-playout fuzzing of make/unmake and
  hashing, tactical suites, end-to-end UCI tests on the built engine, and CI on every push.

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

```
uci
isready
position startpos moves e2e4 e7e5
go movetime 2000
quit
```

The engine answers with `info depth ...` lines while it searches and ends with `bestmove ...`.

### Use it in a chess GUI

Add a new UCI engine in Arena, Cutechess or any other GUI with the command

```
node /absolute/path/to/ChessEngine/dist/uci/main.js
```

Run `npm run build` first. No further arguments are needed.

### npm scripts

| Command                                 | What it does                                                |
| --------------------------------------- | ----------------------------------------------------------- |
| `npm run build`                         | Compile `src/` to `dist/`                                   |
| `npm start`                             | Run the UCI engine (`dist/uci/main.js`)                     |
| `npm test`                              | Run all tests (the UCI tests build the engine first)        |
| `npm run check`                         | Typecheck, lint and test                                    |
| `npm run typecheck`, `lint`, `format`   | Quality tools (`format:check` is used by CI)                |
| `npm run perft -- 5 [--divide] ["fen"]` | Move generation node counts                                 |
| `npm run search -- 12 ["fen"]`          | Search a position, with `--no-lmr`, `--no-null`, `--no-rfp` |
| `npm run analyze -- 14 "fen" [moves]`   | Score every root move separately                            |
| `npm run build-book -- book.txt ...`    | Build an opening book from PGN files                        |
| `npm run make-openings -- 1000`         | Generate the EPD openings used for matches                  |
| `npm run sprt -- <base> <new>`          | SPRT match between two builds (needs fastchess)             |
| `npm run anchor -- <engine> <elo>`      | Rating estimate against a rated anchor engine               |
| `npm run elo -- --pgn FILE --engine X`  | Elo, error bar and LOS from a match PGN                     |
| `npm run lichess -- run`                | Native Lichess client (needs `LICHESS_BOT_TOKEN`)           |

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

`uci`, `isready`, `ucinewgame`, `position startpos|fen <fen> [moves ...]`, `go`, `stop`,
`setoption`, `quit`, and the debugging commands `d` (print the board), `eval`, `perft N`,
`divide N` and `go perft N`.

`go` understands `wtime btime winc binc movestogo movetime depth nodes infinite`, and `mate N`
(approximated as a depth limit of 2N plies). `ponder` and `searchmoves` are accepted and
ignored.

### Behaviour worth knowing

- Searching runs in a worker thread, so `stop`, `isready` and `quit` are answered immediately,
  even in the middle of a search.
- `go infinite` (and a bare `go`) holds the `bestmove` until `stop`, as the protocol requires.
- The first search iteration is never interrupted, so there is always a legal best move. If a
  position has no legal move the answer is `bestmove (none)`.
- If the search thread ever crashes, the engine still answers with a legal move and starts a new
  worker.
- `info` lines use the order
  `depth seldepth score cp|mate nodes nps time hashfull pv`.

### Time management

For a clock-based `go`: `avail = timeLeft - MoveOverhead`; the soft limit is
`avail / movesToGo + 0.75 * increment` (at most 40% of `avail`, `movesToGo` is `movestogo` or 30) and the hard limit is three times that, at most 80% of `avail`. No new iteration starts after
the soft limit; the search aborts at the hard limit and plays the last completed iteration.

## How it works

```
src/
  core/      types, bitboards, attack tables, Zobrist keys, FEN, board state
  movegen/   move encoding, legal move generator, make/unmake, perft
  eval/      params.ts (all weights, documented), eval.ts (tapered evaluation)
  search/    scores, transposition table, SEE, move ordering, the search
  uci/       protocol parsing, options, time management, worker thread, main
  book/      opening book: SAN and PGN reading, builder, loader (optional)
  lichess/   native Lichess client (API, game loop, challenge policy)
scripts/     perft, search, analysis, book, openings, SPRT and anchor tools
tests/       unit, perft, search, UCI protocol and tool tests
deploy/      lichess-bot config, native client config, Dockerfile, systemd, update script
docs/        strength testing, Lichess deployment, roadmap
```

### Board and moves

- **Bitboards** are two signed 32-bit halves (`lo` = squares 0-31, `hi` = 32-63) in typed
  arrays. BigInt is far too slow and JavaScript has no native 64-bit integer, so every bitboard
  operation is written for both halves. Nothing is allocated in the hot paths.
- **Sliding pieces** use ray tables plus a bit scan for the first blocker. `rookAttacks` and
  `bishopAttacks` are the only entry points, so magic bitboards could replace them later.
- **Moves** are one int32: `from | to << 6 | promotion << 12 | flags << 15`, stored in
  preallocated `MoveList` buffers (one per search ply).
- **Legal move generation** works from the king's checkers and pins, so it needs no
  make-and-test. En passant is verified by simulating the occupancy.
- **Make/unmake** keeps the undo data in preallocated arrays and updates the Zobrist key
  incrementally. The en-passant file is hashed whenever the square is set.

### Search

Iterative deepening with aspiration windows, negamax with principal variation search, a
quiescence search (captures, queen promotions, check evasions, SEE and delta pruning), a
transposition table with depth-preferred replacement and ageing, move ordering (TT move,
SEE-filtered MVV-LVA, killers, history), null-move pruning, late move reductions, reverse
futility pruning, internal iterative reduction, check extensions, mate-distance pruning, and
draw detection (repetition, fifty moves, insufficient material). Reverse futility, null move and
late move reductions can be switched off for experiments (`Searcher.options`).

### Evaluation

Tapered middlegame/endgame evaluation: PeSTO material and piece-square tables, bishop pair,
passed pawns, doubled and isolated pawns, rooks on open and semi-open files, mobility,
king safety (pawn shield and attacker weights) and a tempo bonus. Every weight lives in
`src/eval/params.ts`, so a tuner only needs to touch that file. The evaluation is exactly
colour-symmetric (mirrored positions evaluate identically, which the tests check).

## Testing

```bash
npm test                       # everything, a minute or two
PERFT_DEEP=1 npm test -- perft # the deep perft depths, a few minutes
SLOW_TESTS=1 npm test -- search # one very deep tactical position
```

Node counts the move generator is checked against (from the Chess Programming Wiki):

| Position       | Depth | Nodes       |
| -------------- | ----- | ----------- |
| Start position | 5     | 4,865,609   |
| Start position | 6     | 119,060,324 |
| Kiwipete       | 4     | 4,085,603   |
| Kiwipete       | 5     | 193,690,690 |
| Position 3     | 6     | 11,030,083  |
| Position 4     | 5     | 15,833,292  |
| Position 5     | 5     | 89,941,194  |
| Position 6     | 5     | 164,075,551 |

Other suites: random playouts of thousands of games (board consistency, hash equality, make/unmake
symmetry, no illegal positions), mate puzzles, tactical positions, SEE, evaluation symmetry,
transposition table, time management, opening book, the Lichess client (against a fake local
server) and end-to-end UCI tests that start the built engine as a child process.

GitHub Actions (`.github/workflows/ci.yml`) runs typecheck, lint, format check, build, the whole
test suite and two perft checks on Node 20 and 22 for every push.

## Strength

All strength claims come from matches, never from impressions.

- **Is a change better?** Play an SPRT between the old and the new build:
  `npm run sprt -- main HEAD`. Details, settings and how to read the result are in
  [docs/strength-testing.md](docs/strength-testing.md). Install [fastchess](https://github.com/Disservin/fastchess) first.
- **How strong is it?** `npm run anchor -- <stockfish> 2600` plays limited-strength Stockfish.
  Matches at 10+0.1 against anchors from 2500 to 2700 gave scores from 60% down to 34%, which
  puts the engine at about 2600 on that scale, plus or minus 40. Stockfish's scale is not the
  Lichess scale, so a Lichess rating can differ; treat the number as a baseline for comparing
  future versions against the same anchor.

## Opening book

A small text book is optional and lives apart from the engine core:

```bash
npm run build-book -- book.txt --max-moves 4 --min-count 2 pgn/LiChess-openings.pgn
```

```
setoption name BookFile value /path/to/book.txt
setoption name OwnBook value true
```

`--max-moves N` keeps the N most frequent moves of each position. The book keys are the engine's
Zobrist keys, so books must be rebuilt if `src/core/zobrist.ts` ever changes (a test pins the
start-position key to catch that).

## Running on Lichess

Two ways, both documented step by step in
[docs/lichess-deployment.md](docs/lichess-deployment.md): the official `lichess-bot` bridge
(recommended) or the native TypeScript client in `src/lichess/`. Both run in Docker
(`docker compose --profile bridge up -d --build`) or under systemd. The guide also covers the bot
account, the token, the irreversible BOT upgrade, the go-live checklist and troubleshooting.

## Profiling and speed

```bash
npm run search -- 14                                   # nodes per second at depth 14
node --cpu-prof --import tsx scripts/search.ts 14      # writes a .cpuprofile for Chrome DevTools
```

Doubling the speed is worth roughly 50 to 70 Elo at this level, which is why the
[roadmap](docs/roadmap.md) starts with a benchmark command and speed work.

## Known limitations

- One search thread; no pondering; no tablebases; no Chess960.
- The evaluation does not know that a far-advanced passed pawn can be unstoppable. It needs a
  27-ply search to see the win in one test position (`SLOW_TESTS=1 npm test -- search`).
- `go mate N` is a depth limit, not a mate search.

## Roadmap

[docs/roadmap.md](docs/roadmap.md) is the prioritized list of what to do next to gain Elo
(speed, pruning, evaluation, Texel and SPSA tuning, multithreading, tablebases, NNUE), with the
expected gain, the effort and the SPRT bounds for each step.

## License and credits

MIT, see [LICENSE](LICENSE).

- PeSTO piece-square tables and material values by Ronald Friederich.
- Perft positions and counts from the Chess Programming Wiki.
- Opening lines from the Lichess openings dataset (CC0).
- Lichess bot API and the [lichess-bot](https://github.com/lichess-bot-devs/lichess-bot) bridge
  (a separate project with its own license; the Docker image downloads it at build time,
  check its license before redistributing an image).
