/**
 * Bitboard utilities.
 *
 * A 64-bit set of squares is represented as TWO signed 32-bit integers:
 *   lo = squares 0..31 (a1..h4), hi = squares 32..63 (a5..h8).
 * Bit (sq & 31) of the corresponding half is set when the square is in the set.
 *
 * Why not BigInt: BigInt heap-allocates and is roughly 10-50x slower than Int32 ops.
 * Why signed: JS bitwise operators produce signed 32-bit results; keeping values signed
 * everywhere means we never pay for `>>> 0` conversions. 1 << 31 is simply -2147483648.
 *
 * Iteration idiom (no allocation):
 *   while (lo !== 0) { const sq = ctz32(lo); lo &= lo - 1; ... }
 *   while (hi !== 0) { const sq = 32 + ctz32(hi); hi &= hi - 1; ... }
 */

/** Low half of the single-square bitboard for `sq` (0 if the square is in the high half). */
export function squareLo(sq: number): number {
  return sq < 32 ? 1 << sq : 0;
}

/** High half of the single-square bitboard for `sq` (0 if the square is in the low half). */
export function squareHi(sq: number): number {
  return sq >= 32 ? 1 << (sq - 32) : 0;
}

/** Number of set bits in a 32-bit value. */
export function popcount32(x: number): number {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return Math.imul(x, 0x01010101) >>> 24;
}

/** Number of set bits in the 64-bit set (lo, hi). */
export function popcount(lo: number, hi: number): number {
  return popcount32(lo) + popcount32(hi);
}

/** Index of the least significant set bit (0..31), or 32 if x === 0. */
export function ctz32(x: number): number {
  return x === 0 ? 32 : 31 - Math.clz32(x & -x);
}

/** Index of the most significant set bit (0..31), or -1 if x === 0. */
export function msb32(x: number): number {
  return 31 - Math.clz32(x);
}

/** FILE_LO/HI[f]: all squares of file f (0 = a-file). */
export const FILE_LO = new Int32Array(8);
export const FILE_HI = new Int32Array(8);
/** RANK_LO/HI[r]: all squares of rank r (0 = first rank). */
export const RANK_LO = new Int32Array(8);
export const RANK_HI = new Int32Array(8);

for (let sq = 0; sq < 64; sq++) {
  const f = sq & 7;
  const r = sq >> 3;
  FILE_LO[f] |= squareLo(sq);
  FILE_HI[f] |= squareHi(sq);
  RANK_LO[r] |= squareLo(sq);
  RANK_HI[r] |= squareHi(sq);
}

/** Debug helper: 8 lines (rank 8 first), '1' for a set square, '.' otherwise. */
export function bitboardToString(lo: number, hi: number): string {
  const lines: string[] = [];
  for (let rank = 7; rank >= 0; rank--) {
    let line = '';
    for (let file = 0; file < 8; file++) {
      const sq = rank * 8 + file;
      const bit = sq < 32 ? (lo >>> sq) & 1 : (hi >>> (sq - 32)) & 1;
      line += bit === 1 ? '1' : '.';
    }
    lines.push(line);
  }
  return lines.join('\n');
}
