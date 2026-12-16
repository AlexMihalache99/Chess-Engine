/** Sets up a board from a FEN plus UCI moves, filling the undo stack for repetition detection. */

import type { Board } from '../core/board.js';
import { MAX_HISTORY, MAX_PLY } from '../core/types.js';
import { makeMove } from '../movegen/make.js';
import { parseMove } from '../movegen/notation.js';

/** Throws FenError for a bad FEN and Error for an illegal move or an over-long game. */
export function setupPosition(board: Board, fen: string, moves: readonly string[]): void {
  if (moves.length > MAX_HISTORY - MAX_PLY - 16) {
    throw new Error(`too many moves in position command (${moves.length})`);
  }
  board.setFen(fen);
  for (const text of moves) {
    const move = parseMove(board, text);
    if (move === 0) throw new Error(`illegal move "${text}" in position command`);
    makeMove(board, move);
  }
}
