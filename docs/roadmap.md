# JokerAssassin — Elo Improvement Roadmap

## Overview

This roadmap describes the development plan for improving JokerAssassin's
playing strength, search efficiency, evaluation quality and practical
performance on Lichess.

The primary objective is to gain Elo efficiently while maintaining
correctness, reproducibility and a reliable testing infrastructure.

## Development principles

- Make one functional change per experiment.
- Establish a baseline before implementing improvements.
- Validate strength changes through SPRT.
- Validate performance changes through benchmarking and profiling.
- Never assume that a theoretically stronger technique improves this engine.
- Keep only changes supported by testing.
- Record accepted changes and their measured results.
- Periodically verify overall strength against fixed anchor engines.

All Elo estimates in this document are approximate and should not be
treated as guaranteed gains.

---

# Current project status

## Completed

- [x] UCI-compatible chess engine.
- [x] Move generation and perft testing.
- [x] Automated CI pipeline.
- [x] Automated SPRT testing infrastructure.
- [x] Anchor-engine testing infrastructure.
- [x] Opening-book generation from PGN databases.
- [x] Hybrid opening-book weighting.
- [x] Binary opening-book format.
- [x] Binary opening-book validation.
- [x] Opening-book builder and converter integration tests.
- [x] Lichess bot deployment.
- [x] Binary opening-book integration with the deployed bot.
- [x] Node.js version support aligned with CI.

## Current development priorities

| Priority | Milestone                         | Expected impact | Effort    |
| -------- | --------------------------------- | --------------- | --------- |
| 0        | Benchmark and profiling           | Foundation      | Medium    |
| 1        | Testing infrastructure validation | Foundation      | Medium    |
| 2        | Search performance                | High            | High      |
| 3        | Search improvements               | Very high       | High      |
| 4        | Evaluation diagnostics            | Foundation      | Medium    |
| 5        | Evaluation improvements           | High            | High      |
| 6        | Search parameter tuning           | Medium          | Medium    |
| 7        | Evaluation parameter tuning       | Medium          | High      |
| 8        | Opening and time management       | Medium          | Medium    |
| 9        | Tablebases                        | Low–medium      | Medium    |
| 10       | Lazy SMP                          | High            | High      |
| 11       | NNUE                              | Very high       | Very high |

The order represents the recommended development sequence, not a strict
dependency between every milestone.

---

# 0. Benchmark and profiling

**Status:** Next milestone

**Objective:** Establish a reproducible measurement system before making
further changes to search or evaluation.

## 0.1. Implement the benchmark command

Add a UCI-compatible `bench` command that searches a fixed collection
of representative positions at a fixed depth.

The benchmark should report:

- Total searched positions.
- Search depth.
- Total nodes.
- Elapsed time.
- Nodes per second (NPS).
- Best moves or another deterministic search signature.

The benchmark must use:

- A fixed position list.
- A fixed search depth.
- A fixed hash-table size.
- Single-threaded search.
- Opening book disabled.
- Deterministic initialization.
- No time-based stopping conditions.

The position collection should include:

- Opening positions.
- Tactical middlegames.
- Quiet positional middlegames.
- King-and-pawn endgames.
- Rook endgames.
- Minor-piece endgames.
- Positions with tactical threats.
- Positions requiring defensive play.

## 0.2. Establish benchmark signatures

Record the current benchmark node count as the initial baseline.

Changes that should preserve search behaviour must preserve the
benchmark signature.

Examples:

- Code refactoring.
- Data-structure optimizations.
- Evaluation caching.
- Move-generation optimizations.
- Allocation reductions.

Changes that intentionally alter search or evaluation may change the
benchmark signature.

A changed node count is not automatically a regression or improvement.

## 0.3. Integrate benchmark verification into CI

- [ ] Add a deterministic benchmark command.
- [ ] Record the initial node-count signature.
- [ ] Add an automated signature test.
- [ ] Add a benchmark verification step to CI.
- [ ] Document how to update the signature after intentional changes.

## 0.4. CPU profiling

Use Node.js CPU profiling to identify actual bottlenecks.

Example:

```bash
node --cpu-prof dist/uci/main.js
```

Run the benchmark inside the profiled process.

Investigate time spent in:

- Search.
- Quiescence search.
- Evaluation.
- Move generation.
- Move ordering.
- Transposition-table access.
- Make/unmake move.
- Attack generation.
- Hash computation.
- Memory allocation.
- Garbage collection.

Create a baseline performance report before implementing optimizations.

## Acceptance criteria

- Benchmark is reproducible.
- Node count is stable across repeated runs.
- Benchmark passes in CI.
- CPU profiles identify the largest performance bottlenecks.
- Baseline NPS and execution time are documented.

---

# 1. Testing infrastructure validation

**Status:** Partially implemented

**Objective:** Ensure that measured Elo differences are trustworthy.

## 1.1. Self-play validation

Run identical engine versions against each other.

```bash
npm run sprt -- WORKTREE WORKTREE
```

Expected behaviour:

- Approximately 0 Elo difference over sufficiently many games.
- No systematic colour advantage caused by the harness.
- No unexplained time losses.
- No engine crashes.
- No illegal moves.

Repeat after significant changes to the testing infrastructure.

## 1.2. Opening-pair validation

Verify that:

- Both engines play the same opening positions.
- Colours are reversed between paired games.
- Opening selection is reproducible where appropriate.
- Opening positions are legal.
- The opening book does not interfere with search-strength tests.
- Both engines receive equivalent resources.

## 1.3. Investigate anchor-testing anomalies

Previous anchor tests produced:

- Unexpectedly large Elo differences.
- Anchor timeout warnings.
- Best-move/PV consistency warnings.

Investigate these before treating anchor ratings as reliable estimates.

Check:

- Engine time management.
- CPU contention.
- Concurrency settings.
- Move overhead.
- Anchor-engine configuration.
- Fastchess configuration.
- UCI communication.
- Engine termination and timeout handling.

Do not assume that a warning necessarily indicates a strength problem.

## 1.4. Standardize test configurations

Maintain documented configurations for:

### Short search-strength tests

```text
Time control: 8+0.08
Threads: 1
Hash: 16 MB
Paired openings: enabled
```

### Longer confirmation tests

```text
Time control: 40+0.4
Threads: 1
Hash: 16 MB or higher
Paired openings: enabled
```

### Anchor tests

Use fixed anchor versions, configurations and time controls.

Avoid changing anchor configurations between measurements.

## 1.5. Statistical testing

Use SPRT for strength changes.

Typical hypotheses:

| Change type                       | Initial SPRT bounds         |
| --------------------------------- | --------------------------- |
| Small search improvement          | [0, 5]                      |
| Evaluation improvement            | [0, 5]                      |
| Parameter tuning                  | [0, 3]                      |
| Time management                   | [0, 3]                      |
| Behaviour-preserving optimization | Fixed-depth benchmark first |

Bounds should be selected before testing.

A short match with a positive Elo estimate is not sufficient evidence
that a change improves playing strength.

Record:

- Number of games.
- Wins, draws and losses.
- Estimated Elo difference.
- Confidence interval.
- SPRT bounds.
- Log-likelihood ratio.
- Final SPRT decision.
- Time control.
- Engine configuration.
- Commit identifiers.

## Acceptance criteria

- Self-play results are statistically consistent with zero Elo.
- No unexplained systematic timeouts.
- Anchor-test warnings are understood or resolved.
- Testing configurations are documented.
- Results can be reproduced from recorded settings.

---

# 2. Search performance

**Objective:** Increase nodes searched per second without changing
search behaviour.

Prioritize optimizations according to profiling results.

## 2.1. Incremental evaluation

Investigate maintaining evaluation terms incrementally.

Potential candidates:

- Material.
- Piece-square tables.
- Game phase.
- Bishop pair.
- Pawn-structure features.

Update relevant values during make/unmake move instead of recomputing
them from scratch.

Requirements:

- Evaluation must remain numerically identical.
- Handle captures, promotions, castling and en passant.
- Add tests comparing incremental and full recomputation.
- Preserve benchmark node count.

## 2.2. Pawn hash table

Cache pawn-structure evaluation using a pawn-specific hash key.

Measure:

- Hit rate.
- Evaluation cost.
- Memory usage.
- Overall NPS improvement.

## 2.3. Reuse check information

Avoid repeatedly calculating whether the king is in check.

Investigate reuse of:

- Existing checker information.
- Check-extension conditions.
- Gives-check information.
- Move-generation attack information.

## 2.4. Avoid unnecessary evaluation

Investigate whether static evaluation can be skipped when:

- A valid TT cutoff is available.
- The position is in check.
- Search logic does not require the static score.

Preserve correctness and verify any resulting search changes separately.

## 2.5. Transposition-table optimization

Investigate:

- Clustered entries.
- Replacement policy.
- Memory layout.
- Index calculation.
- Typed-array storage.
- Cache locality.
- Entry size.

Do not assume that native-engine cache optimizations transfer
directly to JavaScript.

## 2.6. Sliding-piece attacks

Benchmark alternative implementations against the current ray-based
attack generation.

Candidates:

- Precomputed attack tables.
- Magic-style lookup.
- Other JavaScript-compatible bitboard techniques.

Keep an implementation only if it improves measured performance
without compromising correctness.

## 2.7. V8 optimization

Investigate:

- Hot-path allocations.
- Array representation changes.
- Object shape consistency.
- Function inlining.
- Garbage-collection pressure.
- Deoptimizations.
- Unnecessary closures.
- Expensive conversions.

Avoid speculative micro-optimizations.

## Acceptance criteria

- Perft remains correct.
- Unit tests pass.
- Benchmark signature remains unchanged for behaviour-preserving work.
- Performance improvement is repeatable.
- No statistically supported strength regression.

---

# 3. Search improvements

**Objective:** Improve search selectivity, move ordering and tactical
accuracy.

This is expected to be one of the largest sources of Elo improvement
for the current classical engine.

Implement and test each technique independently.

## 3.1. Transposition table in quiescence search

Investigate storing and retrieving quiescence-search results.

Consider:

- Bound types.
- Mate-score normalization.
- Depth handling.
- Replacement policy.
- Correctness of stand-pat scores.

## 3.2. Continuation history

Introduce move-ordering information based on previously played moves.

Start with:

- One-ply continuation history.
- Two-ply continuation history.

Measure its effect independently.

## 3.3. Counter-move heuristic

Prioritize moves that have historically been effective responses
to the opponent's previous move.

## 3.4. Capture history

Improve capture ordering using historical capture effectiveness.

Compare against the existing capture-ordering mechanism.

## 3.5. History-based late move reductions

Adjust LMR based on:

- Move history.
- Move ordering.
- Search depth.
- Move number.
- Tactical characteristics.

Test each additional condition separately.

## 3.6. Futility pruning

Introduce or improve shallow-depth futility pruning.

Use conservative initial margins.

Avoid pruning critical tactical moves.

## 3.7. Late move pruning

Prune sufficiently late quiet moves at shallow depths.

Validate carefully against tactical and defensive positions.

## 3.8. SEE-based pruning

Investigate static exchange evaluation for:

- Losing captures.
- Quiet moves that lose material.
- Quiescence-search captures.

## 3.9. Improving heuristic

Track whether the current static evaluation is better than the
evaluation two plies earlier.

Use this information to adjust:

- Pruning margins.
- Late move reductions.
- Futility pruning.
- Move-count thresholds.

## 3.10. Singular extensions

Investigate extending a strong TT move when alternative moves
appear significantly worse.

Requires careful handling of:

- Excluded-move searches.
- TT bounds.
- Search depth.
- Extension limits.

## 3.11. Multi-cut pruning

Investigate pruning when several moves independently demonstrate
a strong cutoff.

## 3.12. ProbCut

Investigate reduced-depth searches to identify positions likely
to exceed the beta bound.

## 3.13. Verified null-move pruning

Improve null-move pruning at greater depths where appropriate.

Investigate:

- Zugzwang protection.
- Verification search.
- Dynamic reduction.
- Material restrictions.

## Testing procedure

For each change:

1. Create a separate branch or commit.
2. Run correctness tests.
3. Record the benchmark signature.
4. Run targeted tactical tests.
5. Run SPRT against the previous accepted baseline.
6. Retain the change only if the result supports it.
7. Document the result.

Periodically test the combined improvements at a longer time control.

---

# 4. Evaluation diagnostics

**Objective:** Identify systematic evaluation weaknesses before adding
new evaluation terms.

## 4.1. Position analysis

Use the engine's analysis tools to inspect:

- Root move evaluations.
- Principal variations.
- Evaluation changes across search depths.
- Search instability.
- Tactical blind spots.

## 4.2. Engine disagreement dataset

Collect positions where JokerAssassin and a stronger reference
engine disagree significantly.

Include:

- Tactical positions.
- Quiet positional positions.
- Endgames.
- Defensive positions.
- Material imbalances.
- King-safety positions.

Store:

- FEN.
- Game phase.
- JokerAssassin evaluation.
- Reference-engine evaluation.
- Both principal variations.
- Search depth or node budget.
- Observed weakness.

## 4.3. Classify weaknesses

Determine whether disagreements are caused by:

- Search depth.
- Move ordering.
- Pruning.
- Evaluation.
- Endgame knowledge.
- Time management.

Do not assume that every disagreement is an evaluation problem.

## 4.4. Regression position suite

Maintain a collection of representative positions.

Categories:

- Tactical combinations.
- Hanging pieces.
- Defensive resources.
- Passed-pawn races.
- King-and-pawn endings.
- Rook endings.
- Minor-piece endings.
- Positional weaknesses.

Prefer expected properties over requiring one exact best move
when multiple moves are reasonable.

These tests supplement SPRT; they do not replace it.

---

# 5. Evaluation improvements

**Objective:** Improve positional understanding and endgame conversion.

Prioritize features based on the diagnostic results from Step 4.

## 5.1. Passed-pawn evaluation

Potential features:

- Advancement.
- Distance to promotion.
- King distance.
- Blocked promotion path.
- Connected passed pawns.
- Protected passed pawns.
- Rook behind passed pawn.
- Unstoppable pawn races.

## 5.2. Mop-up evaluation

Improve conversion when one side has a decisive material advantage.

Potential terms:

- Drive the losing king toward the edge.
- Bring the winning king closer.
- Encourage effective mating coordination.

Apply only when the material advantage supports the intended behaviour.

## 5.3. Endgame scaling

Investigate scaling evaluations in drawish positions.

Examples:

- Opposite-coloured bishops.
- Insufficient mating material.
- Certain rook endings.
- Blocked pawn structures.
- Known theoretical draws.

## 5.4. KPK bitbase

Consider a small king-and-pawn-versus-king bitbase.

Generate or integrate a verified representation of theoretical
win/draw outcomes.

Use it only for supported positions.

## 5.5. Pawn structure

Potential features:

- Isolated pawns.
- Backward pawns.
- Connected pawns.
- Doubled pawns.
- Weak squares.
- Pawn chains.
- Pawn storms.

Avoid double-counting existing terms.

## 5.6. Piece activity

Potential features:

- Knight outposts.
- Bishop mobility.
- Long diagonals.
- Bad bishops.
- Rooks on open files.
- Rooks on semi-open files.
- Rooks on the seventh rank.
- Trapped pieces.
- Hanging pieces.
- Threats.

## 5.7. King safety

Investigate a more detailed king-safety model.

Potential components:

- King-zone attacks.
- Number of attacking pieces.
- Attack strength.
- Pawn shield.
- Open files near the king.
- Safe checking opportunities.
- Pawn storms.

## 5.8. Tapered evaluation

Review the existing interpolation between middlegame and endgame
scores.

Ensure that new features use appropriate phase-dependent weights.

## Testing procedure

- Add one feature at a time.
- Use sensible initial weights.
- Inspect representative positions.
- Verify evaluation symmetry.
- Run SPRT.
- Retain only validated improvements.

---

# 6. Search parameter tuning — SPSA

**Objective:** Optimize search constants through automated game testing.

Begin after the main search architecture is reasonably stable.

## 6.1. Expose tunable parameters

Create a dedicated tuning mode.

Potential parameters:

- Reverse futility margins.
- Futility margins.
- Null-move reductions.
- LMR constants.
- Aspiration-window size.
- History bonuses and maluses.
- Time-management factors.

Do not expose experimental tuning options in the normal production
UCI interface unless intentionally supported.

## 6.2. Implement SPSA infrastructure

Support:

- Parameter perturbation.
- Configurable parameter ranges.
- Batch game execution.
- Parameter updates.
- Checkpointing.
- Resuming interrupted runs.
- Experiment logging.
- Reproducible random seeds.

## 6.3. Validate tuned parameters

Run an independent SPRT against the untuned baseline.

Do not accept a tuned parameter set based only on training results.

---

# 7. Evaluation parameter tuning — Texel

**Objective:** Optimize evaluation weights using labelled positions.

Begin after evaluation features are stable enough to justify tuning.

## 7.1. Parameter architecture

Keep evaluation parameters centralized.

Support:

- Loading parameter sets.
- Rebuilding derived tables.
- Extracting evaluation features.
- Reproducible parameter configurations.

## 7.2. Dataset generation

Collect quiet positions from:

- Self-play games.
- SPRT games.
- Suitable external game databases.

Store:

- Position.
- Game result.
- Relevant evaluation information.
- Dataset provenance.

Target at least one million suitable positions initially.

Avoid excessive duplication.

## 7.3. Dataset filtering

Exclude or carefully handle:

- Positions in check.
- Unresolved tactical positions.
- Mate scores.
- Invalid positions.
- Duplicate positions.

Split data into training and validation sets without game leakage.

## 7.4. Optimize evaluation weights

Fit a score-to-result model.

Optimize weights using an appropriate method such as:

- Coordinate descent.
- Gradient descent.
- Adam.

Measure validation error independently.

## 7.5. Strength validation

Run an independent SPRT against the original evaluation.

Lower prediction error does not guarantee higher playing strength.

---

# 8. Opening performance and time management

**Status:** Opening-book infrastructure completed; further work pending.

## 8.1. Opening-book infrastructure — Completed

- [x] Streaming PGN processing.
- [x] Practical game database support.
- [x] Reference opening database support.
- [x] Hybrid book generation.
- [x] Weighted opening selection.
- [x] Binary book conversion.
- [x] Binary book loading.
- [x] Binary format validation.
- [x] Builder and converter integration tests.
- [x] Docker deployment integration.
- [x] Lichess bot integration.

## 8.2. Opening diversity

Measure actual opening selection across repeated games.

Investigate:

- First-move distribution.
- Responses to 1.e4.
- Responses to 1.d4.
- Responses to 1.c4.
- Responses to 1.Nf3.
- Repeated opening sequences.
- Variation coverage.
- Weight concentration.

Adjust selection policy only when supported by observed results.

## 8.3. Opening-book quality

Investigate:

- Rare or poor-quality moves.
- Minimum sample counts.
- Weight normalization.
- Practical game popularity.
- Reference-book coverage.
- Book exit positions.

Book size alone is not a measure of book quality.

## 8.4. Time management

Improve time allocation based on:

- Remaining clock.
- Increment.
- Move stability.
- Evaluation changes.
- Search depth.
- Number of plausible candidate moves.
- Tactical complexity.

Test time-management changes using realistic time controls.

## 8.5. Pondering

Investigate:

- UCI Ponder option.
- `go ponder`.
- `ponderhit`.
- Correct stop handling.
- Resource usage.

Enable only when the deployment environment has sufficient
available CPU resources.

---

# 9. Tablebases

**Objective:** Improve theoretical endgame accuracy.

## 9.1. Lichess bot integration

Investigate Syzygy tablebase support through lichess-bot.

Verify:

- Supported configuration.
- Local versus online probing.
- Time overhead.
- Endgame move selection.

## 9.2. In-engine tablebase support

Consider native engine integration only if practical benefits justify
the implementation effort.

Potential functionality:

- WDL probing during search.
- DTZ probing at the root.
- Correct handling of the fifty-move rule.
- Tablebase-aware score representation.

Prioritize bot-level integration before developing a custom
TypeScript tablebase implementation.

---

# 10. Lazy SMP multithreading

**Objective:** Improve playing strength using multiple CPU cores.

## 10.1. Worker architecture

Use Node.js worker threads.

Each worker should maintain its own:

- Board state.
- Search stack.
- Move lists.
- History tables.
- Search state.

Workers search the same root position with controlled diversity.

## 10.2. Shared transposition table

Investigate shared memory using `SharedArrayBuffer`.

Design and validate:

- Entry layout.
- Atomic access.
- Safe concurrent reads.
- Safe concurrent writes.
- Replacement policy.
- Collision handling.

Do not assume ordinary shared-memory reads and writes are sufficient
for correctness.

## 10.3. Search coordination

Implement:

- Shared stop signalling.
- Worker lifecycle management.
- Search result aggregation.
- Root move selection.
- Node-count aggregation.

## 10.4. Scaling tests

Compare:

- 1 thread.
- 2 threads.
- 4 threads.
- Higher thread counts where hardware permits.

Measure:

- Elo gain.
- Wall-clock performance.
- CPU utilization.
- Memory usage.
- Search depth.
- Stability.

Use equal wall-clock time for strength comparisons.

---

# 11. NNUE evaluation

**Objective:** Investigate a compact neural-network evaluation
as a long-term architectural improvement.

Treat NNUE as a separate major project.

## 11.1. Feasibility study

Measure:

- Current evaluation cost.
- Available inference budget.
- Expected search-speed reduction.
- Memory requirements.
- Incremental-update feasibility.

## 11.2. Training-data generation

Develop a self-play data-generation command.

Record:

- Position.
- Search evaluation.
- Game result.
- Relevant metadata.

Support:

- Fixed-depth or fixed-node search.
- Randomized opening positions.
- Quiet-position filtering.
- Dataset deduplication.

## 11.3. Network architecture

Start with a compact architecture.

Potential starting point:

- Piece-square inputs.
- Small hidden accumulator.
- Quantized integer weights.
- Lightweight output layer.

Select network dimensions based on measured inference performance.

## 11.4. Training

Use an existing compatible training framework.

Investigate:

- Search-score targets.
- Game-result targets.
- Mixed targets.
- Quantization.
- Validation loss.
- Dataset quality.

## 11.5. Incremental inference

Maintain neural accumulators through make/unmake move.

Avoid recomputing the full network for every position.

Validate incremental results against full recomputation.

## 11.6. Strength testing

Compare the NNUE engine against the classical evaluation engine
at equal wall-clock time.

A stronger evaluation that makes search significantly slower
may not produce a net Elo gain.

## Strategic decision

If NNUE becomes the primary evaluation direction, reduce investment
in extensive classical evaluation features and Texel tuning.

Prioritize:

1. Benchmarking.
2. Testing reliability.
3. Search performance.
4. Search improvements.
5. Search parameter tuning.
6. Multithreading where appropriate.
7. NNUE.

---

# Development workflow

## 1. Create an experiment

Use a dedicated branch for each meaningful improvement.

```bash
git checkout -b feature/<experiment-name>
```

## 2. Establish the baseline

Record:

- Baseline commit.
- Benchmark signature.
- Benchmark performance.
- Relevant test results.

## 3. Implement the change

Keep the implementation focused on one experiment.

Avoid unrelated refactoring in strength-testing commits.

## 4. Run correctness checks

```bash
npm run check
npm run build
npm test
```

Run relevant perft and regression tests.

## 5. Run the benchmark

Compare:

- Node count.
- NPS.
- Execution time.
- Search signature.

Investigate unexpected differences.

## 6. Run strength testing

```bash
npm run sprt -- <baseline> <candidate>
```

Use predefined test bounds and configurations.

Do not stop a test early merely because the current Elo estimate
looks favourable.

## 7. Evaluate the result

### Accepted

- Correctness checks pass.
- SPRT supports the improvement.
- No unacceptable performance or stability regression.

### Rejected

- SPRT supports the null hypothesis.
- Correctness regression.
- Unacceptable performance regression.

### Inconclusive

- Insufficient evidence.
- Test interrupted before reaching a decision.
- Additional testing required.

## 8. Commit accepted changes

Use descriptive conventional commits.

Examples:

```text
feat: add quiescence transposition table
perf: implement incremental evaluation
feat: add continuation history
feat: improve passed pawn evaluation
test: add deterministic benchmark signature
```

## 9. Record experiment results

Maintain a changelog of accepted strength improvements.

Recommended format:

| Date | Change | Games | Elo | Bounds | Result |
| ---- | ------ | ----- | --- | ------ | ------ |
| —    | —      | —     | —   | —      | —      |

Also record rejected experiments to avoid repeating unsuccessful work.

## 10. Periodic validation

After several accepted changes:

- Run a longer-time-control SPRT.
- Repeat anchor matches.
- Review benchmark performance.
- Review tactical regression positions.
- Review Lichess game performance.
- Verify opening diversity.
- Check time-management reliability.

---

# Immediate development plan

The next development cycle should focus on the following tasks.

## Milestone 1 — Benchmark infrastructure

- [ ] Inspect current search implementation.
- [ ] Design deterministic benchmark positions.
- [ ] Implement the `bench` command.
- [ ] Establish the initial node-count signature.
- [ ] Add benchmark tests.
- [ ] Integrate signature verification into CI.
- [ ] Document benchmark usage.

## Milestone 2 — Testing reliability

- [ ] Run a sufficiently long self-play validation.
- [ ] Investigate anchor timeout warnings.
- [ ] Investigate best-move/PV warnings.
- [ ] Standardize testing configurations.
- [ ] Document reliable SPRT and anchor procedures.

## Milestone 3 — Performance baseline

- [ ] Generate a CPU profile.
- [ ] Identify the largest search bottlenecks.
- [ ] Record baseline NPS.
- [ ] Rank optimization candidates.
- [ ] Implement the highest-value optimization.
- [ ] Verify correctness and performance.

## Milestone 4 — Search strength

- [ ] Audit existing search heuristics.
- [ ] Identify missing or incomplete techniques.
- [ ] Implement quiescence TT support if absent.
- [ ] Test continuation history.
- [ ] Test capture history.
- [ ] Test improved LMR.
- [ ] Test futility and late move pruning.
- [ ] Test the improving heuristic.

Do not implement a technique twice if it is already present in the
current engine.

---

# Long-term objective

Build JokerAssassin into a stronger, faster and more reliable chess
engine through measured, incremental development.

The objective is not to maximize the number of implemented features.

The objective is to maximize verified playing strength while
maintaining correctness, reproducibility and maintainability.
