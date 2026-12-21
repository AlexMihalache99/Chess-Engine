import { describe, expect, it } from 'vitest';
import { Board } from '../../src/core/board.js';
import { FenError, START_FEN } from '../../src/core/fen.js';
import { popcount } from '../../src/core/bitboard.js';
import { BLACK, E1, E8, NO_PIECE, W_KING, WHITE } from '../../src/core/types.js';
import { assertBoardConsistent } from './../helpers.js';

const ROUND_TRIP_FENS = [
  START_FEN,
  // Chess Programming Wiki perft positions 2-6
  'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
  '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
  'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
  'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
  'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
  // en passant, both colours
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2',
  'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
  // kings only, with counters
  '8/8/8/8/8/8/8/k6K b - - 12 40',
];

describe('FEN round trip', () => {
  for (const fen of ROUND_TRIP_FENS) {
    it(`round-trips ${fen}`, () => {
      const board = new Board();
      board.setFen(fen);
      expect(board.getFen()).toBe(fen);
      assertBoardConsistent(board);
    });
  }
});

describe('start position', () => {
  it('has the expected structure', () => {
    const board = new Board();
    board.setFen();
    expect(board.getFen()).toBe(START_FEN);
    expect(popcount(board.occLo, board.occHi)).toBe(32);
    expect(popcount(board.colorLo[WHITE], board.colorHi[WHITE])).toBe(16);
    expect(popcount(board.colorLo[BLACK], board.colorHi[BLACK])).toBe(16);
    expect(board.squares[E1]).toBe(W_KING);
    expect(board.kingSquare(WHITE)).toBe(E1);
    expect(board.kingSquare(BLACK)).toBe(E8);
    expect(board.sideToMove).toBe(WHITE);
    expect(board.castlingRights).toBe(15);
    expect(board.epSquare).toBe(-1);
    expect(board.inCheck()).toBe(false);
  });
});

describe('FEN leniency', () => {
  it('accepts missing counters and extra whitespace', () => {
    const board = new Board();
    board.setFen('  8/8/8/8/8/8/8/k6K   b  -  -  ');
    expect(board.getFen()).toBe('8/8/8/8/8/8/8/k6K b - - 0 1');
  });

  it('drops castling rights that do not match the piece placement', () => {
    const board = new Board();
    board.setFen('4k3/8/8/8/8/8/8/4K3 w KQkq - 0 1');
    expect(board.getFen()).toBe('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
    board.setFen('r3k2r/8/8/8/8/8/8/R3K1N1 w KQkq - 0 1');
    expect(board.getFen()).toBe('r3k2r/8/8/8/8/8/8/R3K1N1 w Qkq - 0 1');
  });
});

describe('invalid FENs', () => {
  const invalid: Array<[string, string]> = [
    ['empty string', ''],
    ['garbage', 'bogus'],
    ['too few fields', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w'],
    ['too many fields', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1 extra'],
    ['7 ranks', 'rnbqkbnr/pppppppp/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'],
    ['digit 9', 'rnbqkbnr/pppppppp/9/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'],
    ['rank too long', 'rnbqkbnr/ppppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'],
    ['rank too short', 'rnbqkbn/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'],
    ['unknown piece', 'rnbqkbnx/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'],
    ['missing black king', 'rnbq1bnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQ - 0 1'],
    ['two white kings', '4k3/8/8/8/8/8/8/K3K3 w - - 0 1'],
    ['pawn on first rank', '4k3/8/8/8/8/8/8/P3K3 w - - 0 1'],
    ['bad side', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR x KQkq - 0 1'],
    ['bad castling char', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQxq - 0 1'],
    ['duplicate castling char', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KK - 0 1'],
    ['bad ep square', 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq z9 0 1'],
    ['ep on wrong rank', 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e3 0 1'],
    ['ep without pawn', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq e6 0 1'],
    ['non-numeric halfmove', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - abc 1'],
    ['non-numeric fullmove', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 x'],
    ['side not to move in check', '4k3/4R3/8/8/8/8/8/4K3 w - - 0 1'],
    ['adjacent kings', '8/8/8/8/8/8/4k3/4K3 w - - 0 1'],
  ];
  for (const [name, fen] of invalid) {
    it(`rejects: ${name}`, () => {
      const board = new Board();
      expect(() => {
        board.setFen(fen);
      }).toThrow(FenError);
    });
  }

  it('leaves the board untouched when parsing fails', () => {
    const board = new Board();
    board.setFen('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1');
    const fen = board.getFen();
    const lo = board.hashLo;
    const hi = board.hashHi;
    expect(() => {
      board.setFen('bogus');
    }).toThrow(FenError);
    expect(board.getFen()).toBe(fen);
    expect(board.hashLo).toBe(lo);
    expect(board.hashHi).toBe(hi);
    assertBoardConsistent(board);
  });
});

describe('clone', () => {
  it('copies the position and is independent of the original', () => {
    const a = new Board();
    a.setFen('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1');
    const b = a.clone();
    expect(b.getFen()).toBe(a.getFen());
    expect(b.hashLo).toBe(a.hashLo);
    expect(b.hashHi).toBe(a.hashHi);
    b.removePiece(E1);
    expect(a.squares[E1]).toBe(W_KING);
    expect(b.squares[E1]).toBe(NO_PIECE);
    assertBoardConsistent(a);
  });
});
