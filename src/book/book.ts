/**
 * Opening book: loader and weighted-random move picker.
 *
 * Nothing in the engine core imports this module; only the UCI front end does, and only when
 * the OwnBook option is on. Delete the `src/book` folder and the few book lines in
 * uci/engine.ts to remove it entirely.
 */

import type { Board } from '../core/board.js';
import { parseMove } from '../movegen/notation.js';

export interface BookEntry {
  move: string;
  weight: number;
}

/** 16 lowercase hex digits: hashHi then hashLo. */
export function bookKey(hashLo: number, hashHi: number): string {
  return (
    (hashHi >>> 0).toString(16).padStart(8, '0') + (hashLo >>> 0).toString(16).padStart(8, '0')
  );
}

const LINE_PATTERN = /^([0-9a-f]{16})\s+([a-h][1-8][a-h][1-8][qrbn]?)\s+(\d+)$/;

export class Book {
  private readonly entries = new Map<string, BookEntry[]>();

  /** Number of distinct positions in the book. */
  get size(): number {
    return this.entries.size;
  }

  /** Parses the text format. Throws an Error naming the line number on malformed input. */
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
   * Picks a book move for the position (weighted random), or 0 if the position is not in the
   * book. Entries whose move is not legal in the position are ignored.
   */
  probe(board: Board, rng: () => number = Math.random): number {
    const list = this.entries.get(bookKey(board.hashLo, board.hashHi));
    if (list === undefined) return 0;

    const legal: Array<{ move: number; weight: number }> = [];
    let maxWeight = 0;

    for (const entry of list) {
      const move = parseMove(board, entry.move);
      if (move !== 0) {
        legal.push({ move, weight: entry.weight });
        if (entry.weight > maxWeight) maxWeight = entry.weight;
      }
    }

    if (legal.length === 0) return 0;

    // Compress source-game frequencies to favor less common alternatives.
    let total = 0;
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
