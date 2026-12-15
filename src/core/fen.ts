/**
 * FEN parsing and serialization.
 *
 * Parsing is strict about structure (8 ranks, valid piece letters, exactly one king per
 * side, no pawns on the first/last rank, side not to move must not be in check, sane
 * en-passant square). Castling rights that do not match the king/rook placement are
 * silently dropped (some GUIs emit them), everything else invalid throws FenError.
 *
 * This module only imports the Board TYPE, so there is no runtime import cycle with board.ts.
 */

import type { Board } from './board.ts';
import {
  B_KING,
  B_PAWN,
  B_ROOK,
  BLACK,
  CASTLE_BK,
  CASTLE_BQ,
  CASTLE_WK,
  CASTLE_WQ,
  E1,
  E8,
  H1,
  A1,
  A8,
  H8,
  KING,
  NO_PIECE,
  PAWN,
  PIECE_CHARS,
  W_KING,
  W_PAWN,
  W_ROOK,
  WHITE,
  parseSquare,
  squareName,
  typeOf,
} from './types.js';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export class FenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FenError';
  }
}

function fail(fen: string, reason: string): never {
  throw new FenError(`Invalid FEN (${reason}): "${fen}"`);
}

/** Fills `board` from `fen`. The board contents are undefined if this throws. */
export function parseFen(board: Board, fen: string): void {
  const fields = fen.trim().split(/\s+/);
  if (fields.length < 4 || fields.length > 6) {
    fail(fen, 'expected 4 to 6 space-separated fields');
  }
  const [placement, sideField, castlingField, epField, halfField = '0', fullField = '1'] = fields;

  board.clear();

  // 1. Piece placement.
  const ranks = placement.split('/');
  if (ranks.length !== 8) fail(fen, 'expected 8 ranks');
  const kings = [0, 0];
  const pawns = [0, 0];
  const total = [0, 0];
  for (let i = 0; i < 8; i++) {
    const rank = 7 - i;
    let file = 0;
    for (const ch of ranks[i]) {
      if (ch >= '1' && ch <= '8') {
        file += ch.charCodeAt(0) - 48;
        if (file > 8) fail(fen, `rank ${rank + 1} is too long`);
        continue;
      }
      const piece = PIECE_CHARS.indexOf(ch);
      if (piece < 0) fail(fen, `unknown piece character '${ch}'`);
      if (file >= 8) fail(fen, `rank ${rank + 1} is too long`);
      const type = typeOf(piece);
      const color = piece >= 6 ? 1 : 0;
      if (type === PAWN && (rank === 0 || rank === 7)) fail(fen, 'pawn on first or last rank');
      if (type === KING) kings[color]++;
      if (type === PAWN) pawns[color]++;
      total[color]++;
      board.putPiece(piece, rank * 8 + file);
      file++;
    }
    if (file !== 8) fail(fen, `rank ${rank + 1} does not have 8 files`);
  }
  for (const color of [WHITE, BLACK]) {
    if (kings[color] !== 1) fail(fen, 'each side must have exactly one king');
    if (pawns[color] > 8) fail(fen, 'more than 8 pawns');
    if (total[color] > 16) fail(fen, 'more than 16 pieces');
  }

  // 2. Side to move.
  let side: number;
  if (sideField === 'w') side = WHITE;
  else if (sideField === 'b') side = BLACK;
  else return fail(fen, 'side to move must be w or b');
  board.sideToMove = side;

  // 3. Castling rights.
  let rights = 0;
  if (castlingField !== '-') {
    for (const ch of castlingField) {
      const idx = 'KQkq'.indexOf(ch);
      if (idx < 0) fail(fen, `bad castling character '${ch}'`);
      if ((rights & (1 << idx)) !== 0) fail(fen, 'duplicate castling character');
      rights |= 1 << idx;
    }
  }
  const sq = board.squares;
  if ((rights & CASTLE_WK) !== 0 && !(sq[E1] === W_KING && sq[H1] === W_ROOK)) rights &= ~CASTLE_WK;
  if ((rights & CASTLE_WQ) !== 0 && !(sq[E1] === W_KING && sq[A1] === W_ROOK)) rights &= ~CASTLE_WQ;
  if ((rights & CASTLE_BK) !== 0 && !(sq[E8] === B_KING && sq[H8] === B_ROOK)) rights &= ~CASTLE_BK;
  if ((rights & CASTLE_BQ) !== 0 && !(sq[E8] === B_KING && sq[A8] === B_ROOK)) rights &= ~CASTLE_BQ;
  board.castlingRights = rights;

  // 4. En-passant square (must be consistent with a just-played double pawn push).
  if (epField !== '-') {
    const ep = parseSquare(epField);
    if (ep < 0) fail(fen, 'bad en-passant square');
    const expectedRank = side === WHITE ? 5 : 2;
    if (ep >> 3 !== expectedRank) fail(fen, 'en-passant square on wrong rank for side to move');
    const pawnSq = side === WHITE ? ep - 8 : ep + 8; // the pawn that just moved two squares
    const originSq = side === WHITE ? ep + 8 : ep - 8; // where it came from
    const pawn = side === WHITE ? B_PAWN : W_PAWN;
    if (sq[ep] !== NO_PIECE || sq[originSq] !== NO_PIECE || sq[pawnSq] !== pawn) {
      fail(fen, 'en-passant square inconsistent with piece placement');
    }
    board.epSquare = ep;
  }

  // 5. Move counters.
  if (!/^\d+$/.test(halfField)) fail(fen, 'bad halfmove clock');
  if (!/^\d+$/.test(fullField)) fail(fen, 'bad fullmove number');
  board.halfmoveClock = Number(halfField);
  board.fullmoveNumber = Math.max(1, Number(fullField));

  // 6. The side that just moved must not have left its king capturable.
  const otherKing = board.kingSquare(side ^ 1);
  if (board.isSquareAttacked(otherKing, side)) {
    fail(fen, 'side not to move is in check');
  }

  board.refreshHash();
}

/** Serializes the board to a FEN string. */
export function boardToFen(board: Board): string {
  let out = '';
  for (let rank = 7; rank >= 0; rank--) {
    let empty = 0;
    for (let file = 0; file < 8; file++) {
      const piece = board.squares[rank * 8 + file];
      if (piece === NO_PIECE) {
        empty++;
      } else {
        if (empty > 0) {
          out += String(empty);
          empty = 0;
        }
        out += PIECE_CHARS[piece];
      }
    }
    if (empty > 0) out += String(empty);
    if (rank > 0) out += '/';
  }
  const rights = board.castlingRights;
  let castling = '';
  if ((rights & CASTLE_WK) !== 0) castling += 'K';
  if ((rights & CASTLE_WQ) !== 0) castling += 'Q';
  if ((rights & CASTLE_BK) !== 0) castling += 'k';
  if ((rights & CASTLE_BQ) !== 0) castling += 'q';
  if (castling === '') castling = '-';
  const ep = board.epSquare >= 0 ? squareName(board.epSquare) : '-';
  const side = board.sideToMove === WHITE ? 'w' : 'b';
  return `${out} ${side} ${castling} ${ep} ${board.halfmoveClock} ${board.fullmoveNumber}`;
}
