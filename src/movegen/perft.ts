/**
 * perft: counts leaf nodes of the legal move tree. The reference test for move generation.
 * Uses bulk counting at depth 1 (the number of legal moves is the number of leaves), which
 * relies on generateMoves producing only legal moves.
 */

import type { Board } from '../core/board.js';
import { MoveList, moveToUci } from './move.js';
import { makeMove, unmakeMove } from './make.js';
import { generateMoves } from './movegen.js';

function perftRec(board: Board, depth: number, lists: MoveList[], idx: number): number {
  const list = lists[idx];
  generateMoves(board, list);
  if (depth === 1) return list.count;
  let nodes = 0;
  for (let i = 0; i < list.count; i++) {
    makeMove(board, list.moves[i]);
    nodes += perftRec(board, depth - 1, lists, idx + 1);
    unmakeMove(board);
  }
  return nodes;
}

/** Number of leaf nodes at `depth` plies from the current position (depth 0 -> 1). */
export function perft(board: Board, depth: number): number {
  if (depth <= 0) return 1;
  const lists: MoveList[] = [];
  for (let i = 0; i < depth; i++) lists.push(new MoveList());
  return perftRec(board, depth, lists, 0);
}

export interface DivideEntry {
  move: string;
  nodes: number;
}

/** perft split by root move (same format as Stockfish's `go perft`), in generation order. */
export function divide(board: Board, depth: number): DivideEntry[] {
  if (depth < 1) throw new RangeError('divide needs depth >= 1');
  const root = new MoveList();
  generateMoves(board, root);
  const result: DivideEntry[] = [];
  for (let i = 0; i < root.count; i++) {
    const move = root.moves[i];
    makeMove(board, move);
    result.push({ move: moveToUci(move), nodes: depth === 1 ? 1 : perft(board, depth - 1) });
    unmakeMove(board);
  }
  return result;
}
