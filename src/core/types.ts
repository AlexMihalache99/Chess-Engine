/**
 * Shared constants and tiny helpers.
 *
 * Conventions used everywhere in the engine:
 *  - Square index: a1 = 0, b1 = 1, ..., h1 = 7, a2 = 8, ..., h8 = 63.
 *    file = sq & 7, rank = sq >> 3 (both 0-based).
 *  - Colour: WHITE = 0, BLACK = 1 (so `color ^ 1` is the opponent).
 *  - Piece = color * 6 + pieceType (0..11). NO_PIECE = 12.
 *
 * Everything is a plain `number` so the hot paths stay monomorphic and allocation-free.
 */

export type Color = number;
export type PieceType = number;
export type Piece = number;
export type Square = number;

export const WHITE: Color = 0;
export const BLACK: Color = 1;

export const PAWN: PieceType = 0;
export const KNIGHT: PieceType = 1;
export const BISHOP: PieceType = 2;
export const ROOK: PieceType = 3;
export const QUEEN: PieceType = 4;
export const KING: PieceType = 5;
export const NO_PIECE_TYPE: PieceType = 6;

export const W_PAWN: Piece = 0;
export const W_KNIGHT: Piece = 1;
export const W_BISHOP: Piece = 2;
export const W_ROOK: Piece = 3;
export const W_QUEEN: Piece = 4;
export const W_KING: Piece = 5;
export const B_PAWN: Piece = 6;
export const B_KNIGHT: Piece = 7;
export const B_BISHOP: Piece = 8;
export const B_ROOK: Piece = 9;
export const B_QUEEN: Piece = 10;
export const B_KING: Piece = 11;
export const NO_PIECE: Piece = 12;

/** Index into this string is the piece code. */
export const PIECE_CHARS = 'PNBRQKpnbrqk';

/** Castling right bit flags. */
export const CASTLE_WK = 1;
export const CASTLE_WQ = 2;
export const CASTLE_BK = 4;
export const CASTLE_BQ = 8;

export const A1: Square = 0;
export const B1: Square = 1;
export const C1: Square = 2;
export const D1: Square = 3;
export const E1: Square = 4;
export const F1: Square = 5;
export const G1: Square = 6;
export const H1: Square = 7;
export const A8: Square = 56;
export const B8: Square = 57;
export const C8: Square = 58;
export const D8: Square = 59;
export const E8: Square = 60;
export const F8: Square = 61;
export const G8: Square = 62;
export const H8: Square = 63;

/** Maximum search ply (distance from root). */
export const MAX_PLY = 128;
/** Size of the preallocated undo stack (game history + search). */
export const MAX_HISTORY = 2048;

export function makePiece(color: Color, type: PieceType): Piece {
  return color * 6 + type;
}

export function colorOf(piece: Piece): Color {
  return piece >= 6 ? 1 : 0;
}

export function typeOf(piece: Piece): PieceType {
  return piece >= 6 ? piece - 6 : piece;
}

export function fileOf(sq: Square): number {
  return sq & 7;
}

export function rankOf(sq: Square): number {
  return sq >> 3;
}

export function makeSquare(file: number, rank: number): Square {
  return rank * 8 + file;
}

/** "e4" for square 28. */
export function squareName(sq: Square): string {
  return String.fromCharCode(97 + (sq & 7)) + String.fromCharCode(49 + (sq >> 3));
}

/** Parses "e4" to 28. Returns -1 if the string is not a valid square. */
export function parseSquare(text: string): Square {
  if (text.length !== 2) return -1;
  const file = text.charCodeAt(0) - 97;
  const rank = text.charCodeAt(1) - 49;
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return -1;
  return rank * 8 + file;
}
