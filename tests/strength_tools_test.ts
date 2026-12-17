import { describe, expect, it } from 'vitest';
import { Board } from '../src/core/board.js';
import { WHITE } from '../src/core/types.js';
import { MoveList } from '../src/movegen/move.js';
import { generateMoves } from '../src/movegen/movegen.js';
import { erf, estimateElo, ratingFromAnchor } from '../scripts/lib/elo.js';
import { generateOpenings } from '../scripts/lib/openings.js';
import { scoreFromPgn } from '../scripts/lib/pgnscore.js';

describe('erf', () => {
  it('matches known values', () => {
    expect(erf(0)).toBeCloseTo(0, 6);
    expect(erf(1)).toBeCloseTo(0.8427, 4);
    expect(erf(-1)).toBeCloseTo(-0.8427, 4);
    expect(erf(5)).toBeCloseTo(1, 6);
  });
});

describe('estimateElo', () => {
  it('equal results are 0 Elo with 50% LOS', () => {
    const e = estimateElo({ wins: 100, draws: 0, losses: 100 });
    expect(e.elo).toBeCloseTo(0, 9);
    expect(e.score).toBe(0.5);
    expect(e.los).toBeCloseTo(0.5, 9);
  });

  it('a 75% score is about +190.8 Elo', () => {
    const e = estimateElo({ wins: 75, draws: 0, losses: 25 });
    expect(e.score).toBe(0.75);
    expect(e.elo).toBeCloseTo(190.85, 1);
  });

  it('draws only: 0 Elo and no uncertainty', () => {
    const e = estimateElo({ wins: 0, draws: 100, losses: 0 });
    expect(e.elo).toBeCloseTo(0, 9);
    expect(e.errorElo95).toBe(0);
    expect(e.los).toBe(0.5);
  });

  it('error bar for 50/100/50 is about +/-34 Elo', () => {
    const e = estimateElo({ wins: 50, draws: 100, losses: 50 });
    expect(e.errorElo95).toBeGreaterThan(33.5);
    expect(e.errorElo95).toBeLessThan(35);
  });

  it('more games shrink the error bar', () => {
    const small = estimateElo({ wins: 50, draws: 100, losses: 50 });
    const large = estimateElo({ wins: 500, draws: 1000, losses: 500 });
    expect(large.errorElo95).toBeLessThan(small.errorElo95 / 2);
  });

  it('LOS follows the win/loss balance', () => {
    expect(estimateElo({ wins: 60, draws: 0, losses: 40 }).los).toBeCloseTo(0.977, 2);
    expect(estimateElo({ wins: 40, draws: 0, losses: 60 }).los).toBeCloseTo(0.023, 2);
  });

  it('a clean sweep is infinite Elo with an infinite error bar', () => {
    const e = estimateElo({ wins: 10, draws: 0, losses: 0 });
    expect(e.elo).toBe(Infinity);
    expect(e.errorElo95).toBe(Infinity);
  });

  it('rejects empty and invalid results', () => {
    expect(() => estimateElo({ wins: 0, draws: 0, losses: 0 })).toThrow(RangeError);
    expect(() => estimateElo({ wins: -1, draws: 2, losses: 0 })).toThrow(RangeError);
    expect(() => estimateElo({ wins: Number.NaN, draws: 2, losses: 0 })).toThrow(RangeError);
  });
});

describe('ratingFromAnchor', () => {
  it('adds the Elo difference to the anchor rating', () => {
    const r = ratingFromAnchor({ wins: 75, draws: 0, losses: 25 }, 1800);
    expect(r.rating).toBeCloseTo(1990.85, 1);
  });

  it('combines the anchor uncertainty with the match error', () => {
    const base = ratingFromAnchor({ wins: 50, draws: 100, losses: 50 }, 1800);
    const withAnchorError = ratingFromAnchor({ wins: 50, draws: 100, losses: 50 }, 1800, 30);
    expect(withAnchorError.error).toBeGreaterThan(base.error);
    expect(withAnchorError.error).toBeCloseTo(Math.hypot(base.error, 30), 9);
  });
});

describe('scoreFromPgn', () => {
  const game = (white: string, black: string, result: string): string[] => [
    '[Event "test"]',
    `[White "${white}"]`,
    `[Black "${black}"]`,
    `[Result "${result}"]`,
    '',
    `1. e4 ${result}`,
    '',
  ];
  const pgn = [
    ...game('new', 'base', '1-0'),
    ...game('base', 'new', '1-0'),
    ...game('new', 'base', '1/2-1/2'),
    ...game('base', 'new', '*'),
    ...game('a', 'b', '1-0'),
    ...game('new', 'base', '0-1'),
    ...game('base', 'new', '0-1'),
  ].join('\n');

  it('counts wins, draws, losses and unfinished games for one engine', () => {
    expect(scoreFromPgn(pgn, 'new')).toEqual({ wins: 2, draws: 1, losses: 2, unfinished: 1 });
  });

  it('is symmetric for the opponent', () => {
    expect(scoreFromPgn(pgn, 'base')).toEqual({ wins: 2, draws: 1, losses: 2, unfinished: 1 });
  });

  it('ignores unknown engines and text without games', () => {
    expect(scoreFromPgn(pgn, 'nobody')).toEqual({ wins: 0, draws: 0, losses: 0, unfinished: 0 });
    expect(scoreFromPgn('no games here', 'new')).toEqual({
      wins: 0,
      draws: 0,
      losses: 0,
      unfinished: 0,
    });
  });
});

describe('generateOpenings', () => {
  const options = { count: 8, plies: 8, maxEvalCp: 150, depth: 3, seed: 1 };

  it('produces distinct, legal, quiet positions with White to move', () => {
    const { fens } = generateOpenings(options);
    expect(fens).toHaveLength(8);
    expect(new Set(fens).size).toBe(8);
    for (const fen of fens) {
      const board = new Board();
      board.setFen(fen);
      expect(board.sideToMove).toBe(WHITE);
      expect(board.inCheck()).toBe(false);
      const list = new MoveList();
      generateMoves(board, list);
      expect(list.count).toBeGreaterThan(0);
    }
  });

  it('plays the requested number of plies', () => {
    const { fens } = generateOpenings({ ...options, count: 3, plies: 6 });
    expect(fens).toHaveLength(3);
    for (const fen of fens) expect(fen.endsWith(' 4')).toBe(true); // 6 plies -> fullmove 4
  });

  it('is deterministic for a seed and varies between seeds', () => {
    const a = generateOpenings(options).fens;
    const b = generateOpenings(options).fens;
    const c = generateOpenings({ ...options, seed: 2 }).fens;
    expect(b).toEqual(a);
    expect(c).not.toEqual(a);
  });

  it('stops after maxAttempts instead of looping forever', () => {
    const { fens, attempts } = generateOpenings({
      ...options,
      count: 50,
      maxEvalCp: 0,
      maxAttempts: 25,
    });
    expect(attempts).toBeLessThanOrEqual(25);
    expect(fens.length).toBeLessThan(50);
  });
});
