import type { Board } from '../core/board.js';
import { parseMove } from '../movegen/notation.js';
import { encodeMove, moveToUci } from '../movegen/move.js';

export interface BookEntry {
  move: string;
  weight: number;
}

export const BOOK_BINARY_MAGIC = 'JOKERBK1';
export const BOOK_BINARY_VERSION = 1;
export const BOOK_BINARY_HEADER_SIZE = 32;
export const BOOK_BINARY_RECORD_SIZE = 14;

/** 16 lowercase hex digits: hashHi then hashLo. */
export function bookKey(hashLo: number, hashHi: number): string {
  return (
    (hashHi >>> 0).toString(16).padStart(8, '0') + (hashLo >>> 0).toString(16).padStart(8, '0')
  );
}

const LINE_PATTERN = /^([0-9a-f]{16})\s+([a-h][1-8][a-h][1-8][qrbn]?)\s+(\d+)$/;

function compareHash(aHi: number, aLo: number, bHi: number, bLo: number): number {
  if (aHi !== bHi) return aHi < bHi ? -1 : 1;
  if (aLo !== bLo) return aLo < bLo ? -1 : 1;
  return 0;
}

function readHash(buffer: Buffer, offset: number): [number, number] {
  return [buffer.readUInt32BE(offset), buffer.readUInt32BE(offset + 4)];
}

export class Book {
  private readonly entries = new Map<string, BookEntry[]>();
  private binary: Buffer | null = null;
  private binaryEntryCount = 0;
  private binaryPositionCount = 0;

  /** Number of distinct positions in the book. */
  /** Number of distinct positions in the book. */
  get size(): number {
    if (this.binary !== null) {
      return this.binaryPositionCount;
    }

    return this.entries.size;
  }

  /** Parses the existing human-readable text format. */
  static fromText(text: string): Book {
    const book = new Book();
    const lines = text.split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line === '' || line.startsWith('#')) continue;

      const match = LINE_PATTERN.exec(line);
      if (match === null) {
        throw new Error(
          `book line ${i + 1}: expected "<16 hex digits> <uci move> <weight>", got "${line}"`,
        );
      }

      const weight = Number(match[3]);
      if (!Number.isSafeInteger(weight) || weight <= 0) {
        throw new Error(`book line ${i + 1}: weight must be a positive safe integer`);
      }

      let list = book.entries.get(match[1]);
      if (list === undefined) {
        list = [];
        book.entries.set(match[1], list);
      }

      list.push({ move: match[2], weight });
    }

    return book;
  }

  /**
   * Opens a binary book from a complete buffer.
   *
   * Records must be sorted by position hash. Each record contains:
   * - 8 bytes: hashHi + hashLo, unsigned big-endian
   * - 2 bytes: from (6 bits), to (6 bits), promotion (3 bits)
   * - 4 bytes: positive unsigned weight, big-endian
   */
  static fromBinaryBuffer(buffer: Buffer): Book {
    if (buffer.length < BOOK_BINARY_HEADER_SIZE) {
      throw new Error('binary book: file is shorter than its header');
    }

    const magic = buffer.toString('ascii', 0, 8);
    if (magic !== BOOK_BINARY_MAGIC) {
      throw new Error('binary book: invalid magic signature');
    }

    const version = buffer.readUInt32BE(8);
    if (version !== BOOK_BINARY_VERSION) {
      throw new Error(`binary book: unsupported version ${version}`);
    }

    const recordSize = buffer.readUInt32BE(12);
    if (recordSize !== BOOK_BINARY_RECORD_SIZE) {
      throw new Error(`binary book: unsupported record size ${recordSize}`);
    }

    const entryCountBig = buffer.readBigUInt64BE(16);
    if (entryCountBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error('binary book: entry count exceeds the safe integer range');
    }

    const positionCount = buffer.readUInt32BE(24);
    if (buffer.readUInt32BE(28) !== 0) {
      throw new Error('binary book: reserved header bytes must be zero');
    }

    if (positionCount > Number(entryCountBig)) {
      throw new Error('binary book: position count exceeds entry count');
    }

    const entryCount = Number(entryCountBig);
    const expectedLength = BOOK_BINARY_HEADER_SIZE + entryCount * BOOK_BINARY_RECORD_SIZE;

    if (!Number.isSafeInteger(expectedLength) || buffer.length !== expectedLength) {
      throw new Error(
        `binary book: invalid file length (expected ${expectedLength}, got ${buffer.length})`,
      );
    }

    let actualPositionCount = 0;
    let previousKeyHi = -1;
    let previousKeyLo = -1;

    for (let i = 0; i < entryCount; i++) {
      const offset = BOOK_BINARY_HEADER_SIZE + i * BOOK_BINARY_RECORD_SIZE;
      const [hi, lo] = readHash(buffer, offset);

      if (i > 0 && compareHash(hi, lo, previousKeyHi, previousKeyLo) < 0) {
        throw new Error(`binary book: records are not sorted at entry ${i}`);
      }

      if (hi !== previousKeyHi || lo !== previousKeyLo) {
        actualPositionCount++;
        previousKeyHi = hi;
        previousKeyLo = lo;
      }

      const packedMove = buffer.readUInt16BE(offset + 8);

      const from = packedMove & 63;
      const to = (packedMove >> 6) & 63;
      const promotion = (packedMove >> 12) & 7;

      if ((packedMove & 0x8000) !== 0 || from === to || promotion > 4) {
        throw new Error(`binary book: invalid packed move at entry ${i}`);
      }

      const weight = buffer.readUInt32BE(offset + 10);

      if (weight === 0) {
        throw new Error(`binary book: zero weight at entry ${i}`);
      }
    }

    if (actualPositionCount !== positionCount) {
      throw new Error('binary book: position count does not match records');
    }

    const book = new Book();
    book.binary = buffer;
    book.binaryEntryCount = entryCount;
    book.binaryPositionCount = positionCount;
    return book;
  }

  probe(board: Board, rng: () => number = Math.random): number {
    if (this.binary !== null) {
      return this.probeBinary(board, rng);
    }
    const list = this.entries.get(bookKey(board.hashLo, board.hashHi));
    if (list === undefined) return 0;

    const legal: Array<{ move: number; weight: number }> = [];

    for (const entry of list) {
      const move = parseMove(board, entry.move);
      if (move !== 0) {
        legal.push({ move, weight: entry.weight });
      }
    }

    return this.selectWeightedMove(legal, rng);
  }

  private probeBinary(board: Board, rng: () => number): number {
    const buffer = this.binary;
    if (buffer === null || this.binaryEntryCount === 0) return 0;

    const targetHi = board.hashHi >>> 0;
    const targetLo = board.hashLo >>> 0;

    // Lower-bound binary search for the first matching position.
    let low = 0;
    let high = this.binaryEntryCount;

    while (low < high) {
      const mid = low + Math.floor((high - low) / 2);
      const offset = BOOK_BINARY_HEADER_SIZE + mid * BOOK_BINARY_RECORD_SIZE;
      const [hi, lo] = readHash(buffer, offset);

      if (compareHash(hi, lo, targetHi, targetLo) < 0) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    const legal: Array<{ move: number; weight: number }> = [];

    // Scan only the records belonging to this position.
    for (let i = low; i < this.binaryEntryCount; i++) {
      const offset = BOOK_BINARY_HEADER_SIZE + i * BOOK_BINARY_RECORD_SIZE;
      const [hi, lo] = readHash(buffer, offset);

      if (hi !== targetHi || lo !== targetLo) break;

      const packedMove = buffer.readUInt16BE(offset + 8);
      const from = packedMove & 63;
      const to = (packedMove >> 6) & 63;
      const promo = (packedMove >> 12) & 7;

      const uci = moveToUci(encodeMove(from, to, promo, 0));
      const move = parseMove(board, uci);

      if (move !== 0) {
        legal.push({
          move,
          weight: buffer.readUInt32BE(offset + 10),
        });
      }
    }

    return this.selectWeightedMove(legal, rng);
  }

  private selectWeightedMove(
    legal: Array<{ move: number; weight: number }>,
    rng: () => number,
  ): number {
    if (legal.length === 0) return 0;

    // Compress frequencies to favour less common alternatives.
    let total = 0;
    let maxWeight = 0;

    for (const candidate of legal) {
      if (candidate.weight > maxWeight) maxWeight = candidate.weight;
    }

    const weighted = legal.map((candidate) => {
      const weight = Math.sqrt(candidate.weight / maxWeight);
      total += weight;
      return { move: candidate.move, weight };
    });

    let r = rng() * total;

    for (const candidate of weighted) {
      if (r < candidate.weight) return candidate.move;
      r -= candidate.weight;
    }

    return weighted[weighted.length - 1].move;
  }
}
