/**
 * Score conventions (centipawns, from the side to move's point of view).
 *   MATE - p   : the side to move delivers mate at ply p from the root (p odd when we mate)
 *   -MATE + p  : the side to move is checkmated at ply p
 * Mate scores are made ply-independent before they go into the transposition table.
 * All scores fit in an Int16 (|score| <= MATE), which the TT relies on.
 */

import { MAX_PLY } from '../core/types.js';

export const MATE = 32000;
/** Scores with |score| >= MATE_BOUND are forced mates. */
export const MATE_BOUND = MATE - MAX_PLY;
/** Window bound, larger than any real score. */
export const INFINITY = 32001;

export function isMateScore(score: number): boolean {
  return score >= MATE_BOUND || score <= -MATE_BOUND;
}

/** Root-relative -> position-relative, for storing. */
export function scoreToTT(score: number, ply: number): number {
  if (score >= MATE_BOUND) return score + ply;
  if (score <= -MATE_BOUND) return score - ply;
  return score;
}

/** Position-relative -> root-relative, after probing. */
export function scoreFromTT(score: number, ply: number): number {
  if (score >= MATE_BOUND) return score - ply;
  if (score <= -MATE_BOUND) return score + ply;
  return score;
}

/**
 * UCI "score mate N" value for a mate score: positive N = the side to move mates in N moves,
 * negative N = the side to move gets mated in |N| moves.
 */
export function mateInMoves(score: number): number {
  return score > 0 ? (MATE - score + 1) >> 1 : -((MATE + score) >> 1);
}
