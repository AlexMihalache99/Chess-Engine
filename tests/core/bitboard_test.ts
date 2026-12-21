import { describe, expect, it } from 'vitest';
import {
  FILE_HI,
  FILE_LO,
  RANK_HI,
  RANK_LO,
  bitboardToString,
  ctz32,
  msb32,
  popcount,
  popcount32,
  squareHi,
  squareLo,
} from '../../src/core/bitboard.js';
import { makeRng } from './../helpers.js';

function naivePopcount(x: number): number {
  let v = x >>> 0;
  let n = 0;
  while (v !== 0) {
    n += v & 1;
    v >>>= 1;
  }
  return n;
}

describe('popcount32', () => {
  it('handles edge values', () => {
    expect(popcount32(0)).toBe(0);
    expect(popcount32(1)).toBe(1);
    expect(popcount32(-1)).toBe(32);
    expect(popcount32(0x80000000 | 0)).toBe(1);
    expect(popcount32(0x55555555)).toBe(16);
  });

  it('matches a naive implementation on random values', () => {
    const rng = makeRng(1);
    for (let i = 0; i < 20000; i++) {
      const x = (rng() * 4294967296) | 0;
      expect(popcount32(x)).toBe(naivePopcount(x));
    }
  });
});

describe('ctz32 / msb32', () => {
  it('handles edge values', () => {
    expect(ctz32(0)).toBe(32);
    expect(ctz32(1)).toBe(0);
    expect(ctz32(0x80000000 | 0)).toBe(31);
    expect(ctz32(0x00010000)).toBe(16);
    expect(ctz32(-1)).toBe(0);
    expect(msb32(0)).toBe(-1);
    expect(msb32(1)).toBe(0);
    expect(msb32(-1)).toBe(31);
    expect(msb32(0x80000000 | 0)).toBe(31);
    expect(msb32(0x00ff0000)).toBe(23);
  });

  it('match naive scans on random values', () => {
    const rng = makeRng(2);
    for (let i = 0; i < 20000; i++) {
      const x = (rng() * 4294967296) | 0;
      if (x === 0) continue;
      let low = 0;
      while (((x >>> low) & 1) === 0) low++;
      let high = 31;
      while (((x >>> high) & 1) === 0) high--;
      expect(ctz32(x)).toBe(low);
      expect(msb32(x)).toBe(high);
    }
  });
});

describe('single-square bitboards', () => {
  it('splits squares across the two halves', () => {
    expect(squareLo(0)).toBe(1);
    expect(squareHi(0)).toBe(0);
    expect(squareLo(31)).toBe(-2147483648);
    expect(squareHi(31)).toBe(0);
    expect(squareLo(32)).toBe(0);
    expect(squareHi(32)).toBe(1);
    expect(squareHi(63)).toBe(-2147483648);
  });

  it('has exactly one bit set for every square', () => {
    for (let sq = 0; sq < 64; sq++) {
      expect(popcount(squareLo(sq), squareHi(sq))).toBe(1);
    }
  });
});

describe('files and ranks', () => {
  it('each has 8 squares and together cover the board', () => {
    let fileLo = 0;
    let fileHi = 0;
    let rankLo = 0;
    let rankHi = 0;
    for (let i = 0; i < 8; i++) {
      expect(popcount(FILE_LO[i], FILE_HI[i])).toBe(8);
      expect(popcount(RANK_LO[i], RANK_HI[i])).toBe(8);
      fileLo |= FILE_LO[i];
      fileHi |= FILE_HI[i];
      rankLo |= RANK_LO[i];
      rankHi |= RANK_HI[i];
    }
    expect(fileLo).toBe(-1);
    expect(fileHi).toBe(-1);
    expect(rankLo).toBe(-1);
    expect(rankHi).toBe(-1);
  });

  it('has the expected values for the a-file and the outer ranks', () => {
    expect(FILE_LO[0]).toBe(0x01010101);
    expect(FILE_HI[0]).toBe(0x01010101);
    expect(RANK_LO[0]).toBe(0xff);
    expect(RANK_HI[0]).toBe(0);
    expect(RANK_LO[7]).toBe(0);
    expect(RANK_HI[7]).toBe(0xff000000 | 0);
  });
});

describe('bitboardToString', () => {
  it('prints rank 8 first and a-file on the left', () => {
    const lo = squareLo(0); // a1
    const hi = squareHi(63); // h8
    expect(bitboardToString(lo, hi)).toBe(
      [
        '.......1',
        '........',
        '........',
        '........',
        '........',
        '........',
        '........',
        '1.......',
      ].join('\n'),
    );
  });
});
