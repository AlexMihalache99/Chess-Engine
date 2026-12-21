
import { readFileSync } from 'node:fs';
import { Board } from '../src/core/board.js';
import { START_FEN } from '../src/core/fen.js';
import { makeMove } from '../src/movegen/make.js';
import { encodeMove, moveToUci } from '../src/movegen/move.js';
import { parseMove } from '../src/movegen/notation.js';
import {
  BOOK_BINARY_HEADER_SIZE,
  BOOK_BINARY_RECORD_SIZE,
  Book,
} from '../src/book/book.js';

const args = process.argv.slice(2);

const file = args[0]?.endsWith('.bin')
  ? args.shift()!
  : 'src/book/book.bin';

const moves = args;

const buffer = readFileSync(file);
const book = Book.fromBinaryBuffer(buffer);

const board = new Board();
board.setFen(START_FEN);

for (const uci of moves) {
  const move = parseMove(board, uci);

  if (move === 0) {
    console.error(`Illegal move: ${uci}`);
    process.exit(1);
  }

  makeMove(board, move);
}

const targetHi = board.hashHi >>> 0;
const targetLo = board.hashLo >>> 0;

const entryCount = Number(buffer.readBigUInt64BE(16));

function compareHash(
  aHi: number,
  aLo: number,
  bHi: number,
  bLo: number,
): number {
  if (aHi !== bHi) return aHi < bHi ? -1 : 1;
  if (aLo !== bLo) return aLo < bLo ? -1 : 1;
  return 0;
}

// Binary search for the first matching position.
let low = 0;
let high = entryCount;

while (low < high) {
  const mid = low + Math.floor((high - low) / 2);
  const offset = BOOK_BINARY_HEADER_SIZE + mid * BOOK_BINARY_RECORD_SIZE;

  const hi = buffer.readUInt32BE(offset);
  const lo = buffer.readUInt32BE(offset + 4);

  if (compareHash(hi, lo, targetHi, targetLo) < 0) {
    low = mid + 1;
  } else {
    high = mid;
  }
}

const entries: Array<{ move: string; raw: number; effective: number }> = [];

for (let i = low; i < entryCount; i++) {
  const offset = BOOK_BINARY_HEADER_SIZE + i * BOOK_BINARY_RECORD_SIZE;

  const hi = buffer.readUInt32BE(offset);
  const lo = buffer.readUInt32BE(offset + 4);

  if (hi !== targetHi || lo !== targetLo) break;

  const packed = buffer.readUInt16BE(offset + 8);
  const from = packed & 63;
  const to = (packed >> 6) & 63;
  const promo = (packed >> 12) & 7;

  const uci = moveToUci(encodeMove(from, to, promo, 0));
  const move = parseMove(board, uci);

  if (move === 0) {
    console.warn(`Skipping illegal book move: ${uci}`);
    continue;
  }

  const raw = buffer.readUInt32BE(offset + 10);

  entries.push({
    move: uci,
    raw,
    effective: Math.sqrt(raw),
  });
}

console.log('\nPosition:', board.getFen());
console.log('Played moves:', moves.length ? moves.join(' ') : '(starting position)');
console.log('Book positions:', book.size);

if (entries.length === 0) {
  console.log('\nPOSITION NOT FOUND IN BOOK');
  process.exit(0);
}

const totalRaw = entries.reduce((sum, entry) => sum + entry.raw, 0);
const totalEffective = entries.reduce((sum, entry) => sum + entry.effective, 0);

entries.sort((a, b) => b.effective - a.effective);

console.log('\nMove distribution:');
console.log(
  'MOVE'.padEnd(10) +
  'RAW WEIGHT'.padStart(14) +
  'RAW %'.padStart(12) +
  'EFFECTIVE %'.padStart(15),
);

console.log('-'.repeat(51));

for (const entry of entries) {
  const rawPercent = (entry.raw / totalRaw) * 100;
  const effectivePercent = (entry.effective / totalEffective) * 100;

  console.log(
    entry.move.padEnd(10) +
    entry.raw.toLocaleString('en-US').padStart(14) +
    `${rawPercent.toFixed(2)}%`.padStart(12) +
    `${effectivePercent.toFixed(2)}%`.padStart(15),
  );
}

console.log('-'.repeat(51));
console.log(`Total candidate moves: ${entries.length}`);
console.log(`Total raw weight: ${totalRaw.toLocaleString('en-US')}`);