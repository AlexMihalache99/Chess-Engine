
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Board } from '../src/core/board.js';
import { bookKey } from '../src/book/book.js';

const directories: string[] = [];

function createDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'joker-builder-test-'));
  directories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function runBuilder(args: string[]) {
  return spawnSync(
    process.execPath,
    ['--import', 'tsx', resolve('scripts/build-book.ts'), ...args],
    {
      cwd: process.cwd(),
      encoding: 'utf8',
      timeout: 30_000,
    },
  );
}

const practicalPgn = [
  '[Event "Practical"]',
  '[Result "*"]',
  '',
  '1. e4 e5 *',
  '',
].join('\n');

const referencePgn = [
  '[Event "Reference"]',
  '[Result "*"]',
  '',
  '1. d4 d5 *',
  '',
].join('\n');

describe('build-book CLI', () => {
  it('builds a hybrid book with the configured source weighting', () => {
    const directory = createDirectory();
    const practical = join(directory, 'practical.pgn');
    const reference = join(directory, 'reference.pgn');
    const output = join(directory, 'book.txt');

    writeFileSync(practical, practicalPgn);
    writeFileSync(reference, referencePgn);

    const result = runBuilder([
      output,
      '--max-ply', '1',
      '--min-count', '1',
      '--practical-weight', '80',
      '--reference-weight', '20',
      '--practical', practical,
      '--reference', reference,
    ]);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('games read:        2');
    expect(result.stdout).toContain('practical games:   1');
    expect(result.stdout).toContain('reference games:   1');
    expect(result.stdout).toContain('book positions:    1');
    expect(result.stdout).toContain('book entries:      2');

    const board = new Board();
    board.setFen();
    const startKey = bookKey(board.hashLo, board.hashHi);

    const lines = readFileSync(output, 'utf8')
      .split(/\r?\n/)
      .filter((line) => line !== '' && !line.startsWith('#'));

    expect(lines).toEqual([
      `${startKey} e2e4 800000`,
      `${startKey} d2d4 200000`,
    ]);
  });

  it('rejects a build without both source files', () => {
    const directory = createDirectory();
    const practical = join(directory, 'practical.pgn');
    const output = join(directory, 'book.txt');

    writeFileSync(practical, practicalPgn);

    const result = runBuilder([
      output,
      '--practical', practical,
    ]);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Specify both --reference and --practical');
  });

  it('does not overwrite an input PGN with the output', () => {
    const directory = createDirectory();
    const practical = join(directory, 'practical.pgn');
    const reference = join(directory, 'reference.pgn');

    writeFileSync(practical, practicalPgn);
    writeFileSync(reference, referencePgn);

    const result = runBuilder([
      practical,
      '--practical', practical,
      '--reference', reference,
    ]);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('output file must be different');
    expect(readFileSync(practical, 'utf8')).toBe(practicalPgn);
  });
});
