/**
 * Evaluation with optional "opening variety" noise, used by the search instead of calling
 * evaluate() from eval.ts directly.
 *
 * The noise is a pseudo-random value in [-amplitude, +amplitude] centipawns that depends only on
 * the position and on a per-game seed. The same position therefore always gets the same value
 * within a game (the search stays consistent and the transposition table stays valid), while a
 * different seed in the next game breaks ties between near-equal moves differently. With
 * amplitude 0 (the default) this is exactly the plain evaluation.
 */

import type { Board } from '../core/board.js';
import { evaluate as baseEvaluate } from './eval.js';

let amplitude = 0;
let seed = 0;

/** Sets the noise for the following searches (worker thread state; 0 turns it off). */
export function setEvalNoise(amplitudeCp: number, newSeed: number): void {
  amplitude = Math.max(0, Math.floor(amplitudeCp));
  seed = newSeed | 0;
}

/** The noise this position would get with the current settings (0 when off). */
export function evalNoise(board: Board): number {
  if (amplitude === 0) return 0;
  let h = Math.imul(board.hashLo ^ seed, 0x9e3779b1) ^ Math.imul(board.hashHi, 0x85ebca6b);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return ((h >>> 0) % (2 * amplitude + 1)) - amplitude;
}

/** Static evaluation from the side to move's point of view, plus the optional noise. */
export function evaluate(board: Board): number {
  const score = baseEvaluate(board);
  return amplitude === 0 ? score : score + evalNoise(board);
}
