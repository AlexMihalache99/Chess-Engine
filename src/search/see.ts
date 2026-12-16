/**
 * Static exchange evaluation (swap algorithm).
 *
 * see(board, move) returns the material the side making `move` is expected to win (or lose)
 * on the destination square, assuming both sides keep recapturing with their least valuable
 * attacker and may stop whenever continuing would lose material. Sliders hidden behind
 * captured pieces (x-rays) are found because attackers are recomputed with the updated
 * occupancy after every capture. Pins are ignored (standard simplification).
 *
 * Quiet moves: 0 if the destination is safe, negative if the piece can be captured for free.
 * Castling returns 0. Promotions count the promotion gain.
 */

import {
  KING_ATTACKS_HI,
  KING_ATTACKS_LO,
  KNIGHT_ATTACKS_HI,
  KNIGHT_ATTACKS_LO,
  PAWN_ATTACKS_HI,
  PAWN_ATTACKS_LO,
  bishopAttacks,
  queenAttacks,
  rookAttacks,
} from '../core/attacks.js';
import { ctz32, squareHi, squareLo } from '../core/bitboard.js';
import type { Board } from '../core/board.js';
import { BISHOP, KING, KNIGHT, NO_PIECE, PAWN, QUEEN, ROOK, typeOf } from '../core/types.js';
import { FLAG_CASTLE_K, FLAG_CASTLE_Q, FLAG_EP } from '../movegen/move.js';

/** Piece values used by SEE and move ordering (pawn, knight, bishop, rook, queen, king). */
export const SEE_VALUE: readonly number[] = [100, 320, 330, 500, 900, 20000];

const gain = new Int32Array(40);
const out = new Int32Array(2);
let lvaType = 0;

function pick(lo: number, hi: number, type: number): number {
  if (lo === 0 && hi === 0) return -1;
  lvaType = type;
  return lo !== 0 ? ctz32(lo) : 32 + ctz32(hi);
}

/** Square of the least valuable piece of `side` attacking `to` (given occupancy), or -1. Sets lvaType. */
function leastValuableAttacker(
  board: Board,
  to: number,
  side: number,
  occLo: number,
  occHi: number,
): number {
  const base = side * 6;
  const pi = (side ^ 1) * 64 + to;
  let sq = pick(
    PAWN_ATTACKS_LO[pi] & board.bbLo[base + PAWN] & occLo,
    PAWN_ATTACKS_HI[pi] & board.bbHi[base + PAWN] & occHi,
    PAWN,
  );
  if (sq >= 0) return sq;
  sq = pick(
    KNIGHT_ATTACKS_LO[to] & board.bbLo[base + KNIGHT] & occLo,
    KNIGHT_ATTACKS_HI[to] & board.bbHi[base + KNIGHT] & occHi,
    KNIGHT,
  );
  if (sq >= 0) return sq;
  bishopAttacks(to, occLo, occHi, out);
  sq = pick(
    out[0] & board.bbLo[base + BISHOP] & occLo,
    out[1] & board.bbHi[base + BISHOP] & occHi,
    BISHOP,
  );
  if (sq >= 0) return sq;
  rookAttacks(to, occLo, occHi, out);
  sq = pick(
    out[0] & board.bbLo[base + ROOK] & occLo,
    out[1] & board.bbHi[base + ROOK] & occHi,
    ROOK,
  );
  if (sq >= 0) return sq;
  queenAttacks(to, occLo, occHi, out);
  sq = pick(
    out[0] & board.bbLo[base + QUEEN] & occLo,
    out[1] & board.bbHi[base + QUEEN] & occHi,
    QUEEN,
  );
  if (sq >= 0) return sq;
  return pick(
    KING_ATTACKS_LO[to] & board.bbLo[base + KING] & occLo,
    KING_ATTACKS_HI[to] & board.bbHi[base + KING] & occHi,
    KING,
  );
}

export function see(board: Board, move: number): number {
  const from = move & 63;
  const to = (move >> 6) & 63;
  const promo = (move >> 12) & 7;
  const flags = (move >> 15) & 7;
  if (flags === FLAG_CASTLE_K || flags === FLAG_CASTLE_Q) return 0;

  const mover = board.squares[from];
  const us = mover >= 6 ? 1 : 0;
  let occLo = board.occLo & ~squareLo(from);
  let occHi = board.occHi & ~squareHi(from);

  let victim = 0;
  if (flags === FLAG_EP) {
    const captured = us === 0 ? to - 8 : to + 8;
    occLo &= ~squareLo(captured);
    occHi &= ~squareHi(captured);
    victim = SEE_VALUE[PAWN];
  } else {
    const target = board.squares[to];
    if (target !== NO_PIECE) victim = SEE_VALUE[typeOf(target)];
  }

  gain[0] = victim;
  let attackerValue = SEE_VALUE[typeOf(mover)];
  if (promo !== 0) {
    gain[0] += SEE_VALUE[promo] - SEE_VALUE[PAWN];
    attackerValue = SEE_VALUE[promo];
  }

  let side = us ^ 1;
  let d = 0;
  for (;;) {
    d++;
    // Speculative: what the side to recapture would gain by capturing our last attacker.
    gain[d] = attackerValue - gain[d - 1];
    if (Math.max(-gain[d - 1], gain[d]) < 0) break;
    const sq = leastValuableAttacker(board, to, side, occLo, occHi);
    if (sq < 0) break;
    attackerValue = SEE_VALUE[lvaType];
    occLo &= ~squareLo(sq);
    occHi &= ~squareHi(sq);
    side ^= 1;
  }
  while (--d > 0) gain[d - 1] = -Math.max(-gain[d - 1], gain[d]);
  return gain[0];
}
