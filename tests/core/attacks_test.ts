import { describe, expect, it } from 'vitest';
import {
  BETWEEN_HI,
  BETWEEN_LO,
  KING_ATTACKS_HI,
  KING_ATTACKS_LO,
  KNIGHT_ATTACKS_HI,
  KNIGHT_ATTACKS_LO,
  LINE_HI,
  LINE_LO,
  PAWN_ATTACKS_HI,
  PAWN_ATTACKS_LO,
  bishopAttacks,
  queenAttacks,
  rookAttacks,
} from '../../src/core/attacks.js';
import { popcount, squareHi, squareLo } from '../../src/core/bitboard.js';
import { BLACK, WHITE, parseSquare } from '../../src/core/types.js';
import { makeRng, squaresOf } from './../helpers.js';

const sq = (name: string): number => parseSquare(name);
const sqs = (...names: string[]): number[] => names.map(sq).sort((a, b) => a - b);

const ROOK_DIRS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];
const BISHOP_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
];

/** Reference implementation: walk each direction square by square. */
function naiveSlide(
  from: number,
  occ: ReadonlySet<number>,
  dirs: ReadonlyArray<readonly [number, number]>,
): number[] {
  const result: number[] = [];
  for (const [df, dr] of dirs) {
    let f = (from & 7) + df;
    let r = (from >> 3) + dr;
    while (f >= 0 && f <= 7 && r >= 0 && r <= 7) {
      const s = r * 8 + f;
      result.push(s);
      if (occ.has(s)) break;
      f += df;
      r += dr;
    }
  }
  return result.sort((a, b) => a - b);
}

const out = new Int32Array(2);

function occupancyOf(occ: ReadonlySet<number>): [number, number] {
  let lo = 0;
  let hi = 0;
  for (const s of occ) {
    lo |= squareLo(s);
    hi |= squareHi(s);
  }
  return [lo, hi];
}

describe('leaper tables', () => {
  const knight = (name: string): number[] =>
    squaresOf(KNIGHT_ATTACKS_LO[sq(name)], KNIGHT_ATTACKS_HI[sq(name)]);
  const king = (name: string): number[] =>
    squaresOf(KING_ATTACKS_LO[sq(name)], KING_ATTACKS_HI[sq(name)]);

  it('knight attack counts', () => {
    expect(knight('a1')).toHaveLength(2);
    expect(knight('h8')).toHaveLength(2);
    expect(knight('b1')).toHaveLength(3);
    expect(knight('a4')).toHaveLength(4);
    expect(knight('d4')).toHaveLength(8);
  });

  it('knight targets from g1', () => {
    expect(knight('g1')).toEqual(sqs('e2', 'f3', 'h3'));
  });

  it('king attack counts', () => {
    expect(king('a1')).toHaveLength(3);
    expect(king('e1')).toHaveLength(5);
    expect(king('d4')).toHaveLength(8);
    expect(king('e1')).toEqual(sqs('d1', 'f1', 'd2', 'e2', 'f2'));
  });

  it('pawn attacks respect colour and board edges', () => {
    const pawn = (color: number, name: string): number[] =>
      squaresOf(PAWN_ATTACKS_LO[color * 64 + sq(name)], PAWN_ATTACKS_HI[color * 64 + sq(name)]);
    expect(pawn(WHITE, 'e4')).toEqual(sqs('d5', 'f5'));
    expect(pawn(WHITE, 'a2')).toEqual(sqs('b3'));
    expect(pawn(WHITE, 'h2')).toEqual(sqs('g3'));
    expect(pawn(BLACK, 'e5')).toEqual(sqs('d4', 'f4'));
    expect(pawn(BLACK, 'a7')).toEqual(sqs('b6'));
    expect(pawn(WHITE, 'e8')).toEqual([]);
    expect(pawn(BLACK, 'e1')).toEqual([]);
  });
});

describe('slider attacks', () => {
  it('empty-board attack counts', () => {
    for (let s = 0; s < 64; s++) {
      rookAttacks(s, 0, 0, out);
      expect(popcount(out[0], out[1])).toBe(14);
    }
    bishopAttacks(sq('d4'), 0, 0, out);
    expect(popcount(out[0], out[1])).toBe(13);
    bishopAttacks(sq('a1'), 0, 0, out);
    expect(popcount(out[0], out[1])).toBe(7);
    queenAttacks(sq('d4'), 0, 0, out);
    expect(popcount(out[0], out[1])).toBe(27);
  });

  it('stops at the first blocker and includes it (rook)', () => {
    const [lo, hi] = occupancyOf(new Set([sq('a4'), sq('d1'), sq('a6'), sq('g1')]));
    rookAttacks(sq('a1'), lo, hi, out);
    expect(squaresOf(out[0], out[1])).toEqual(sqs('a2', 'a3', 'a4', 'b1', 'c1', 'd1'));
  });

  it('stops at the first blocker and includes it (bishop)', () => {
    const [lo, hi] = occupancyOf(new Set([sq('e3'), sq('g5')]));
    bishopAttacks(sq('c1'), lo, hi, out);
    expect(squaresOf(out[0], out[1])).toEqual(sqs('d2', 'e3', 'b2', 'a3'));
  });

  it('works across the 32-bit half boundary in both directions', () => {
    // d4 (27, low half) looking north hits a blocker on d6 (43, high half).
    const [lo, hi] = occupancyOf(new Set([sq('d6'), sq('d2')]));
    rookAttacks(sq('d4'), lo, hi, out);
    const result = squaresOf(out[0], out[1]);
    expect(result).toContain(sq('d5'));
    expect(result).toContain(sq('d6'));
    expect(result).not.toContain(sq('d7'));
    expect(result).toContain(sq('d2'));
    expect(result).not.toContain(sq('d1'));
    // d6 looking south hits d4 blocker.
    const [lo2, hi2] = occupancyOf(new Set([sq('d4'), sq('d8')]));
    rookAttacks(sq('d6'), lo2, hi2, out);
    const result2 = squaresOf(out[0], out[1]);
    expect(result2).toContain(sq('d4'));
    expect(result2).not.toContain(sq('d3'));
    expect(result2).toContain(sq('d8'));
  });

  it('matches a naive reference on random occupancies for every square', () => {
    const rng = makeRng(42);
    for (let trial = 0; trial < 300; trial++) {
      const density = 0.1 + rng() * 0.5;
      const occ = new Set<number>();
      for (let s = 0; s < 64; s++) if (rng() < density) occ.add(s);
      const [lo, hi] = occupancyOf(occ);
      for (let s = 0; s < 64; s++) {
        rookAttacks(s, lo, hi, out);
        expect(squaresOf(out[0], out[1])).toEqual(naiveSlide(s, occ, ROOK_DIRS));
        bishopAttacks(s, lo, hi, out);
        expect(squaresOf(out[0], out[1])).toEqual(naiveSlide(s, occ, BISHOP_DIRS));
        queenAttacks(s, lo, hi, out);
        expect(squaresOf(out[0], out[1])).toEqual(
          naiveSlide(s, occ, [...ROOK_DIRS, ...BISHOP_DIRS]),
        );
      }
    }
  });
});

describe('BETWEEN and LINE tables', () => {
  const between = (a: string, b: string): number[] =>
    squaresOf(BETWEEN_LO[sq(a) * 64 + sq(b)], BETWEEN_HI[sq(a) * 64 + sq(b)]);
  const line = (a: string, b: string): number[] =>
    squaresOf(LINE_LO[sq(a) * 64 + sq(b)], LINE_HI[sq(a) * 64 + sq(b)]);

  it('between: known cases', () => {
    expect(between('a1', 'h8')).toEqual(sqs('b2', 'c3', 'd4', 'e5', 'f6', 'g7'));
    expect(between('e1', 'e8')).toEqual(sqs('e2', 'e3', 'e4', 'e5', 'e6', 'e7'));
    expect(between('h1', 'a1')).toEqual(sqs('b1', 'c1', 'd1', 'e1', 'f1', 'g1'));
    expect(between('a1', 'a2')).toEqual([]);
    expect(between('a1', 'b3')).toEqual([]);
    expect(between('d4', 'd4')).toEqual([]);
  });

  it('line: known cases', () => {
    expect(line('a1', 'h8')).toEqual(sqs('a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7', 'h8'));
    expect(line('c3', 'e5')).toEqual(line('a1', 'h8'));
    expect(line('d1', 'd8')).toHaveLength(8);
    expect(line('a1', 'b3')).toEqual([]);
  });

  it('is symmetric and geometrically consistent for all 64*64 pairs', () => {
    for (let a = 0; a < 64; a++) {
      for (let b = 0; b < 64; b++) {
        if (a === b) continue;
        const df = Math.abs((a & 7) - (b & 7));
        const dr = Math.abs((a >> 3) - (b >> 3));
        const aligned = df === 0 || dr === 0 || df === dr;
        const i = a * 64 + b;
        const j = b * 64 + a;
        expect(BETWEEN_LO[i]).toBe(BETWEEN_LO[j]);
        expect(BETWEEN_HI[i]).toBe(BETWEEN_HI[j]);
        expect(LINE_LO[i]).toBe(LINE_LO[j]);
        expect(LINE_HI[i]).toBe(LINE_HI[j]);
        if (aligned) {
          expect(popcount(BETWEEN_LO[i], BETWEEN_HI[i])).toBe(Math.max(df, dr) - 1);
          const lineSquares = squaresOf(LINE_LO[i], LINE_HI[i]);
          expect(lineSquares).toContain(a);
          expect(lineSquares).toContain(b);
          for (const s of squaresOf(BETWEEN_LO[i], BETWEEN_HI[i])) {
            expect(lineSquares).toContain(s);
          }
        } else {
          expect(BETWEEN_LO[i]).toBe(0);
          expect(BETWEEN_HI[i]).toBe(0);
          expect(LINE_LO[i]).toBe(0);
          expect(LINE_HI[i]).toBe(0);
        }
      }
    }
  });
});
