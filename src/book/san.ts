/**
 * Standard Algebraic Notation -> encoded move, by matching against the legal moves.
 * Handles disambiguation (Nbd2, R1a3, Qh4e1), captures, promotions (e8=Q, e8Q) and castling
 * (O-O, O-O-O, 0-0). Check/mate/annotation suffixes (+ # ! ?) are ignored.
 */

import type { Board } from '../core/board.js';
import {
  BISHOP,
  KING,
  KNIGHT,
  PAWN,
  QUEEN,
  ROOK,
  parseSquare,
  typeOf,
  type PieceType,
} from '../core/types.js';
import {
  FLAG_CASTLE_K,
  FLAG_CASTLE_Q,
  MoveList,
  moveFlags,
  moveFrom,
  movePromo,
  moveTo,
} from '../movegen/move.js';
import { generateMoves } from '../movegen/movegen.js';

const PIECE_BY_LETTER: Record<string, PieceType> = {
  P: PAWN,
  N: KNIGHT,
  B: BISHOP,
  R: ROOK,
  Q: QUEEN,
  K: KING,
};

const SAN_PATTERN = /^([NBRQK])?([a-h])?([1-8])?x?([a-h][1-8])(?:=?([NBRQ]))?$/;

function findCastle(list: MoveList, flag: number): number {
  for (let i = 0; i < list.count; i++) {
    if (moveFlags(list.moves[i]) === flag) return list.moves[i];
  }
  return 0;
}

/** Returns the encoded legal move, or 0 if `san` is malformed, illegal or ambiguous. */
export function parseSan(board: Board, san: string): number {
  const text = san.trim().replace(/[+#!?]+$/, '');
  const list = new MoveList();
  generateMoves(board, list);

  if (text === 'O-O' || text === '0-0') return findCastle(list, FLAG_CASTLE_K);
  if (text === 'O-O-O' || text === '0-0-0') return findCastle(list, FLAG_CASTLE_Q);

  const match = SAN_PATTERN.exec(text);
  if (match === null) return 0;
  const type = match[1] === undefined ? PAWN : PIECE_BY_LETTER[match[1]];
  const fromFile = match[2];
  const fromRank = match[3];
  const to = parseSquare(match[4]);
  const promo = match[5] === undefined ? 0 : PIECE_BY_LETTER[match[5]];

  let found = 0;
  let count = 0;
  for (let i = 0; i < list.count; i++) {
    const move = list.moves[i];
    const flags = moveFlags(move);
    if (flags === FLAG_CASTLE_K || flags === FLAG_CASTLE_Q) continue;
    if (moveTo(move) !== to || movePromo(move) !== promo) continue;
    const from = moveFrom(move);
    if (typeOf(board.squares[from]) !== type) continue;
    if (fromFile !== undefined && (from & 7) !== fromFile.charCodeAt(0) - 97) continue;
    if (fromRank !== undefined && from >> 3 !== fromRank.charCodeAt(0) - 49) continue;
    found = move;
    count++;
  }
  return count === 1 ? found : 0;
}
