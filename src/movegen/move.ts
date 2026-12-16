/**
 * Move encoding and the preallocated move list.
 *
 * A move is a single non-negative int32:
 *   bits  0-5   from square
 *   bits  6-11  to square
 *   bits 12-14  promotion piece TYPE (0 = none, KNIGHT=1, BISHOP=2, ROOK=3, QUEEN=4)
 *   bits 15-17  flags (see FLAG_*)
 *
 * Flags: values >= FLAG_CAPTURE mean "captures something" (FLAG_EP included), so
 * isCapture() is one comparison. A capture-promotion is FLAG_CAPTURE + a promo type.
 * Castling is encoded as the KING move (e1g1 / e1c1 / e8g8 / e8c8), the rook move is implied.
 *
 * 0 is reserved as "no move" (a1a1 can never be a real move).
 */

import { squareName } from '../core/types.js';

export const FLAG_QUIET = 0;
export const FLAG_DOUBLE_PUSH = 1;
export const FLAG_CASTLE_K = 2;
export const FLAG_CASTLE_Q = 3;
export const FLAG_CAPTURE = 4;
export const FLAG_EP = 5;

export const NULL_MOVE = 0;

/** The maximum number of legal moves in any position is 218; 256 leaves headroom. */
export const MAX_MOVES = 256;

export function encodeMove(from: number, to: number, promo: number, flags: number): number {
  return from | (to << 6) | (promo << 12) | (flags << 15);
}

export function moveFrom(move: number): number {
  return move & 63;
}

export function moveTo(move: number): number {
  return (move >> 6) & 63;
}

/** Promotion piece type (KNIGHT..QUEEN) or 0. */
export function movePromo(move: number): number {
  return (move >> 12) & 7;
}

export function moveFlags(move: number): number {
  return (move >> 15) & 7;
}

/** True for captures including en passant (capture-promotions too). */
export function isCapture(move: number): boolean {
  return ((move >> 15) & 7) >= FLAG_CAPTURE;
}

export function isPromotion(move: number): boolean {
  return ((move >> 12) & 7) !== 0;
}

export function isCastle(move: number): boolean {
  const flags = (move >> 15) & 7;
  return flags === FLAG_CASTLE_K || flags === FLAG_CASTLE_Q;
}

/** Long algebraic UCI notation: "e2e4", "e7e8q", "e1g1". */
export function moveToUci(move: number): string {
  const promo = (move >> 12) & 7;
  const suffix = promo === 0 ? '' : 'nbrq'[promo - 1];
  return squareName(move & 63) + squareName((move >> 6) & 63) + suffix;
}

/**
 * Fixed-capacity move buffer. `scores` is used by move ordering in the search (Phase 3).
 * One MoveList per search ply is allocated once and reused, so nothing is allocated per node.
 */
export class MoveList {
  readonly moves = new Int32Array(MAX_MOVES);
  readonly scores = new Int32Array(MAX_MOVES);
  count = 0;

  clear(): void {
    this.count = 0;
  }

  push(move: number): void {
    this.moves[this.count++] = move;
  }

  contains(move: number): boolean {
    for (let i = 0; i < this.count; i++) {
      if (this.moves[i] === move) return true;
    }
    return false;
  }

  toArray(): number[] {
    return Array.from(this.moves.subarray(0, this.count));
  }
}
