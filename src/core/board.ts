/**
 * Board state.
 *
 * Everything lives in preallocated typed arrays; no per-position object allocation.
 *
 *  - bbLo/bbHi[piece]       bitboard halves per piece code (0..11)
 *  - colorLo/colorHi[color] all pieces of a colour
 *  - occLo/occHi            all pieces
 *  - squares[sq]            mailbox (piece code or NO_PIECE) for O(1) "what is on sq?"
 *  - hashLo/hashHi          incremental 64-bit Zobrist key (see zobrist.ts)
 *
 * putPiece / removePiece / movePiece keep ALL of the above consistent, including the hash.
 * Side-to-move, castling and en-passant hash components are updated by make/unmake (Phase 2);
 * refreshHash() recomputes everything from scratch and is the reference the tests compare to.
 *
 * The hist* arrays are the undo stack used by make/unmake from Phase 2 (indexed by `ply`).
 * They also hold the position hashes needed for repetition detection.
 */

import {
  KING_ATTACKS_HI,
  KING_ATTACKS_LO,
  KNIGHT_ATTACKS_HI,
  KNIGHT_ATTACKS_LO,
  PAWN_ATTACKS_HI,
  PAWN_ATTACKS_LO,
  bishopAttacks,
  rookAttacks,
} from './attacks.js';
import { ctz32 } from './bitboard.js';
import { START_FEN, boardToFen, parseFen } from './fen.js';
import {
  BISHOP,
  BLACK,
  KING,
  KNIGHT,
  MAX_HISTORY,
  NO_PIECE,
  PAWN,
  PIECE_CHARS,
  QUEEN,
  ROOK,
  WHITE,
  type Color,
  type Piece,
  type Square,
} from './types.js';
import {
  ZOBRIST_CASTLE_HI,
  ZOBRIST_CASTLE_LO,
  ZOBRIST_EP_HI,
  ZOBRIST_EP_LO,
  ZOBRIST_PIECE_HI,
  ZOBRIST_PIECE_LO,
  ZOBRIST_SIDE_HI,
  ZOBRIST_SIDE_LO,
} from './zobrist.js';

/** Scratch output for slider attack functions (engine is single-threaded per worker). */
const scratch = new Int32Array(2);

export class Board {
  readonly bbLo = new Int32Array(12);
  readonly bbHi = new Int32Array(12);
  readonly colorLo = new Int32Array(2);
  readonly colorHi = new Int32Array(2);
  occLo = 0;
  occHi = 0;
  readonly squares = new Int8Array(64).fill(NO_PIECE);

  sideToMove: Color = WHITE;
  castlingRights = 0;
  /** En-passant target square (the square a capturing pawn lands on), or -1. */
  epSquare: Square = -1;
  halfmoveClock = 0;
  fullmoveNumber = 1;

  hashLo = 0;
  hashHi = 0;

  /** Undo stack (used by make/unmake from Phase 2). */
  ply = 0;
  readonly histMove = new Int32Array(MAX_HISTORY);
  readonly histCaptured = new Int8Array(MAX_HISTORY);
  readonly histCastling = new Int8Array(MAX_HISTORY);
  readonly histEp = new Int8Array(MAX_HISTORY);
  readonly histHalfmove = new Int16Array(MAX_HISTORY);
  readonly histHashLo = new Int32Array(MAX_HISTORY);
  readonly histHashHi = new Int32Array(MAX_HISTORY);

  constructor() {
    this.clear();
  }

  /** Empties the board (no pieces, white to move, no rights) and resets the undo stack. */
  clear(): void {
    this.bbLo.fill(0);
    this.bbHi.fill(0);
    this.colorLo.fill(0);
    this.colorHi.fill(0);
    this.occLo = 0;
    this.occHi = 0;
    this.squares.fill(NO_PIECE);
    this.sideToMove = WHITE;
    this.castlingRights = 0;
    this.epSquare = -1;
    this.halfmoveClock = 0;
    this.fullmoveNumber = 1;
    this.hashLo = 0;
    this.hashHi = 0;
    this.ply = 0;
  }

  /** Loads a FEN (default: start position). Atomic: on FenError the board is unchanged. */
  setFen(fen: string = START_FEN): void {
    const tmp = new Board();
    parseFen(tmp, fen);
    this.copyFrom(tmp);
  }

  getFen(): string {
    return boardToFen(this);
  }

  /** Copies the position (not the undo history; ply is reset to 0). */
  copyFrom(other: Board): void {
    this.bbLo.set(other.bbLo);
    this.bbHi.set(other.bbHi);
    this.colorLo.set(other.colorLo);
    this.colorHi.set(other.colorHi);
    this.occLo = other.occLo;
    this.occHi = other.occHi;
    this.squares.set(other.squares);
    this.sideToMove = other.sideToMove;
    this.castlingRights = other.castlingRights;
    this.epSquare = other.epSquare;
    this.halfmoveClock = other.halfmoveClock;
    this.fullmoveNumber = other.fullmoveNumber;
    this.hashLo = other.hashLo;
    this.hashHi = other.hashHi;
    this.ply = 0;
  }

  clone(): Board {
    const copy = new Board();
    copy.copyFrom(this);
    return copy;
  }

  /** Puts `piece` on the EMPTY square `sq`, updating bitboards, mailbox and hash. */
  putPiece(piece: Piece, sq: Square): void {
    const color = piece >= 6 ? 1 : 0;
    if (sq < 32) {
      const m = 1 << sq;
      this.bbLo[piece] ^= m;
      this.colorLo[color] ^= m;
      this.occLo ^= m;
    } else {
      const m = 1 << (sq - 32);
      this.bbHi[piece] ^= m;
      this.colorHi[color] ^= m;
      this.occHi ^= m;
    }
    this.squares[sq] = piece;
    const k = piece * 64 + sq;
    this.hashLo ^= ZOBRIST_PIECE_LO[k];
    this.hashHi ^= ZOBRIST_PIECE_HI[k];
  }

  /** Removes and returns the piece on the OCCUPIED square `sq`. */
  removePiece(sq: Square): Piece {
    const piece = this.squares[sq];
    const color = piece >= 6 ? 1 : 0;
    if (sq < 32) {
      const m = 1 << sq;
      this.bbLo[piece] ^= m;
      this.colorLo[color] ^= m;
      this.occLo ^= m;
    } else {
      const m = 1 << (sq - 32);
      this.bbHi[piece] ^= m;
      this.colorHi[color] ^= m;
      this.occHi ^= m;
    }
    this.squares[sq] = NO_PIECE;
    const k = piece * 64 + sq;
    this.hashLo ^= ZOBRIST_PIECE_LO[k];
    this.hashHi ^= ZOBRIST_PIECE_HI[k];
    return piece;
  }

  /** Moves a piece from an occupied square to an EMPTY square (no capture handling). */
  movePiece(from: Square, to: Square): void {
    this.putPiece(this.removePiece(from), to);
  }

  /** Square of the king of `color`, or -1 if absent (only possible on a cleared board). */
  kingSquare(color: Color): Square {
    const i = color * 6 + KING;
    const lo = this.bbLo[i];
    if (lo !== 0) return ctz32(lo);
    const hi = this.bbHi[i];
    return hi !== 0 ? 32 + ctz32(hi) : -1;
  }

  /** True if any piece of colour `by` attacks `sq` (occupancy-aware for sliders). */
  isSquareAttacked(sq: Square, by: Color): boolean {
    const base = by * 6;
    // A pawn of colour `by` attacks sq iff a pawn of the OTHER colour standing on sq
    // would attack that pawn's square (attack relation is symmetric).
    const pi = (by ^ 1) * 64 + sq;
    if (
      (PAWN_ATTACKS_LO[pi] & this.bbLo[base + PAWN]) !== 0 ||
      (PAWN_ATTACKS_HI[pi] & this.bbHi[base + PAWN]) !== 0
    ) {
      return true;
    }
    if (
      (KNIGHT_ATTACKS_LO[sq] & this.bbLo[base + KNIGHT]) !== 0 ||
      (KNIGHT_ATTACKS_HI[sq] & this.bbHi[base + KNIGHT]) !== 0
    ) {
      return true;
    }
    if (
      (KING_ATTACKS_LO[sq] & this.bbLo[base + KING]) !== 0 ||
      (KING_ATTACKS_HI[sq] & this.bbHi[base + KING]) !== 0
    ) {
      return true;
    }
    const diagLo = this.bbLo[base + BISHOP] | this.bbLo[base + QUEEN];
    const diagHi = this.bbHi[base + BISHOP] | this.bbHi[base + QUEEN];
    if (diagLo !== 0 || diagHi !== 0) {
      bishopAttacks(sq, this.occLo, this.occHi, scratch);
      if ((scratch[0] & diagLo) !== 0 || (scratch[1] & diagHi) !== 0) return true;
    }
    const orthoLo = this.bbLo[base + ROOK] | this.bbLo[base + QUEEN];
    const orthoHi = this.bbHi[base + ROOK] | this.bbHi[base + QUEEN];
    if (orthoLo !== 0 || orthoHi !== 0) {
      rookAttacks(sq, this.occLo, this.occHi, scratch);
      if ((scratch[0] & orthoLo) !== 0 || (scratch[1] & orthoHi) !== 0) return true;
    }
    return false;
  }

  /** True if the side to move is in check. */
  inCheck(): boolean {
    const king = this.kingSquare(this.sideToMove);
    return king >= 0 && this.isSquareAttacked(king, this.sideToMove ^ 1);
  }

  /** Computes the Zobrist key from scratch into out[0] (lo) / out[1] (hi). */
  computeHash(out: Int32Array): void {
    let lo = 0;
    let hi = 0;
    for (let sq = 0; sq < 64; sq++) {
      const piece = this.squares[sq];
      if (piece !== NO_PIECE) {
        const k = piece * 64 + sq;
        lo ^= ZOBRIST_PIECE_LO[k];
        hi ^= ZOBRIST_PIECE_HI[k];
      }
    }
    if (this.sideToMove === BLACK) {
      lo ^= ZOBRIST_SIDE_LO;
      hi ^= ZOBRIST_SIDE_HI;
    }
    lo ^= ZOBRIST_CASTLE_LO[this.castlingRights];
    hi ^= ZOBRIST_CASTLE_HI[this.castlingRights];
    if (this.epSquare >= 0) {
      lo ^= ZOBRIST_EP_LO[this.epSquare & 7];
      hi ^= ZOBRIST_EP_HI[this.epSquare & 7];
    }
    out[0] = lo;
    out[1] = hi;
  }

  /** Recomputes hashLo/hashHi from scratch. */
  refreshHash(): void {
    this.computeHash(scratch);
    this.hashLo = scratch[0];
    this.hashHi = scratch[1];
  }

  /** ASCII diagram for debugging. */
  toString(): string {
    const lines: string[] = [];
    for (let rank = 7; rank >= 0; rank--) {
      let line = `${rank + 1} `;
      for (let file = 0; file < 8; file++) {
        const piece = this.squares[rank * 8 + file];
        line += piece === NO_PIECE ? ' .' : ` ${PIECE_CHARS[piece]}`;
      }
      lines.push(line);
    }
    lines.push('   a b c d e f g h');
    lines.push(this.getFen());
    return lines.join('\n');
  }
}
