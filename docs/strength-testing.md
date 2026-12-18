# Strength testing

This project measures strength with **SPRT matches** (sequential probability ratio tests) played by
[fastchess](https://github.com/Disservin/fastchess). An SPRT decides, game by game, whether a new
version is stronger than the old one, and stops as soon as the evidence is clear.

| Command                                       | Purpose                                       |
| --------------------------------------------- | --------------------------------------------- |
| `npm run make-openings -- 1000`               | creates `openings/random8.epd`                |
| `npm run sprt -- <base> <new>`                | SPRT match between two builds                 |
| `npm run anchor -- <engine> <elo> [build]`    | rating estimate against a rated anchor engine |
| `npm run elo -- --pgn games.pgn --engine new` | Elo, error bar and LOS from a PGN             |

## One-time setup

1. Install fastchess: download a release from the project's GitHub page and put the binary in
   your `PATH`, or build it from source (`make -j`, needs a C++17 compiler). Check it works with
   `fastchess --version`. To use a binary elsewhere, set `FASTCHESS=/path/to/fastchess`.
2. Generate the openings (about a minute for 1000 positions) and commit the file so every test
   uses the same openings:

   ```bash
   npm run make-openings -- 1000
   ```

   The positions are random 8-ply lines that a depth-6 search judges within 100 centipawns.
   Use `--plies`, `--max-eval`, `--depth` and `--seed` to vary them.

3. Smoke test the whole setup (plays 8 games between two builds of your working tree):

   ```bash
   NO_SPRT=1 ROUNDS=4 npm run sprt -- WORKTREE WORKTREE
   ```

   Check that games finish normally and that `exact score of 'new'` lists 8 finished games.

## Running an SPRT

`<base>` is the version to beat, `<new>` the candidate. Each is a git ref (`main`, `HEAD~1`, a
SHA), `WORKTREE` (your uncommitted changes) or a build directory.

```bash
# candidate on a branch against main
npm run sprt -- main HEAD

# uncommitted changes against the last commit
npm run sprt -- HEAD WORKTREE
```

Settings are environment variables:

| Variable        | Default                | Meaning                                               |
| --------------- | ---------------------- | ----------------------------------------------------- |
| `TC`            | `8+0.08`               | time control in seconds: base+increment               |
| `ELO0`, `ELO1`  | `0`, `5`               | hypotheses: H0 "gain <= ELO0", H1 "gain >= ELO1"      |
| `ALPHA`, `BETA` | `0.05`, `0.05`         | error rates (false accept of H1 / false accept of H0) |
| `OPENINGS`      | `openings/random8.epd` | EPD file                                              |
| `CONCURRENCY`   | fast cores - 2         | parallel games (see `scripts/lib/cpu.sh`)             |
| `HASH`          | `16`                   | MB per engine                                         |
| `OVERHEAD`      | `20`                   | engine Move Overhead in ms (empty = engine default)   |
| `ROUNDS`        | `100000`               | upper limit; one round = 2 games with swapped colours |
| `SEED`          | `1`                    | opening order seed                                    |
| `SPRT_MODEL`    | (fastchess default)    | optional SPRT model, e.g. `logistic`                  |
| `NO_SPRT`       | `0`                    | `1` = play `ROUNDS` rounds without an SPRT            |
| `SPRT_DIR`      | `~/.chess-engine-sprt` | builds, PGNs and logs                                 |

Typical choices:

- **Early development** (changes are large): `ELO0=0 ELO1=10 TC=5+0.05`. Finishes quickly.
- **Normal gain test:** the default `[0, 5]` at `8+0.08`.
- **Non-regression** (a speed-up or cleanup that must not lose strength): `ELO0=-5 ELO1=0`.
- **Long time control** for confirming a result: `TC=40+0.4`.

Each game is played twice with colours swapped from the same opening, which cancels most opening
bias. Every game is saved to `games.pgn` in the run folder.

## Reading the result

While running, fastchess prints the score, an Elo estimate with an error bar and the SPRT state.
The important line looks like this (the exact layout depends on the version):

```
LLR: 2.95 (-2.94, 2.94) [0.00, 5.00]
```

- **LLR** is the log-likelihood ratio: how strongly the games so far favour H1 (a gain of at
  least `ELO1`) over H0 (a gain of at most `ELO0`).
- The two numbers in brackets are the stopping bounds: `ln(beta / (1 - alpha))` and
  `ln((1 - beta) / alpha)`. For `alpha = beta = 0.05` they are -2.94 and +2.94.
- **LLR reaches the upper bound: H1 accepted.** The new version is better than the old one,
  with a 5% risk of being wrong. Keep the change.
- **LLR reaches the lower bound: H0 accepted.** There is no gain of the size you asked for.
  Drop or rework the change. For a non-regression test this is the outcome you want to avoid;
  there, reaching the upper bound means "did not lose more than `-ELO0`".
- **Elo +/- error** is the measured difference with a 95% error bar. It is informative but is not
  the stopping rule, and it is noisy early on.
- **LOS** (likelihood of superiority) is the probability that the new version is stronger.
- A **pentanomial** line (`ptnml`) counts game pairs by outcome, from the worst to the best result
  for the new engine. The SPRT uses it because the two games of a pair share an opening.

Do not stop a test by hand because the Elo looks good or bad: the SPRT is the stopping rule, and
stopping early on a lucky streak invalidates its error guarantees. As a rule of thumb, a change
worth +20 Elo finishes within a few hundred games, while detecting +2 Elo against `[0, 5]` can
take tens of thousands.

The bounds are interpreted according to the SPRT model of your fastchess version (some versions
default to normalized Elo). If you want plain Elo, pass `SPRT_MODEL=logistic`.

## Sanity checks

- **Self-match:** `npm run sprt -- WORKTREE WORKTREE` should end in H0 (no gain) with Elo
  close to 0. A large result for identical engines means the setup is broken (colour bias,
  unequal CPU load or a bad opening file).
- **Time losses and crashes:** search `output.log` for "loses on time", "disconnect" and "stall".
  Time losses mean `OVERHEAD` is too small or the machine is overloaded (lower `CONCURRENCY`).
  A crash means an engine bug; the PGN shows the last move played.
- **Concurrency:** use at most the number of fast cores minus one. On laptops with efficiency
  cores, start with half of the cores.
- **Option rejected:** if your fastchess refuses `option.Move Overhead=...`, run with `OVERHEAD=`
  (empty) to use the engine default instead.

## Estimating the rating with an anchor

An SPRT only compares two versions of the engine. To place it on a rating scale, play an engine
whose rating is known:

```bash
npm run anchor -- /path/to/stockfish 1800
```

Stockfish can limit its own strength with `UCI_LimitStrength` and `UCI_Elo`; the script sets both
to the given rating. At the end it prints the Elo difference to the anchor and the estimated
rating, computed from the PGN:

```
Elo difference: +85.3 +/- 41.0 (95%)
estimated rating: 1885 +/- 41
```

Advice for a meaningful number:

- Play at least 200 games (`ROUNDS=100`) and bring the error bar below about 40 Elo. More games
  mean a smaller bar.
- Choose an anchor rating close to the engine's strength (within about 200 Elo). Results near
  0% or 100% say little.
- Use the time control the anchor's rating was calibrated for. Check the Stockfish documentation
  for the range and calibration of `UCI_Elo` in your version, and set `TC` accordingly.
- Limited-strength play is not the same as a real player of that rating, and rating lists
  (CCRL, Lichess) are separate scales with no fixed conversion. Treat the result as a rough
  estimate; your real Lichess rating comes from playing there.
- To use an anchor that does not support `UCI_Elo`, set `ANCHOR_OPTIONS` (for example a node or
  depth limit option of that engine) and use its published rating.

Compute the result of any finished match yourself:

```bash
npm run elo -- --pgn ~/.chess-engine-sprt/runs/<run>/games.pgn --engine new --anchor 1800
npm run elo -- --wins 62 --draws 8 --losses 30
```

## Equivalent cutechess-cli command

```bash
cutechess-cli \
  -engine name=new cmd=node arg=/path/new/dist/uci/main.js proto=uci \
  -engine name=base cmd=node arg=/path/base/dist/uci/main.js proto=uci \
  -each tc=8+0.08 option.Hash=16 \
  -openings file=openings/random8.epd format=epd order=random \
  -games 2 -rounds 100000 -repeat -concurrency 4 \
  -draw movenumber=40 movecount=8 score=10 -resign movecount=4 score=700 \
  -sprt elo0=0 elo1=5 alpha=0.05 beta=0.05 \
  -pgnout games.pgn
```

Build the two directories with `scripts/build-engine.sh <git-ref|WORKTREE> <dir>`.
