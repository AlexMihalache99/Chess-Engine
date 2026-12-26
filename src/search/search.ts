/**
 * Search.
 *
 *  - Iterative deepening with aspiration windows (from depth 5).
 *  - Negamax alpha-beta with principal variation search (null-window re-searches).
 *  - Quiescence search (captures + queen promotions; full evasions when in check; SEE and
 *    delta pruning).
 *  - Transposition table (cutoffs at non-PV nodes, TT move ordering).
 *  - Move ordering: TT move, SEE-filtered MVV-LVA, killers, history (see ordering.ts).
 *  - Pruning / reductions: mate-distance pruning, reverse futility pruning, null-move pruning,
 *    internal iterative reduction, late move reductions. The three main ones can be switched
 *    off through `Searcher.options` (for A/B testing and debugging).
 *  - Check extension (+1 ply while in check).
 *  - Draw detection: repetition, 50-move rule, insufficient material.
 *
 * Stopping: `limits.maxDepth`, `limits.maxNodes`, `limits.softTimeMs` (no new iteration after
 * it), `limits.hardTimeMs` (abort mid-search) and an external stop flag (an Int32Array that
 * another thread may set to non-zero; polled every 2048 nodes and before every new
 * iteration). Iteration 1 always completes, so a legal best move always exists. An
 * interrupted iteration is discarded and the result of the last completed iteration is
 * returned.
 *
 * `ply` below is the distance from the search root; `board.ply` is the undo-stack index.
 */

import { performance } from 'node:perf_hooks';
import { hasNonPawnMaterial, insufficientMaterial } from '../eval/eval.js';
import { evaluate } from '../eval/noisy.js';
import type { Board } from '../core/board.js';
import { MAX_PLY, NO_PIECE, PAWN, typeOf } from '../core/types.js';
import { makeMove, makeNullMove, unmakeMove, unmakeNullMove } from '../movegen/make.js';
import {
  FLAG_EP,
  MoveList,
  isCapture,
  isPromotion,
  moveFlags,
  movePromo,
  moveTo,
  MAX_MOVES,
} from '../movegen/move.js';
import { generateMoves } from '../movegen/movegen.js';
import {
  pickNext,
  scoreCaptures,
  scoreMoves,
  updateCaptureHistory,
  updateHistory,
} from './ordering.js';
import {
  INFINITY,
  MATE,
  MATE_BOUND,
  isMateScore,
  mateInMoves,
  scoreFromTT,
  scoreToTT,
} from './score.js';
import { SEE_VALUE, see } from './see.js';
import { BOUND_EXACT, BOUND_LOWER, BOUND_UPPER, TranspositionTable } from './tt.js';

export const MAX_DEPTH = 64;

export interface SearchLimits {
  /** 0 = MAX_DEPTH. */
  maxDepth: number;
  /** 0 = unlimited. */
  maxNodes: number;
  /** Do not START a new iteration after this many ms (0 = off). */
  softTimeMs: number;
  /** Abort the search after this many ms (0 = off). */
  hardTimeMs: number;
}

/** Feature switches (all on by default). Used for debugging and A/B testing. */
export interface SearchOptions {
  /** Late move reductions. */
  lmr: boolean;
  /** Late move pruning at shallow non-PV nodes. */
  lateMovePruning: boolean;
  /** Null-move pruning. */
  nullMove: boolean;
  /** Reverse futility pruning. */
  reverseFutility: boolean;
  /** SEE pruning of clearly losing captures at shallow non-PV nodes. */
  seePruning: boolean;
}

export interface SearchInfo {
  depth: number;
  seldepth: number;
  scoreType: 'cp' | 'mate';
  /** Centipawns, or moves to mate (negative = being mated) when scoreType is 'mate'. */
  score: number;
  nodes: number;
  nps: number;
  timeMs: number;
  hashfull: number;
  pv: number[];
}

export interface SearchResult {
  /** 0 if the root position has no legal move. */
  bestMove: number;
  ponderMove: number;
  /** Raw score in centipawns (see score.ts for mate encoding). */
  score: number;
  depth: number;
  nodes: number;
  timeMs: number;
  pv: number[];
}

const DEFAULT_LIMITS: SearchLimits = { maxDepth: 0, maxNodes: 0, softTimeMs: 0, hardTimeMs: 0 };

/** Late-move-reduction table: LMR[min(depth,63) * 64 + min(moveCount,63)]. */
const LMR = new Uint8Array(64 * 64);
for (let d = 1; d < 64; d++) {
  for (let m = 1; m < 64; m++) {
    LMR[d * 64 + m] = Math.floor(0.75 + (Math.log(d) * Math.log(m)) / 2.25);
  }
}

const RFP_MARGIN = 120;
const DELTA_MARGIN = 200;

/**
 * True if the current position already occurred earlier in the game/search.
 * A single earlier occurrence inside the search tree (index >= rootPly) counts as a draw;
 * positions from before the root need two earlier occurrences (threefold).
 */
export function isRepetition(board: Board, rootPly: number): boolean {
  const n = board.ply;
  const limit = Math.max(0, n - board.halfmoveClock);
  let seen = 0;
  for (let i = n - 2; i >= limit; i -= 2) {
    if (board.histHashLo[i] === board.hashLo && board.histHashHi[i] === board.hashHi) {
      if (i >= rootPly) return true;
      seen++;
      if (seen >= 2) return true;
    }
  }
  return false;
}

function captureVictimValue(board: Board, move: number): number {
  if (moveFlags(move) === FLAG_EP) return SEE_VALUE[PAWN];
  const target = board.squares[moveTo(move)];
  return target === NO_PIECE ? 0 : SEE_VALUE[typeOf(target)];
}

export class Searcher {
  readonly tt: TranspositionTable;
  /** Set element 0 to non-zero (from any thread) to stop the search. The caller resets it. */
  readonly stopFlag: Int32Array;
  /** Feature switches; change them between searches, not during one. */
  readonly options: SearchOptions = {
    lmr: true,
    lateMovePruning: true,
    nullMove: true,
    reverseFutility: true,
    seePruning: true,
  };
  /** Called after every completed iteration. */
  onInfo: ((info: SearchInfo) => void) | null = null;

  private board!: Board;
  private limits: SearchLimits = DEFAULT_LIMITS;
  private nodes = 0;
  private selDepth = 0;
  private stopped = false;
  private canStop = false;
  private rootPly = 0;
  private startTime = 0;

  private readonly history = new Int32Array(2 * 4096);
  private readonly killers = new Int32Array(MAX_PLY * 2);
  private readonly quiets = new Int32Array(MAX_PLY * 64);
  private readonly captures = new Int32Array(MAX_PLY * MAX_MOVES);
  private readonly lists: MoveList[];
  private readonly pvTable = new Int32Array(MAX_PLY * MAX_PLY);
  private readonly pvLength = new Int32Array(MAX_PLY);
  private readonly captureHistory = new Int32Array(6 * 64 * 6);

  constructor(hashMb = 16, stopFlag?: Int32Array) {
    this.tt = new TranspositionTable(hashMb);
    this.stopFlag = stopFlag ?? new Int32Array(new SharedArrayBuffer(4));
    this.lists = Array.from({ length: MAX_PLY + 2 }, () => new MoveList());
  }

  /** Forget everything learned (call on `ucinewgame`). */
  newGame(): void {
    this.tt.clear();
    this.history.fill(0);
    this.captureHistory.fill(0);
    this.killers.fill(0);
  }

  search(board: Board, partial: Partial<SearchLimits> = {}): SearchResult {
    const limits: SearchLimits = { ...DEFAULT_LIMITS, ...partial };
    this.board = board;
    this.limits = limits;
    this.rootPly = board.ply;
    this.nodes = 0;
    this.selDepth = 0;
    this.stopped = false;
    this.canStop = false;
    this.startTime = performance.now();
    this.tt.newSearch();
    this.killers.fill(0);
    for (let i = 0; i < this.history.length; i++) this.history[i] >>= 1;
    for (let i = 0; i < this.captureHistory.length; i++) {
      this.captureHistory[i] >>= 1;
    }

    const root = new MoveList();
    generateMoves(board, root);
    if (root.count === 0) {
      return {
        bestMove: 0,
        ponderMove: 0,
        score: board.inCheck() ? -MATE : 0,
        depth: 0,
        nodes: 0,
        timeMs: 0,
        pv: [],
      };
    }

    let bestMove = root.moves[0];
    let bestScore = 0;
    let bestPv: number[] = [bestMove];
    let completedDepth = 0;
    const maxDepth = limits.maxDepth > 0 ? Math.min(limits.maxDepth, MAX_DEPTH) : MAX_DEPTH;

    for (let depth = 1; depth <= maxDepth; depth++) {
      // Iteration 1 is never interrupted so there is always a move to play.
      this.canStop = depth > 1;
      if (depth > 1) {
        // Honour a stop request / node or time limit before starting another iteration.
        this.checkStop();
        if (this.stopped) break;
      }
      this.selDepth = 0;

      let alpha = -INFINITY;
      let beta = INFINITY;
      let window = 0;
      if (depth >= 5) {
        window = 25;
        alpha = Math.max(-INFINITY, bestScore - window);
        beta = Math.min(INFINITY, bestScore + window);
      }

      let score: number;
      for (;;) {
        score = this.negamax(depth, alpha, beta, 0, true, false);
        if (this.stopped) break;
        if (score <= alpha && alpha > -INFINITY) {
          beta = (alpha + beta) >> 1;
          alpha = Math.max(-INFINITY, alpha - window);
          window *= 2;
        } else if (score >= beta && beta < INFINITY) {
          beta = Math.min(INFINITY, beta + window);
          window *= 2;
        } else {
          break;
        }
        if (window > 800) {
          alpha = -INFINITY;
          beta = INFINITY;
        }
      }
      if (this.stopped) break;

      const pvLen = this.pvLength[0];
      if (pvLen > 0) {
        bestPv = Array.from(this.pvTable.subarray(0, pvLen));
        bestMove = bestPv[0];
      }
      // "+ 0" turns a negated zero (-0) into +0 so draw scores compare equal to 0 everywhere.
      bestScore = score + 0;
      completedDepth = depth;
      this.emitInfo(depth, bestScore, bestPv);

      const elapsed = performance.now() - this.startTime;
      if (limits.softTimeMs > 0 && elapsed >= limits.softTimeMs) break;
      if (limits.maxNodes > 0 && this.nodes >= limits.maxNodes) break;
    }

    return {
      bestMove,
      ponderMove: bestPv.length > 1 ? bestPv[1] : 0,
      score: bestScore,
      depth: completedDepth,
      nodes: this.nodes,
      timeMs: performance.now() - this.startTime,
      pv: bestPv,
    };
  }

  private emitInfo(depth: number, score: number, pv: number[]): void {
    if (this.onInfo === null) return;
    const elapsed = Math.max(1, performance.now() - this.startTime);
    const mate = isMateScore(score);
    this.onInfo({
      depth,
      seldepth: this.selDepth,
      scoreType: mate ? 'mate' : 'cp',
      score: mate ? mateInMoves(score) : score,
      nodes: this.nodes,
      nps: Math.floor((this.nodes * 1000) / elapsed),
      timeMs: Math.floor(elapsed),
      hashfull: this.tt.hashfull(),
      pv,
    });
  }

  private checkStop(): void {
    if (!this.canStop) return;
    if (Atomics.load(this.stopFlag, 0) !== 0) {
      this.stopped = true;
      return;
    }
    const l = this.limits;
    if (l.maxNodes > 0 && this.nodes >= l.maxNodes) {
      this.stopped = true;
      return;
    }
    if (l.hardTimeMs > 0 && performance.now() - this.startTime >= l.hardTimeMs) {
      this.stopped = true;
    }
  }

  private negamax(
    depth: number,
    alpha: number,
    beta: number,
    ply: number,
    isPv: boolean,
    allowNull: boolean,
  ): number {
    const board = this.board;
    this.pvLength[ply] = ply;

    const inCheck = board.inCheck();
    if (inCheck) depth++; // check extension
    if (depth <= 0) return this.qsearch(alpha, beta, ply);

    this.nodes++;
    if ((this.nodes & 2047) === 0) this.checkStop();
    if (this.stopped) return 0;
    if (ply > this.selDepth) this.selDepth = ply;
    if (ply >= MAX_PLY - 1) return evaluate(board);

    if (ply > 0) {
      if (board.halfmoveClock >= 100) {
        if (!inCheck) return 0;
        const l = this.lists[ply];
        generateMoves(board, l);
        return l.count === 0 ? -MATE + ply : 0;
      }
      if (isRepetition(board, this.rootPly) || insufficientMaterial(board)) return 0;
      // Mate-distance pruning: no line can be better than mating now or worse than being mated now.
      if (alpha < -MATE + ply) alpha = -MATE + ply;
      if (beta > MATE - ply - 1) beta = MATE - ply - 1;
      if (alpha >= beta) return alpha;
    }

    // Transposition table.
    const tt = this.tt;
    let ttMove = 0;
    if (tt.probe(board.hashLo, board.hashHi)) {
      ttMove = tt.move;
      if (!isPv && tt.depth >= depth) {
        const s = scoreFromTT(tt.score, ply);
        const b = tt.bound;
        if (
          b === BOUND_EXACT ||
          (b === BOUND_LOWER && s >= beta) ||
          (b === BOUND_UPPER && s <= alpha)
        ) {
          return s;
        }
      }
    }

    const staticEval = inCheck ? 0 : evaluate(board);

    if (!isPv && !inCheck) {
      // Reverse futility pruning.
      if (
        this.options.reverseFutility &&
        depth <= 6 &&
        beta > -MATE_BOUND &&
        beta < MATE_BOUND &&
        staticEval - RFP_MARGIN * depth >= beta
      ) {
        return staticEval - RFP_MARGIN * depth;
      }
      // Null-move pruning (never without non-pawn material: zugzwang).
      if (
        this.options.nullMove &&
        allowNull &&
        depth >= 3 &&
        staticEval >= beta &&
        hasNonPawnMaterial(board, board.sideToMove)
      ) {
        const r = 3 + (depth >> 2);
        makeNullMove(board);
        const score = -this.negamax(depth - 1 - r, -beta, -beta + 1, ply + 1, false, false);
        unmakeNullMove(board);
        if (this.stopped) return 0;
        if (score >= beta) return score >= MATE_BOUND ? beta : score;
      }
    }

    // Internal iterative reduction: no TT move means ordering is poor, so search shallower.
    if (depth >= 4 && ttMove === 0) depth--;

    const list = this.lists[ply];
    generateMoves(board, list);
    if (list.count === 0) return inCheck ? -MATE + ply : 0;
    const killer1 = this.killers[ply * 2];
    const killer2 = this.killers[ply * 2 + 1];
    scoreMoves(board, list, ttMove, killer1, killer2, this.history, this.captureHistory);

    const alphaOrig = alpha;
    let bestScore = -INFINITY;
    let bestMove = 0;
    let moveCount = 0;
    let quietCount = 0;
    const quietBase = ply * 64;
    let captureCount = 0;
    const captureBase = ply * MAX_MOVES;

    for (let i = 0; i < list.count; i++) {
      const move = pickNext(list, i);
      const quiet = !isCapture(move) && !isPromotion(move);
      const pruneBySee =
        this.options.seePruning &&
        !isPv &&
        !inCheck &&
        depth <= 3 &&
        moveCount > 0 &&
        !isMateScore(alpha) &&
        !isMateScore(beta) &&
        isCapture(move) &&
        !isPromotion(move) &&
        move !== ttMove &&
        see(board, move) < -100 * depth;

      makeMove(board, move);
      const givesCheck = board.inCheck();

      if (pruneBySee && !givesCheck) {
        unmakeMove(board);
        continue;
      }

      // Late move pruning: skip sufficiently late quiet moves at shallow
      // non-PV nodes. Checking moves and mate windows are always searched.
      if (
        this.options.lateMovePruning &&
        !isPv &&
        !inCheck &&
        depth <= 3 &&
        alpha > -MATE_BOUND &&
        beta < MATE_BOUND &&
        quiet &&
        !givesCheck
      ) {
        const threshold = depth === 1 ? 6 : depth === 2 ? 10 : 14;
        if (moveCount >= threshold) {
          unmakeMove(board);
          continue;
        }
      }

      moveCount++;
      const newDepth = depth - 1;

      let score: number;
      if (moveCount === 1) {
        score = -this.negamax(newDepth, -beta, -alpha, ply + 1, isPv, true);
      } else {
        let reduction = 0;
        if (
          this.options.lmr &&
          depth >= 3 &&
          quiet &&
          !inCheck &&
          !givesCheck &&
          moveCount > (isPv ? 3 : 2)
        ) {
          reduction = LMR[Math.min(depth, 63) * 64 + Math.min(moveCount, 63)];
          if (move === killer1 || move === killer2) reduction--;
          if (reduction < 0) reduction = 0;
          else if (reduction > newDepth - 1) reduction = newDepth - 1;
        }
        score = -this.negamax(newDepth - reduction, -alpha - 1, -alpha, ply + 1, false, true);
        if (score > alpha && reduction > 0) {
          score = -this.negamax(newDepth, -alpha - 1, -alpha, ply + 1, false, true);
        }
        if (score > alpha && score < beta) {
          score = -this.negamax(newDepth, -beta, -alpha, ply + 1, true, true);
        }
      }
      unmakeMove(board);
      if (this.stopped) return 0;

      if (score > bestScore) {
        bestScore = score;
        if (score > alpha) {
          alpha = score;
          bestMove = move;
          // Triangular PV: this move followed by the child's PV.
          const row = ply * MAX_PLY;
          const childRow = (ply + 1) * MAX_PLY;
          this.pvTable[row + ply] = move;
          const childLen = this.pvLength[ply + 1];
          for (let j = ply + 1; j < childLen; j++) {
            this.pvTable[row + j] = this.pvTable[childRow + j];
          }
          this.pvLength[ply] = childLen;
          if (alpha >= beta) {
            if (quiet) {
              this.updateQuietStats(board.sideToMove, ply, depth, move, quietCount);
            } else if (isCapture(move) && !isPromotion(move)) {
              this.updateCaptureStats(board, depth, move, captureBase, captureCount);
            }
            break;
          }
        }
      }

      if (isCapture(move) && !isPromotion(move) && captureCount < MAX_MOVES) {
        this.captures[captureBase + captureCount++] = move;
      }
      if (quiet && quietCount < 64) this.quiets[quietBase + quietCount++] = move;
    }

    const bound = bestScore >= beta ? BOUND_LOWER : alpha > alphaOrig ? BOUND_EXACT : BOUND_UPPER;
    tt.store(board.hashLo, board.hashHi, depth, scoreToTT(bestScore, ply), bound, bestMove);
    return bestScore;
  }

  private updateQuietStats(
    color: number,
    ply: number,
    depth: number,
    move: number,
    quietCount: number,
  ): void {
    if (this.killers[ply * 2] !== move) {
      this.killers[ply * 2 + 1] = this.killers[ply * 2];
      this.killers[ply * 2] = move;
    }
    const bonus = Math.min(depth * depth, 400);
    updateHistory(this.history, color, move, bonus);
    for (let j = 0; j < quietCount; j++) {
      updateHistory(this.history, color, this.quiets[ply * 64 + j], -bonus);
    }
  }

  private updateCaptureStats(
    board: Board,
    depth: number,
    move: number,
    captureBase: number,
    captureCount: number,
  ): void {
    const bonus = Math.min(depth * depth, 400);

    updateCaptureHistory(board, this.captureHistory, move, bonus);

    for (let i = 0; i < captureCount; i++) {
      updateCaptureHistory(board, this.captureHistory, this.captures[captureBase + i], -bonus);
    }
  }

  private qsearch(alpha: number, beta: number, ply: number): number {
    const board = this.board;
    this.pvLength[ply] = ply;
    this.nodes++;
    if ((this.nodes & 2047) === 0) this.checkStop();
    if (this.stopped) return 0;
    if (ply > this.selDepth) this.selDepth = ply;
    if (ply >= MAX_PLY - 1) return evaluate(board);

    const inCheck = board.inCheck();
    if (insufficientMaterial(board) || isRepetition(board, this.rootPly)) return 0;
    if (board.halfmoveClock >= 100 && !inCheck) return 0;

    const list = this.lists[ply];
    let bestScore: number;
    let standPat = 0;
    if (inCheck) {
      bestScore = -MATE + ply;
      generateMoves(board, list);
      if (list.count === 0) return bestScore;
      scoreMoves(board, list, 0, 0, 0, this.history, this.captureHistory);
    } else {
      standPat = evaluate(board);
      if (standPat >= beta) return standPat;
      if (standPat > alpha) alpha = standPat;
      bestScore = standPat;
      generateMoves(board, list, true);
      scoreCaptures(board, list);
    }

    for (let i = 0; i < list.count; i++) {
      const move = pickNext(list, i);
      if (!inCheck) {
        if (see(board, move) < 0) continue;
        if (
          movePromo(move) === 0 &&
          standPat + captureVictimValue(board, move) + DELTA_MARGIN < alpha
        ) {
          continue;
        }
      }
      makeMove(board, move);
      const score = -this.qsearch(-beta, -alpha, ply + 1);
      unmakeMove(board);
      if (this.stopped) return 0;
      if (score > bestScore) {
        bestScore = score;
        if (score > alpha) {
          alpha = score;
          if (score >= beta) return score;
        }
      }
    }
    return bestScore;
  }
}
