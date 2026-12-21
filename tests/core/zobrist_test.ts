import { describe, expect, it } from 'vitest';
import { Board } from '../../src/core/board.js';
import { NO_PIECE, W_KNIGHT, W_PAWN } from '../../src/core/types.js';
import {
  ZOBRIST_CASTLE_HI,
  ZOBRIST_CASTLE_LO,
  ZOBRIST_EP_HI,
  ZOBRIST_EP_LO,
  ZOBRIST_PIECE_HI,
  ZOBRIST_PIECE_LO,
  ZOBRIST_SIDE_HI,
  ZOBRIST_SIDE_LO,
} from '../../src/core/zobrist.js';
import { assertBoardConsistent, makeRng } from './../helpers.js';

describe('zobrist keys', () => {
  it('are non-zero and pairwise distinct', () => {
    const seen = new Set<string>();
    const add = (lo: number, hi: number): void => {
      expect(lo === 0 && hi === 0).toBe(false);
      seen.add(`${lo},${hi}`);
    };
    for (let i = 0; i < 12 * 64; i++) add(ZOBRIST_PIECE_LO[i], ZOBRIST_PIECE_HI[i]);
    for (let r = 1; r < 16; r++) add(ZOBRIST_CASTLE_LO[r], ZOBRIST_CASTLE_HI[r]);
    for (let f = 0; f < 8; f++) add(ZOBRIST_EP_LO[f], ZOBRIST_EP_HI[f]);
    add(ZOBRIST_SIDE_LO, ZOBRIST_SIDE_HI);
    expect(seen.size).toBe(12 * 64 + 15 + 8 + 1);
    expect(ZOBRIST_CASTLE_LO[0]).toBe(0);
    expect(ZOBRIST_CASTLE_HI[0]).toBe(0);
  });
});

describe('incremental hashing', () => {
  it('stays equal to the recomputed hash through random put/remove/move sequences', () => {
    const rng = makeRng(777);
    const board = new Board();
    for (let i = 0; i < 6000; i++) {
      const op = Math.floor(rng() * 3);
      const sq = Math.floor(rng() * 64);
      if (op === 0 && board.squares[sq] === NO_PIECE) {
        board.putPiece(Math.floor(rng() * 12), sq);
      } else if (op === 1 && board.squares[sq] !== NO_PIECE) {
        board.removePiece(sq);
      } else if (op === 2 && board.squares[sq] !== NO_PIECE) {
        const to = Math.floor(rng() * 64);
        if (board.squares[to] === NO_PIECE) board.movePiece(sq, to);
      }
      if (i % 25 === 0) assertBoardConsistent(board);
    }
    assertBoardConsistent(board);
  });

  it('returns to the original hash after put followed by remove', () => {
    const board = new Board();
    board.setFen();
    const lo = board.hashLo;
    const hi = board.hashHi;
    board.putPiece(W_KNIGHT, 27); // d4 is empty in the start position
    expect(board.hashLo !== lo || board.hashHi !== hi).toBe(true);
    board.removePiece(27);
    expect(board.hashLo).toBe(lo);
    expect(board.hashHi).toBe(hi);
  });

  it('distinguishes side to move, castling rights and en-passant file', () => {
    const key = (fen: string): string => {
      const b = new Board();
      b.setFen(fen);
      return `${b.hashLo},${b.hashHi}`;
    };
    const base = '4k3/8/8/8/4P3/8/8/R3K2R';
    const keys = new Set([
      key(`${base} w KQ - 0 1`),
      key(`${base} b KQ - 0 1`),
      key(`${base} w K - 0 1`),
      key(`${base} w Q - 0 1`),
      key(`${base} w - - 0 1`),
      key('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1'),
      key('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'),
    ]);
    expect(keys.size).toBe(7);
  });

  it('ignores halfmove and fullmove counters', () => {
    const a = new Board();
    const b = new Board();
    a.setFen('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1');
    b.setFen('4k3/8/8/8/8/8/4P3/4K3 w - - 37 91');
    expect(a.hashLo).toBe(b.hashLo);
    expect(a.hashHi).toBe(b.hashHi);
  });

  it('is identical for the same position built independently', () => {
    const a = new Board();
    a.setFen('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
    a.putPiece(W_PAWN, 12);
    const b = new Board();
    b.setFen('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1');
    expect(a.hashLo).toBe(b.hashLo);
    expect(a.hashHi).toBe(b.hashHi);
  });
});
