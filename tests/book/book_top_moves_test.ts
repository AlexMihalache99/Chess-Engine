import { describe, expect, it } from 'vitest';
import { bookKey } from '../../src/book/book.js';
import { buildBookText } from '../../src/book/builder.js';
import { extractGames } from '../../src/book/pgn.js';
import { Board } from '../../src/core/board.js';

function boardOf(fen?: string): Board {
  const board = new Board();
  board.setFen(fen);
  return board;
}

/** One game per line of movetext; all distinct, so none is dropped as a duplicate. */
function gamesFrom(movetexts: readonly string[]) {
  return extractGames(movetexts.map((m) => `[Result "*"]\n\n${m} *\n`).join('\n'));
}

const FIRST_MOVES = gamesFrom([
  '1. e4 e5',
  '1. e4 c5',
  '1. e4 e6',
  '1. d4 d5',
  '1. d4 Nf6',
  '1. c4 e5',
  '1. Nf3 d5',
]);

const start = boardOf();
const startKey = bookKey(start.hashLo, start.hashHi);
const afterE4 = boardOf('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1');
const afterE4Key = bookKey(afterE4.hashLo, afterE4.hashHi);

describe('buildBookText maxMoves', () => {
  it('keeps every move when maxMoves is omitted or 0', () => {
    for (const maxMoves of [undefined, 0]) {
      const built = buildBookText(FIRST_MOVES, {
        maxPly: 1,
        minCount: 1,
        winnersOnly: false,
        maxMoves,
      });
      expect(built.stats).toMatchObject({ positions: 1, entries: 4, trimmedEntries: 0 });
      expect(built.text).toContain(`${startKey} e2e4 3`);
      expect(built.text).toContain(`${startKey} d2d4 2`);
      expect(built.text).toContain(`${startKey} c2c4 1`);
      expect(built.text).toContain(`${startKey} g1f3 1`);
    }
  });

  it('keeps only the most frequent moves of each position', () => {
    const built = buildBookText(FIRST_MOVES, {
      maxPly: 1,
      minCount: 1,
      winnersOnly: false,
      maxMoves: 2,
    });
    expect(built.stats).toMatchObject({ positions: 1, entries: 2, trimmedEntries: 2 });
    expect(built.text).toContain(`${startKey} e2e4 3`);
    expect(built.text).toContain(`${startKey} d2d4 2`);
    expect(built.text).not.toContain('c2c4');
    expect(built.text).not.toContain('g1f3');
  });

  it('breaks ties by move text so the book is deterministic', () => {
    const built = buildBookText(FIRST_MOVES, {
      maxPly: 1,
      minCount: 1,
      winnersOnly: false,
      maxMoves: 3,
    });
    expect(built.text).toContain(`${startKey} c2c4 1`); // c2c4 sorts before g1f3
    expect(built.text).not.toContain('g1f3');
    expect(built.stats.trimmedEntries).toBe(1);
  });

  it('applies minCount before trimming', () => {
    const built = buildBookText(FIRST_MOVES, {
      maxPly: 1,
      minCount: 2,
      winnersOnly: false,
      maxMoves: 3,
    });
    expect(built.stats).toMatchObject({ entries: 2, trimmedEntries: 0 });
    expect(built.text).not.toContain('c2c4');
  });

  it('trims every position independently', () => {
    const built = buildBookText(FIRST_MOVES, {
      maxPly: 2,
      minCount: 1,
      winnersOnly: false,
      maxMoves: 1,
    });
    // Start position: e4. After 1.e4 there are three replies seen once each: c7c5 sorts first.
    expect(built.text).toContain(`${startKey} e2e4 3`);
    expect(built.text).toContain(`${afterE4Key} c7c5 1`);
    expect(built.text).not.toContain(`${afterE4Key} e7e5`);
    expect(built.text).not.toContain(`${afterE4Key} e7e6`);
  });

  it('records the limit in the header comment', () => {
    const limited = buildBookText(FIRST_MOVES, {
      maxPly: 1,
      minCount: 1,
      winnersOnly: false,
      maxMoves: 4,
    });
    expect(limited.text).toContain('maxMoves=4');
    const unlimited = buildBookText(FIRST_MOVES, { maxPly: 1, minCount: 1, winnersOnly: false });
    expect(unlimited.text).toContain('maxMoves=all');
  });

  it('rejects invalid limits', () => {
    for (const maxMoves of [-1, 1.5, Number.NaN]) {
      expect(() =>
        buildBookText(FIRST_MOVES, { maxPly: 1, minCount: 1, winnersOnly: false, maxMoves }),
      ).toThrow(RangeError);
    }
  });
});
