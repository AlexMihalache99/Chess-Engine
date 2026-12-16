/**
 * UCI move text -> encoded move. Matching against the legal move list guarantees the
 * returned move carries the correct flags (capture, en passant, castling, double push).
 */

import type { Board } from '../core/board.js';
import { MoveList, moveToUci } from './move.js';
import { generateMoves } from './movegen.js';

/** Returns the legal move whose UCI text equals `text`, or 0 if there is none. */
export function parseMove(board: Board, text: string): number {
  const list = new MoveList();
  generateMoves(board, list);
  for (let i = 0; i < list.count; i++) {
    if (moveToUci(list.moves[i]) === text) return list.moves[i];
  }
  return 0;
}
