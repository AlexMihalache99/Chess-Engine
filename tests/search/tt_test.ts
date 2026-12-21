import { describe, expect, it } from 'vitest';
import { MATE, mateInMoves, scoreFromTT, scoreToTT } from '../../src/search/score.js';
import { BOUND_EXACT, BOUND_LOWER, BOUND_UPPER, TranspositionTable } from '../../src/search/tt.js';

describe('TranspositionTable', () => {
  it('starts empty and round-trips an entry', () => {
    const tt = new TranspositionTable(1);
    expect(tt.probe(123, 456)).toBe(false);
    tt.store(123, 456, 7, -42, BOUND_LOWER, 999);
    expect(tt.probe(123, 456)).toBe(true);
    expect(tt.score).toBe(-42);
    expect(tt.depth).toBe(7);
    expect(tt.bound).toBe(BOUND_LOWER);
    expect(tt.move).toBe(999);
  });

  it('rejects a different verification key in the same slot', () => {
    const tt = new TranspositionTable(1);
    tt.store(5, 111, 3, 10, BOUND_EXACT, 1);
    expect(tt.probe(5, 222)).toBe(false);
    expect(tt.probe(5, 111)).toBe(true);
  });

  it('allocates a power-of-two number of slots within the budget', () => {
    for (const mb of [1, 2, 3, 16]) {
      const tt = new TranspositionTable(mb);
      expect(tt.entries & (tt.entries - 1)).toBe(0);
      expect(tt.entries * 12).toBeLessThanOrEqual(mb * 1024 * 1024);
      expect(tt.entries * 12 * 2).toBeGreaterThan(mb * 1024 * 1024);
    }
  });

  it('is depth-preferred within one search, and ages out between searches', () => {
    const tt = new TranspositionTable(1);
    tt.store(9, 100, 10, 1, BOUND_EXACT, 11);
    // Different position, same slot, shallower: must NOT replace in the same search.
    tt.store(9, 200, 3, 2, BOUND_EXACT, 22);
    expect(tt.probe(9, 100)).toBe(true);
    expect(tt.probe(9, 200)).toBe(false);
    // Deeper or equal replaces.
    tt.store(9, 300, 10, 3, BOUND_EXACT, 33);
    expect(tt.probe(9, 300)).toBe(true);
    expect(tt.probe(9, 100)).toBe(false);
    // After a new search the old entry is replaceable even by a shallow one.
    tt.newSearch();
    tt.store(9, 400, 1, 4, BOUND_UPPER, 44);
    expect(tt.probe(9, 400)).toBe(true);
    expect(tt.probe(9, 300)).toBe(false);
  });

  it('keeps the old move when the same position is stored again without one', () => {
    const tt = new TranspositionTable(1);
    tt.store(77, 88, 5, 1, BOUND_LOWER, 1234);
    tt.store(77, 88, 6, 2, BOUND_UPPER, 0);
    expect(tt.probe(77, 88)).toBe(true);
    expect(tt.move).toBe(1234);
    expect(tt.depth).toBe(6);
  });

  it('clear() empties the table', () => {
    const tt = new TranspositionTable(1);
    tt.store(1, 2, 3, 4, BOUND_EXACT, 5);
    tt.clear();
    expect(tt.probe(1, 2)).toBe(false);
  });

  it('hashfull grows with the number of stored entries', () => {
    const tt = new TranspositionTable(1);
    expect(tt.hashfull()).toBe(0);
    for (let i = 0; i < 1000; i++) tt.store(i, i + 1, 1, 0, BOUND_EXACT, 0);
    expect(tt.hashfull()).toBe(1000);
  });
});

describe('score conversion', () => {
  it('makes mate scores ply-independent', () => {
    const mateIn5Plies = MATE - 5;
    const stored = scoreToTT(mateIn5Plies, 3);
    expect(stored).toBe(MATE - 2);
    expect(scoreFromTT(stored, 3)).toBe(mateIn5Plies);
    // Retrieved 4 plies deeper in the tree, the mate is 4 plies further away.
    expect(scoreFromTT(stored, 7)).toBe(MATE - 9);
    const mated = -MATE + 4;
    expect(scoreFromTT(scoreToTT(mated, 2), 2)).toBe(mated);
  });

  it('leaves normal scores alone', () => {
    expect(scoreToTT(123, 10)).toBe(123);
    expect(scoreFromTT(-456, 10)).toBe(-456);
  });

  it('converts mate scores to UCI moves', () => {
    expect(mateInMoves(MATE - 1)).toBe(1);
    expect(mateInMoves(MATE - 3)).toBe(2);
    expect(mateInMoves(-MATE + 2)).toBe(-1);
    expect(mateInMoves(-MATE + 4)).toBe(-2);
  });
});
