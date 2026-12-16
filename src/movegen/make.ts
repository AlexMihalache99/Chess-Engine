/**
 * make / unmake.
 *
 * makeMove assumes the move is LEGAL (it comes from generateMoves). All undo information
 * lives in the Board's preallocated history arrays at index `board.ply`, so there is no
 * allocation. The incremental Zobrist hash is updated for pieces (via put/remove/movePiece),
 * side to move, castling rights and the en-passant file; unmakeMove restores the saved hash
 * directly instead of re-XORing.
 *
 * histHash[ply] holds the key of the position BEFORE the move at that ply, which is exactly
 * what repetition detection needs (Phase 3).
 */

import type { Board } from '../core/board.js';
import {
  A1,
  A8,
  B_PAWN,
  BLACK,
  CASTLE_BK,
  CASTLE_BQ,
  CASTLE_WK,
  CASTLE_WQ,
  E1,
  E8,
  H1,
  H8,
  NO_PIECE,
  PAWN,
  W_PAWN,
  WHITE,
} from '../core/types.js';
import {
  ZOBRIST_CASTLE_HI,
  ZOBRIST_CASTLE_LO,
  ZOBRIST_EP_HI,
  ZOBRIST_EP_LO,
  ZOBRIST_SIDE_HI,
  ZOBRIST_SIDE_LO,
} from '../core/zobrist.js';
import { FLAG_CAPTURE, FLAG_CASTLE_K, FLAG_CASTLE_Q, FLAG_DOUBLE_PUSH, FLAG_EP } from './move.js';

/** castlingRights &= MASK[from] & MASK[to]: moving or capturing on these squares loses rights. */
const CASTLE_MASK = new Int8Array(64).fill(15);
CASTLE_MASK[A1] = 15 & ~CASTLE_WQ;
CASTLE_MASK[E1] = 15 & ~(CASTLE_WK | CASTLE_WQ);
CASTLE_MASK[H1] = 15 & ~CASTLE_WK;
CASTLE_MASK[A8] = 15 & ~CASTLE_BQ;
CASTLE_MASK[E8] = 15 & ~(CASTLE_BK | CASTLE_BQ);
CASTLE_MASK[H8] = 15 & ~CASTLE_BK;

export function makeMove(board: Board, move: number): void {
  const us = board.sideToMove;
  const from = move & 63;
  const to = (move >> 6) & 63;
  const promo = (move >> 12) & 7;
  const flags = (move >> 15) & 7;
  const ply = board.ply;

  board.histMove[ply] = move;
  board.histCastling[ply] = board.castlingRights;
  board.histEp[ply] = board.epSquare;
  board.histHalfmove[ply] = board.halfmoveClock;
  board.histHashLo[ply] = board.hashLo;
  board.histHashHi[ply] = board.hashHi;

  // Take the old en-passant and castling components out of the hash.
  if (board.epSquare >= 0) {
    board.hashLo ^= ZOBRIST_EP_LO[board.epSquare & 7];
    board.hashHi ^= ZOBRIST_EP_HI[board.epSquare & 7];
  }
  board.hashLo ^= ZOBRIST_CASTLE_LO[board.castlingRights];
  board.hashHi ^= ZOBRIST_CASTLE_HI[board.castlingRights];

  const piece = board.squares[from];
  let captured = NO_PIECE;
  if (flags === FLAG_EP) {
    captured = board.removePiece(us === WHITE ? to - 8 : to + 8);
  } else if (flags >= FLAG_CAPTURE) {
    captured = board.removePiece(to);
  }
  board.histCaptured[ply] = captured;

  board.removePiece(from);
  board.putPiece(promo !== 0 ? us * 6 + promo : piece, to);

  if (flags === FLAG_CASTLE_K) {
    board.movePiece(to + 1, to - 1); // h-rook to f-file
  } else if (flags === FLAG_CASTLE_Q) {
    board.movePiece(to - 2, to + 1); // a-rook to d-file
  }

  board.castlingRights &= CASTLE_MASK[from] & CASTLE_MASK[to];
  board.epSquare = flags === FLAG_DOUBLE_PUSH ? (from + to) >> 1 : -1;
  board.halfmoveClock =
    piece === W_PAWN || piece === B_PAWN || captured !== NO_PIECE ? 0 : board.halfmoveClock + 1;

  // Put the new castling and en-passant components and the side flip into the hash.
  board.hashLo ^= ZOBRIST_CASTLE_LO[board.castlingRights] ^ ZOBRIST_SIDE_LO;
  board.hashHi ^= ZOBRIST_CASTLE_HI[board.castlingRights] ^ ZOBRIST_SIDE_HI;
  if (board.epSquare >= 0) {
    board.hashLo ^= ZOBRIST_EP_LO[board.epSquare & 7];
    board.hashHi ^= ZOBRIST_EP_HI[board.epSquare & 7];
  }

  if (us === BLACK) board.fullmoveNumber++;
  board.sideToMove = us ^ 1;
  board.ply = ply + 1;
}

export function unmakeMove(board: Board): void {
  const ply = board.ply - 1;
  board.ply = ply;
  const move = board.histMove[ply];
  const us = board.sideToMove ^ 1; // the side that made the move
  board.sideToMove = us;
  if (us === BLACK) board.fullmoveNumber--;

  const from = move & 63;
  const to = (move >> 6) & 63;
  const promo = (move >> 12) & 7;
  const flags = (move >> 15) & 7;

  if (promo !== 0) {
    board.removePiece(to);
    board.putPiece(us * 6 + PAWN, from);
  } else {
    board.movePiece(to, from);
  }

  if (flags === FLAG_CASTLE_K) {
    board.movePiece(to - 1, to + 1);
  } else if (flags === FLAG_CASTLE_Q) {
    board.movePiece(to + 1, to - 2);
  }

  const captured = board.histCaptured[ply];
  if (flags === FLAG_EP) {
    board.putPiece(captured, us === WHITE ? to - 8 : to + 8);
  } else if (captured !== NO_PIECE) {
    board.putPiece(captured, to);
  }

  board.castlingRights = board.histCastling[ply];
  board.epSquare = board.histEp[ply];
  board.halfmoveClock = board.histHalfmove[ply];
  board.hashLo = board.histHashLo[ply];
  board.hashHi = board.histHashHi[ply];
}

/** Passes the turn (for null-move pruning). Never call it while in check. */
export function makeNullMove(board: Board): void {
  const ply = board.ply;
  board.histMove[ply] = 0;
  board.histCaptured[ply] = NO_PIECE;
  board.histCastling[ply] = board.castlingRights;
  board.histEp[ply] = board.epSquare;
  board.histHalfmove[ply] = board.halfmoveClock;
  board.histHashLo[ply] = board.hashLo;
  board.histHashHi[ply] = board.hashHi;

  if (board.epSquare >= 0) {
    board.hashLo ^= ZOBRIST_EP_LO[board.epSquare & 7];
    board.hashHi ^= ZOBRIST_EP_HI[board.epSquare & 7];
    board.epSquare = -1;
  }
  board.hashLo ^= ZOBRIST_SIDE_LO;
  board.hashHi ^= ZOBRIST_SIDE_HI;
  board.halfmoveClock++;
  board.sideToMove ^= 1;
  board.ply = ply + 1;
}

export function unmakeNullMove(board: Board): void {
  const ply = board.ply - 1;
  board.ply = ply;
  board.sideToMove ^= 1;
  board.epSquare = board.histEp[ply];
  board.halfmoveClock = board.histHalfmove[ply];
  board.hashLo = board.histHashLo[ply];
  board.hashHi = board.histHashHi[ply];
}
