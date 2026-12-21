import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildBookText, createBookBuilder } from '../../src/book/builder.js';
import { extractGames, readGames } from '../../src/book/pgn.js';

const PGN = [
  '[Event "Test"]',
  '[Result "1-0"]',
  '',
  '1. e4 e5 2. Nf3 {a comment} Nc6 3. Bb5 (3. Bc4 Bc5) a6 $1 4. Ba4 Nf6 1-0',
  '',
  '[Event "Test2"]',
  '[Result "0-1"]',
  '',
  '1. e4 c5 2. Nf3 d6 0-1',
  '',
].join('\n');

async function collectGames(filePath: string) {
  const games = [];

  for await (const game of readGames(filePath)) {
    games.push(game);
  }

  return games;
}

describe('streaming PGN reader', () => {
  it('produces the same games as extractGames', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'jokerassassin-book-'));
    const filePath = join(directory, 'test.pgn');

    try {
      writeFileSync(filePath, PGN, 'utf8');

      const streamed = await collectGames(filePath);
      const inMemory = extractGames(PGN);

      expect(streamed).toEqual(inMemory);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('produces the same book as the in-memory builder', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'jokerassassin-book-'));
    const filePath = join(directory, 'test.pgn');

    try {
      writeFileSync(filePath, PGN, 'utf8');

      const options = {
        maxPly: 8,
        minCount: 1,
        winnersOnly: false,
      };

      const builder = createBookBuilder(options);

      for await (const game of readGames(filePath)) {
        builder.addGame(game);
      }

      const streamed = builder.finish();
      const inMemory = buildBookText(extractGames(PGN), options);

      expect(streamed.text).toBe(inMemory.text);
      expect(streamed.stats).toEqual(inMemory.stats);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
