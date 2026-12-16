import { expect } from 'vitest';
import { squareHi, squareLo } from '../src/core/bitboard.js';
import type { Board } from '../src/core/board.js';
import { NO_PIECE } from '../src/core/types.js';

/** Deterministic PRNG returning floats in [0, 1). */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Ascending list of squares contained in the bitboard (lo, hi). */
export function squaresOf(lo: number, hi: number): number[] {
  const result: number[] = [];
  for (let sq = 0; sq < 64; sq++) {
    const bit = sq < 32 ? (lo >>> sq) & 1 : (hi >>> (sq - 32)) & 1;
    if (bit === 1) result.push(sq);
  }
  return result;
}

const hashScratch = new Int32Array(2);

/**
 * Fast consistency check (no vitest assertions, so it is cheap enough to call after every
 * move of a long random playout). Returns a description of the first problem found, or null.
 * Compares mailbox vs piece/colour/occupancy bitboards and incremental vs recomputed hash.
 */
export function boardProblem(board: Board): string | null {
  const bbLo = new Int32Array(12);
  const bbHi = new Int32Array(12);
  const colLo = new Int32Array(2);
  const colHi = new Int32Array(2);
  let occLo = 0;
  let occHi = 0;
  for (let sq = 0; sq < 64; sq++) {
    const piece = board.squares[sq];
    if (piece === NO_PIECE) continue;
    const color = piece >= 6 ? 1 : 0;
    bbLo[piece] |= squareLo(sq);
    bbHi[piece] |= squareHi(sq);
    colLo[color] |= squareLo(sq);
    colHi[color] |= squareHi(sq);
    occLo |= squareLo(sq);
    occHi |= squareHi(sq);
  }
  for (let p = 0; p < 12; p++) {
    if (bbLo[p] !== board.bbLo[p] || bbHi[p] !== board.bbHi[p]) {
      return `piece bitboard ${p} disagrees with the mailbox`;
    }
  }
  for (let c = 0; c < 2; c++) {
    if (colLo[c] !== board.colorLo[c] || colHi[c] !== board.colorHi[c]) {
      return `colour bitboard ${c} disagrees with the mailbox`;
    }
  }
  if (occLo !== board.occLo || occHi !== board.occHi) return 'occupancy disagrees with the mailbox';
  board.computeHash(hashScratch);
  if (hashScratch[0] !== board.hashLo || hashScratch[1] !== board.hashHi) {
    return 'incremental hash differs from recomputed hash';
  }
  return null;
}

/**
 * Asserts that all redundant board representations agree: mailbox vs piece bitboards vs
 * colour/occupancy bitboards, and incremental hash vs from-scratch hash.
 */
export function assertBoardConsistent(board: Board): void {
  const bbLo = new Int32Array(12);
  const bbHi = new Int32Array(12);
  const colLo = new Int32Array(2);
  const colHi = new Int32Array(2);
  let occLo = 0;
  let occHi = 0;
  for (let sq = 0; sq < 64; sq++) {
    const piece = board.squares[sq];
    if (piece === NO_PIECE) continue;
    const color = piece >= 6 ? 1 : 0;
    bbLo[piece] |= squareLo(sq);
    bbHi[piece] |= squareHi(sq);
    colLo[color] |= squareLo(sq);
    colHi[color] |= squareHi(sq);
    occLo |= squareLo(sq);
    occHi |= squareHi(sq);
  }
  expect(Array.from(board.bbLo)).toEqual(Array.from(bbLo));
  expect(Array.from(board.bbHi)).toEqual(Array.from(bbHi));
  expect(Array.from(board.colorLo)).toEqual(Array.from(colLo));
  expect(Array.from(board.colorHi)).toEqual(Array.from(colHi));
  expect(board.occLo).toBe(occLo);
  expect(board.occHi).toBe(occHi);

  const h = new Int32Array(2);
  board.computeHash(h);
  expect(board.hashLo).toBe(h[0]);
  expect(board.hashHi).toBe(h[1]);
}
