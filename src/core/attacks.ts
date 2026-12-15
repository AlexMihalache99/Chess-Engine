/**
 * Precomputed attack tables and slider attack generation.
 *
 * All tables are Int32Array pairs (…_LO / …_HI) holding the two halves of each bitboard.
 *
 * Sliding pieces use RAY tables + bitscan ("classical approach"):
 *   attacks(dir, sq, occ) = ray[dir][sq] ^ ray[dir][firstBlocker]
 * Directions are indexed so that 0..3 are "positive" (square index increases along the
 * ray, nearest blocker = LOWEST set bit) and 4..7 are "negative" (nearest blocker =
 * HIGHEST set bit):
 *   0 N(+8)  1 NE(+9)  2 E(+1)  3 NW(+7)  |  4 S(-8)  5 SE(-7)  6 W(-1)  7 SW(-9)
 * Rook directions: 0,2,4,6. Bishop directions: 1,3,5,7.
 *
 * Slider functions write their result into a caller-supplied Int32Array(2) (out[0]=lo,
 * out[1]=hi) so no object is allocated per call.
 */

import { ctz32, msb32, squareHi, squareLo } from './bitboard.js';

export const KNIGHT_ATTACKS_LO = new Int32Array(64);
export const KNIGHT_ATTACKS_HI = new Int32Array(64);
export const KING_ATTACKS_LO = new Int32Array(64);
export const KING_ATTACKS_HI = new Int32Array(64);
/** Index: color * 64 + sq. Squares a pawn of `color` standing on `sq` attacks. */
export const PAWN_ATTACKS_LO = new Int32Array(128);
export const PAWN_ATTACKS_HI = new Int32Array(128);
/** Index: dir * 64 + sq. Squares strictly beyond `sq` in direction `dir` to the board edge. */
export const RAY_LO = new Int32Array(512);
export const RAY_HI = new Int32Array(512);
/** Index: a * 64 + b. Squares strictly between a and b if aligned, else 0. */
export const BETWEEN_LO = new Int32Array(4096);
export const BETWEEN_HI = new Int32Array(4096);
/** Index: a * 64 + b. The whole line (edge to edge) through a and b if aligned, else 0. */
export const LINE_LO = new Int32Array(4096);
export const LINE_HI = new Int32Array(4096);

const KNIGHT_DELTAS: ReadonlyArray<readonly [number, number]> = [
  [1, 2],
  [2, 1],
  [2, -1],
  [1, -2],
  [-1, -2],
  [-2, -1],
  [-2, 1],
  [-1, 2],
];
const KING_DELTAS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [1, 1],
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, -1],
  [-1, 0],
  [-1, 1],
];
const WHITE_PAWN_DELTAS: ReadonlyArray<readonly [number, number]> = [
  [-1, 1],
  [1, 1],
];
const BLACK_PAWN_DELTAS: ReadonlyArray<readonly [number, number]> = [
  [-1, -1],
  [1, -1],
];

/** [dFile, dRank] per direction index (see header). */
const DIR_FILE = [0, 1, 1, -1, 0, 1, -1, -1];
const DIR_RANK = [1, 1, 0, 1, -1, -1, 0, -1];
/** Opposite direction index. */
const OPPOSITE = [4, 7, 6, 5, 0, 3, 2, 1];

function fillLeaper(
  deltas: ReadonlyArray<readonly [number, number]>,
  lo: Int32Array,
  hi: Int32Array,
  offset: number,
): void {
  for (let sq = 0; sq < 64; sq++) {
    const f = sq & 7;
    const r = sq >> 3;
    for (const [df, dr] of deltas) {
      const nf = f + df;
      const nr = r + dr;
      if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
      const target = nr * 8 + nf;
      lo[offset + sq] |= squareLo(target);
      hi[offset + sq] |= squareHi(target);
    }
  }
}

function initTables(): void {
  fillLeaper(KNIGHT_DELTAS, KNIGHT_ATTACKS_LO, KNIGHT_ATTACKS_HI, 0);
  fillLeaper(KING_DELTAS, KING_ATTACKS_LO, KING_ATTACKS_HI, 0);
  fillLeaper(WHITE_PAWN_DELTAS, PAWN_ATTACKS_LO, PAWN_ATTACKS_HI, 0);
  fillLeaper(BLACK_PAWN_DELTAS, PAWN_ATTACKS_LO, PAWN_ATTACKS_HI, 64);

  // Rays and BETWEEN: walk outward from every square in every direction.
  for (let d = 0; d < 8; d++) {
    for (let a = 0; a < 64; a++) {
      let f = (a & 7) + DIR_FILE[d];
      let r = (a >> 3) + DIR_RANK[d];
      let accLo = 0;
      let accHi = 0;
      while (f >= 0 && f <= 7 && r >= 0 && r <= 7) {
        const b = r * 8 + f;
        BETWEEN_LO[a * 64 + b] = accLo;
        BETWEEN_HI[a * 64 + b] = accHi;
        accLo |= squareLo(b);
        accHi |= squareHi(b);
        f += DIR_FILE[d];
        r += DIR_RANK[d];
      }
      RAY_LO[d * 64 + a] = accLo;
      RAY_HI[d * 64 + a] = accHi;
    }
  }

  // LINE: needs all rays to exist first.
  for (let d = 0; d < 8; d++) {
    const opp = OPPOSITE[d];
    for (let a = 0; a < 64; a++) {
      const lineLo = RAY_LO[d * 64 + a] | RAY_LO[opp * 64 + a] | squareLo(a);
      const lineHi = RAY_HI[d * 64 + a] | RAY_HI[opp * 64 + a] | squareHi(a);
      let f = (a & 7) + DIR_FILE[d];
      let r = (a >> 3) + DIR_RANK[d];
      while (f >= 0 && f <= 7 && r >= 0 && r <= 7) {
        const b = r * 8 + f;
        LINE_LO[a * 64 + b] = lineLo;
        LINE_HI[a * 64 + b] = lineHi;
        f += DIR_FILE[d];
        r += DIR_RANK[d];
      }
    }
  }
}

initTables();

/** OR the attacks along a positive direction (0..3) into out. */
function addPositiveRay(
  d: number,
  sq: number,
  occLo: number,
  occHi: number,
  out: Int32Array,
): void {
  const i = (d << 6) | sq;
  let lo = RAY_LO[i];
  let hi = RAY_HI[i];
  const blockLo = lo & occLo;
  const blockHi = hi & occHi;
  let blocker = -1;
  if (blockLo !== 0) blocker = ctz32(blockLo);
  else if (blockHi !== 0) blocker = 32 + ctz32(blockHi);
  if (blocker >= 0) {
    const j = (d << 6) | blocker;
    lo ^= RAY_LO[j];
    hi ^= RAY_HI[j];
  }
  out[0] |= lo;
  out[1] |= hi;
}

/** OR the attacks along a negative direction (4..7) into out. */
function addNegativeRay(
  d: number,
  sq: number,
  occLo: number,
  occHi: number,
  out: Int32Array,
): void {
  const i = (d << 6) | sq;
  let lo = RAY_LO[i];
  let hi = RAY_HI[i];
  const blockLo = lo & occLo;
  const blockHi = hi & occHi;
  let blocker = -1;
  if (blockHi !== 0) blocker = 32 + msb32(blockHi);
  else if (blockLo !== 0) blocker = msb32(blockLo);
  if (blocker >= 0) {
    const j = (d << 6) | blocker;
    lo ^= RAY_LO[j];
    hi ^= RAY_HI[j];
  }
  out[0] |= lo;
  out[1] |= hi;
}

function addRook(sq: number, occLo: number, occHi: number, out: Int32Array): void {
  addPositiveRay(0, sq, occLo, occHi, out);
  addPositiveRay(2, sq, occLo, occHi, out);
  addNegativeRay(4, sq, occLo, occHi, out);
  addNegativeRay(6, sq, occLo, occHi, out);
}

function addBishop(sq: number, occLo: number, occHi: number, out: Int32Array): void {
  addPositiveRay(1, sq, occLo, occHi, out);
  addPositiveRay(3, sq, occLo, occHi, out);
  addNegativeRay(5, sq, occLo, occHi, out);
  addNegativeRay(7, sq, occLo, occHi, out);
}

/** Rook attacks from `sq` given occupancy (occLo, occHi). Result in out[0] (lo), out[1] (hi). */
export function rookAttacks(sq: number, occLo: number, occHi: number, out: Int32Array): void {
  out[0] = 0;
  out[1] = 0;
  addRook(sq, occLo, occHi, out);
}

/** Bishop attacks from `sq` given occupancy. Result in out[0] (lo), out[1] (hi). */
export function bishopAttacks(sq: number, occLo: number, occHi: number, out: Int32Array): void {
  out[0] = 0;
  out[1] = 0;
  addBishop(sq, occLo, occHi, out);
}

/** Queen attacks from `sq` given occupancy. Result in out[0] (lo), out[1] (hi). */
export function queenAttacks(sq: number, occLo: number, occHi: number, out: Int32Array): void {
  out[0] = 0;
  out[1] = 0;
  addRook(sq, occLo, occHi, out);
  addBishop(sq, occLo, occHi, out);
}
