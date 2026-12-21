
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  Book,
  BOOK_BINARY_HEADER_SIZE,
  BOOK_BINARY_MAGIC,
  BOOK_BINARY_RECORD_SIZE,
  BOOK_BINARY_VERSION,
  bookKey,
} from '../src/book/book.js';
import { Board } from '../src/core/board.js';
import { moveToUci } from '../src/movegen/move.js';

const directories: string[] = [];

function createDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'joker-converter-test-'));
  directories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function runConverter(input: string, output: string) {
  return spawnSync(
    process.execPath,
    ['--import', 'tsx', resolve('scripts/convert-book.ts'), input, output],
    {
      cwd: process.cwd(),
      encoding: 'utf8',
      timeout: 30_000,
    },
  );
}

function decodeSquare(square: number): string {
  return 'abcdefgh'[square & 7] + (Math.floor(square / 8) + 1);
}

function decodeMove(packed: number): string {
  const from = packed & 63;
  const to = (packed >> 6) & 63;
  const promotion = (packed >> 12) & 7;
  const suffix = ['', 'n', 'b', 'r', 'q'][promotion];

  if (suffix === undefined) {
    throw new Error(`Invalid promotion value: ${promotion}`);
  }

  return `${decodeSquare(from)}${decodeSquare(to)}${suffix}`;
}

function decodeRecords(buffer: Buffer): string[] {
  const entryCount = Number(buffer.readBigUInt64BE(16));
  const records: string[] = [];

  for (let i = 0; i < entryCount; i++) {
    const offset = BOOK_BINARY_HEADER_SIZE + i * BOOK_BINARY_RECORD_SIZE;
    const hi = buffer.readUInt32BE(offset).toString(16).padStart(8, '0');
    const lo = buffer.readUInt32BE(offset + 4).toString(16).padStart(8, '0');
    const move = decodeMove(buffer.readUInt16BE(offset + 8));
    const weight = buffer.readUInt32BE(offset + 10);

    records.push(`${hi}${lo} ${move} ${weight}`);
  }

  return records;
}

describe('convert-book CLI', () => {
  it('preserves positions, moves and weights through binary conversion', () => {
    const directory = createDirectory();
    const input = join(directory, 'book.txt');
    const output = join(directory, 'book.bin');

    const board = new Board();
    board.setFen();
    const startKey = bookKey(board.hashLo, board.hashHi);

    const source = [
      '# Test opening book',
      '',
      `${startKey} d2d4 1`,
      `${startKey} e2e4 3`,
      '',
    ].join('\n');

    writeFileSync(input, source);

    const result = runConverter(input, output);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('Entries:   2');
    expect(result.stdout).toContain('Positions: 1');

    const binary = readFileSync(output);

    expect(binary.toString('ascii', 0, 8)).toBe(BOOK_BINARY_MAGIC);
    expect(binary.readUInt32BE(8)).toBe(BOOK_BINARY_VERSION);
    expect(binary.readUInt32BE(12)).toBe(BOOK_BINARY_RECORD_SIZE);
    expect(Number(binary.readBigUInt64BE(16))).toBe(2);
    expect(binary.readUInt32BE(24)).toBe(1);
    expect(binary.length).toBe(BOOK_BINARY_HEADER_SIZE + 2 * BOOK_BINARY_RECORD_SIZE);

    const expectedRecords = [
      `${startKey} d2d4 1`,
      `${startKey} e2e4 3`,
    ];

    expect(decodeRecords(binary)).toEqual(expectedRecords);

    const book = Book.fromBinaryBuffer(binary);

    expect(book.size).toBe(1);
    expect(moveToUci(book.probe(board, () => 0))).toBe('d2d4');
    expect(moveToUci(book.probe(board, () => 0.99))).toBe('e2e4');
  });

  it('rejects unsorted position keys without leaving an output file', () => {
    const directory = createDirectory();
    const input = join(directory, 'unsorted.txt');
    const output = join(directory, 'book.bin');

    writeFileSync(
      input,
      [
        'a000000000000000 e2e4 1',
        '0000000000000001 d2d4 1',
      ].join('\n'),
    );

    const result = runConverter(input, output);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('position keys are not sorted');
    expect(() => readFileSync(output)).toThrow();
  });

  it('rejects zero weights', () => {
    const directory = createDirectory();
    const input = join(directory, 'invalid.txt');
    const output = join(directory, 'book.bin');

    const board = new Board();
    board.setFen();
    const startKey = bookKey(board.hashLo, board.hashHi);

    writeFileSync(input, `${startKey} e2e4 0\n`);

    const result = runConverter(input, output);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('weight must be a positive uint32');
    expect(() => readFileSync(output)).toThrow();
  });
});
