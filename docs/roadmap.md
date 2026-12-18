# Roadmap: how to gain Elo

Ordered by gain per unit of effort. The gains are typical ranges reported by engine developers
for engines of this strength, not promises; **every step must pass an SPRT** before it is kept
(see [strength-testing.md](strength-testing.md)). Rule: one change per test, commit it only if
the SPRT accepts it.

| #   | Step                                      | Typical gain | Effort        | Test bounds |
| --- | ----------------------------------------- | ------------ | ------------- | ----------- |
| 0   | `bench` command and profiling             | none itself  | hours         | n/a         |
| 1   | Speed work                                | +30 to +80   | days          | `[-3, 3]`   |
| 2   | Pruning, reductions and history           | +80 to +200  | days          | `[0, 5]`    |
| 3   | Evaluation features and endgame knowledge | +40 to +120  | days          | `[0, 5]`    |
| 4   | Texel tuning of the evaluation            | +30 to +100  | days          | `[0, 5]`    |
| 5   | SPSA tuning of search constants           | +20 to +50   | days          | `[0, 3]`    |
| 6   | Lazy SMP multithreading                   | +50 per 2x   | a week        | vs 1 thread |
| 7   | Tablebases                                | +10 to +30   | hours / weeks | `[0, 3]`    |
| 8   | Time management, pondering, book          | +10 to +40   | days          | `[0, 3]`    |
| 9   | NNUE evaluation                           | +150 to +350 | weeks         | `[0, 5]`    |

If NNUE is the goal, skip step 3's detailed features and step 4 (they would be replaced) and do
0, 1, 2, 5, 6 and then 9.

## 0. `bench` and profiling

Add a UCI command `bench` that searches a fixed list of about 30 positions to a fixed depth and
prints the total node count and nodes per second. The node count is a signature of the search:
any change that should not alter play (speed work, refactors) must leave it unchanged, and any
change that alters play must change it. Put the signature check in CI. Use it as the target for
`node --cpu-prof` to find the hot spots instead of guessing.

## 1. Speed

Known candidates, measure each with `bench`:

- Keep the evaluation incremental: update the PST sums and the game phase in `makeMove` and
  `unmakeMove` instead of summing 32 pieces at every evaluation. Add a pawn hash table for the
  pawn-structure terms.
- Compute the checkers once per node (the move generator already does) and reuse them for
  `inCheck`, the check extension and "gives check" instead of calling `inCheck()` again.
- Evaluate only when needed (not in check, not when a TT cutoff makes it unnecessary).
- Put the transposition table entries into buckets of 4 that share a cache line, and prefetch
  by ordering the index computation early.
- Replace the ray-based slider attacks with magic-style lookups. JavaScript has no 64-bit
  multiply, so test a "fancy" lookup built from 32-bit operations against the current code; keep
  it only if `bench` shows a gain.
- Watch for V8 deoptimizations: keep values as small integers (`| 0`), avoid mixing doubles and
  ints in hot arrays, avoid closures and array methods in the search.

Doubling the speed is worth roughly 50 to 70 Elo. Test with `[-3, 3]` bounds at first: the point
is to prove that a faster version is not weaker, then to measure the gain with time-based games.

## 2. Pruning, reductions and history

Add one at a time, in roughly this order of expected value:

1. Use the transposition table in the quiescence search.
2. Continuation history (1 and 2 plies back), counter-move and capture history for move
   ordering; use history in the late move reduction.
3. Futility pruning, late move pruning, SEE pruning of quiet moves and of bad captures at low
   depth, history pruning.
4. An "improving" flag (static evaluation better than two plies ago) that makes pruning more
   aggressive when the position is not improving, and reductions smaller when it is.
5. Singular extensions and multi-cut (needs the TT depth and bound, which are already stored).
6. ProbCut at high depth; verification search after null move at high depth.

Expected: the first four are worth most of the gain. Test each with `[0, 5]` at 8+0.08, then
re-check the sum at a longer time control (`TC=40+0.4`) once in a while.

## 3. Evaluation features

The evaluation is blind to several things a stronger engine knows. The test position that needs
a 27-ply search (`SLOW_TESTS=1 npm test -- search`) is a symptom of the first two.

- **Passed pawns:** king distance to the pawn and to its queening square, whether the path is
  free or blocked, a rook behind the pawn, a protected or connected passed pawn, and the
  "unstoppable pawn" rule of the square.
- **Mop-up evaluation:** when one side has only a king, push the lone king to the edge and bring
  the winning king closer. It makes converting won endings fast and reliable.
- **Endgame knowledge:** scale the score toward zero in known drawn material (opposite-coloured
  bishops, a rook against a rook and pawn with few pawns, insufficient mating material with
  pawns blocked), and add a small KPK table computed at startup by retrograde analysis.
- **Pawn structure:** backward and connected pawns, pawn storms near the king, weak squares.
- **Pieces:** knight outposts, a bishop on a long diagonal, a rook on the seventh rank, trapped
  or "bad" pieces, threats (a pawn attacking a piece, a hanging piece).
- **King safety:** replace the shield-plus-weights term by attack units with a proper table,
  taking safe checks into account.

Add these to `src/eval/params.ts` as new weights with a sensible start value, then tune them in
step 4. Use `npm run analyze` to look at how root moves are scored after each change.

## 4. Texel tuning

All weights are in one file, which makes this straightforward.

1. **Data:** quiet positions (not in check, the previous move was not a capture or promotion, no
   mate scores) taken from many games with their results (1, 0.5, 0). Sources: the `games.pgn`
   files of your SPRT runs, plus self-play games with random opening plies. Aim for 1 million
   positions or more.
2. **Model:** predicted result is `sigmoid(K * eval / 400)`; first fit the scaling constant `K`
   on the current weights, then keep it fixed.
3. **Optimizer:** minimize the mean squared error between predictions and results. The linear
   terms (material, PST, bishop pair, passed-pawn tables, mobility, rook files) are a dot
   product of weights and per-position features. Extract the features once, then use gradient
   descent (Adam) or coordinate descent, both of which are fast on typed arrays.
4. **Refactor first:** `eval.ts` builds its tables once from constants. Make the parameters a
   mutable object with a `rebuildTables()` function (or a feature extractor) before writing the
   tuner.
5. **Validate:** a tuned set must win an SPRT; a lower error does not guarantee more Elo. Use
   fresh games for validation so the tuner is not tested on its own training data.

## 5. SPSA for search constants

Search constants (reverse futility margin, null-move reduction, late move reduction constants,
aspiration window, history bonus, time-management factors) are tuned by playing games, not by
data. Expose them as UCI spin options in a tuning build (behind an environment variable, so the
public option list and its test do not change), then run SPSA: perturb every parameter by plus
or minus `c`, play a batch of games (about 200 at 8+0.08), update each parameter by
`a * (score+ - score-) / (2c)`, repeat for a few hundred iterations. Fishtest and OpenBench
automate this; a small script around fastchess is enough locally. Validate the result with an
SPRT against the untuned build.

## 6. Lazy SMP

- Start N workers (`Threads` option, up to the CPU count), each with its own board and search
  state, all searching the same root position with slightly different depths and move orders.
- Make the transposition table a `SharedArrayBuffer` shared by all workers. Entries must be safe
  against torn reads: store each entry as a few 32-bit words and the key XOR the data words, so
  a half-written entry fails the key check and is ignored (the lockless scheme used by other
  engines).
- The stop flag is already shared; node counts and the best move are taken from the main
  worker, with the best result of the helpers when they finished deeper.
- Test against the single-thread build at equal wall-clock time. Two threads give roughly +50
  Elo and four threads roughly +100 in good cases, but only if the server has that many real
  cores.

## 7. Tablebases

- **No engine code:** lichess-bot can use local Syzygy files and the online Lichess tablebase
  for positions with few pieces (see the tablebase sections of its `config.yml.default`).
  Syzygy files for up to 5 pieces are about 1 GB; 6 pieces need tens of GB. This is enough for
  the Lichess bot, needs the bridge (Option A) and costs an afternoon.
- **In the engine:** a Syzygy probing library written in TypeScript (WDL during the search, DTZ
  at the root), exposed through a `SyzygyPath` option. It is a large piece of work for a small
  gain, so it comes last.

## 8. Time management, pondering and the book

- Use the stability of the best move and the score drops between iterations to spend more time
  when the position is unclear and less when the move is obvious; consider a node-based soft
  limit.
- Pondering (`Ponder` option, `go ponder`, `ponderhit`) helps at fast time controls only if the
  server has spare cores; lichess-bot has a `ponder` setting once the engine supports it.
- Build the book from a real games database (the earlier idea B): popularity weights instead of
  opening-name counts. That needs a streaming PGN reader and a hash-based duplicate check.

## 9. NNUE

A small neural network replaces the hand-crafted evaluation and is the largest single gain, but
also the largest project, and in JavaScript the network's cost reduces the search speed.

1. **Data generation:** a `datagen` command that plays self-play games at a fixed node or depth
   limit with random opening plies and writes quiet positions with the search score and the game
   result. Millions of positions are needed.
2. **Network:** start small, 768 inputs (piece, colour, square) into a hidden layer of 64 to 256
   units for each side, then one output. Smaller than the networks of top engines, but big
   enough to beat a hand-crafted evaluation of this kind.
3. **Training:** use an existing open-source trainer for this architecture rather than writing
   one; train on the positions from step 1 using a mix of score and result as the target.
   Quantize the weights to 16-bit integers.
4. **Inference:** load the weights into `Int16Array`s; keep the hidden-layer accumulators
   incremental in `makeMove`/`unmakeMove` (add and subtract the changed input columns), compute
   only the output layer per evaluation.
5. **Test:** SPRT the network evaluation against the hand-crafted one at equal time. Then
   iterate: generate data with the new engine and train again.

Because the data comes from your own engine and the trainer is only a tool, the result stays
your own work.

## Process

- Keep `bench` in CI and write its node count into every pull request that changes search or
  evaluation.
- Keep a short changelog with the SPRT result (bounds, games, Elo, LLR) of every accepted change.
- Re-run the anchor match (`npm run anchor`) every few accepted changes to track the absolute
  strength against the same anchors.
- Re-run the self-match (`npm run sprt -- WORKTREE WORKTREE`) after any change to the testing
  setup; it should always come out near 0 Elo.
