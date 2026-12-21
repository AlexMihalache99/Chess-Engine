import { describe, expect, it } from 'vitest';
import { Board } from '../../src/core/board.js';
import { START_FEN } from '../../src/core/fen.js';
import { QUEEN } from '../../src/core/types.js';
import { makeNullMove, makeMove, unmakeMove, unmakeNullMove } from '../../src/movegen/make.js';
import { MoveList, isCapture, movePromo, moveToUci } from '../../src/movegen/move.js';
import { generateMoves } from '../../src/movegen/movegen.js';
import { parseMove } from '../../src/movegen/notation.js';
import { assertBoardConsistent, boardProblem, makeRng } from './../helpers.js';

function boardOf(fen: string): Board {
  const board = new Board();
  board.setFen(fen);
  return board;
}

function play(fen: string, uci: string): { before: string; after: string; board: Board } {
  const board = boardOf(fen);
  const before = board.getFen();
  const move = parseMove(board, uci);
  if (move === 0) throw new Error(`illegal test move ${uci} in ${fen}`);
  makeMove(board, move);
  return { before, after: board.getFen(), board };
}

describe('makeMove / unmakeMove: specific moves', () => {
  const cases: Array<[string, string, string, string]> = [
    [
      'double push sets the ep square',
      START_FEN,
      'e2e4',
      'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
    ],
    [
      'kingside castling moves the rook',
      'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1',
      'e1g1',
      'r3k2r/8/8/8/8/8/8/R4RK1 b kq - 1 1',
    ],
    [
      'queenside castling moves the rook',
      'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1',
      'e1c1',
      'r3k2r/8/8/8/8/8/8/2KR3R b kq - 1 1',
    ],
    [
      'black castling',
      'r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1',
      'e8g8',
      'r4rk1/8/8/8/8/8/8/R3K2R w KQ - 1 2',
    ],
    [
      'en passant removes the captured pawn',
      '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1',
      'e5d6',
      '4k3/8/3P4/8/8/8/8/4K3 b - - 0 1',
    ],
    [
      'capture-promotion',
      '1n5k/P7/8/8/8/8/8/K7 w - - 0 1',
      'a7b8q',
      '1Q5k/8/8/8/8/8/8/K7 b - - 0 1',
    ],
    [
      'quiet promotion to knight',
      '8/P6k/8/8/8/8/8/K7 w - - 0 1',
      'a7a8n',
      'N7/7k/8/8/8/8/8/K7 b - - 0 1',
    ],
    [
      'capturing a rook removes the castling right',
      'r3k2r/8/8/8/8/8/6b1/R3K2R b KQkq - 0 1',
      'g2h1',
      'r3k2r/8/8/8/8/8/8/R3K2b w Qkq - 0 2',
    ],
    [
      'king move removes both rights',
      'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1',
      'e1e2',
      'r3k2r/8/8/8/8/8/4K3/R6R b kq - 1 1',
    ],
    [
      'rook move removes one right',
      'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1',
      'a1a2',
      'r3k2r/8/8/8/8/8/R7/4K2R b Kkq - 1 1',
    ],
    [
      'quiet move increments the halfmove clock',
      '4k3/8/8/8/8/8/8/R3K3 w - - 7 20',
      'a1a2',
      '4k3/8/8/8/8/8/R7/4K3 b - - 8 20',
    ],
  ];
  for (const [name, fen, uci, expected] of cases) {
    it(name, () => {
      const { before, after, board } = play(fen, uci);
      expect(after).toBe(expected);
      assertBoardConsistent(board);
      // The incremental hash must equal the hash of the resulting FEN built independently.
      const fresh = boardOf(expected);
      expect(board.hashLo).toBe(fresh.hashLo);
      expect(board.hashHi).toBe(fresh.hashHi);
      unmakeMove(board);
      expect(board.getFen()).toBe(before);
      assertBoardConsistent(board);
    });
  }
});

describe('null move', () => {
  it('flips the side, clears en passant and restores exactly', () => {
    const board = boardOf('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1');
    const before = board.getFen();
    const lo = board.hashLo;
    const hi = board.hashHi;
    makeNullMove(board);
    const expected = boardOf('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 1 1');
    expect(board.hashLo).toBe(expected.hashLo);
    expect(board.hashHi).toBe(expected.hashHi);
    expect(board.sideToMove).toBe(0);
    expect(board.epSquare).toBe(-1);
    unmakeNullMove(board);
    expect(board.getFen()).toBe(before);
    expect(board.hashLo).toBe(lo);
    expect(board.hashHi).toBe(hi);
  });
});

const PLAYOUT_FENS = [
  START_FEN,
  'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
  '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
  'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
  'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
  'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
];

interface Snapshot {
  hashLo: number;
  hashHi: number;
  castling: number;
  ep: number;
  halfmove: number;
  fullmove: number;
  side: number;
  squares: Int8Array;
}

function snapshot(board: Board): Snapshot {
  return {
    hashLo: board.hashLo,
    hashHi: board.hashHi,
    castling: board.castlingRights,
    ep: board.epSquare,
    halfmove: board.halfmoveClock,
    fullmove: board.fullmoveNumber,
    side: board.sideToMove,
    squares: board.squares.slice(),
  };
}

function diff(board: Board, s: Snapshot): string | null {
  if (board.hashLo !== s.hashLo || board.hashHi !== s.hashHi) return 'hash';
  if (board.castlingRights !== s.castling) return 'castling rights';
  if (board.epSquare !== s.ep) return 'en-passant square';
  if (board.halfmoveClock !== s.halfmove) return 'halfmove clock';
  if (board.fullmoveNumber !== s.fullmove) return 'fullmove number';
  if (board.sideToMove !== s.side) return 'side to move';
  for (let i = 0; i < 64; i++) {
    if (board.squares[i] !== s.squares[i]) return `square ${i}`;
  }
  return null;
}

/** captures-only list must equal {queen promotions} + {non-promoting captures} of the full list. */
function verifyCaptureGeneration(board: Board, full: MoveList, caps: MoveList): void {
  generateMoves(board, caps, true);
  const expected: number[] = [];
  for (let i = 0; i < full.count; i++) {
    const m = full.moves[i];
    if (movePromo(m) === QUEEN || (isCapture(m) && movePromo(m) === 0)) expected.push(m);
  }
  const actual = caps.toArray();
  expected.sort((a, b) => a - b);
  actual.sort((a, b) => a - b);
  if (expected.length !== actual.length || expected.some((m, i) => m !== actual[i])) {
    throw new Error(
      `captures-only mismatch in ${board.getFen()}: expected ${expected.map(moveToUci).join(' ')} got ${actual.map(moveToUci).join(' ')}`,
    );
  }
}

describe('random playouts', () => {
  it('keep the board consistent, never create an illegal position and unmake exactly', () => {
    const GAMES = 3000;
    const MAX_PLIES = 150;
    const rng = makeRng(20240601);
    const board = new Board();
    const check = new Board();
    const list = new MoveList();
    const caps = new MoveList();
    let totalPlies = 0;

    for (let game = 0; game < GAMES; game++) {
      board.setFen(PLAYOUT_FENS[game % PLAYOUT_FENS.length]);
      const startFen = board.getFen();
      const snaps: Snapshot[] = [];

      for (let i = 0; i < MAX_PLIES; i++) {
        generateMoves(board, list);
        if (list.count === 0 || board.halfmoveClock >= 100) break;
        verifyCaptureGeneration(board, list, caps);

        const move = list.moves[Math.floor(rng() * list.count)];
        const us = board.sideToMove;
        snaps.push(snapshot(board));
        makeMove(board, move);
        totalPlies++;

        const where = `game ${game}, ply ${i}, move ${moveToUci(move)}`;
        const problem = boardProblem(board);
        if (problem !== null) throw new Error(`${problem} (${where})`);
        const ownKing = board.kingSquare(us);
        const otherKing = board.kingSquare(us ^ 1);
        if (ownKing < 0 || otherKing < 0) throw new Error(`a king was captured (${where})`);
        if (board.isSquareAttacked(ownKing, us ^ 1)) {
          throw new Error(`illegal move left own king in check (${where})`);
        }
        if (i % 7 === 0) {
          // FEN round trip must give the same hash (covers ep / castling hashing).
          check.setFen(board.getFen());
          if (check.hashLo !== board.hashLo || check.hashHi !== board.hashHi) {
            throw new Error(`FEN round trip changed the hash (${where})`);
          }
        }
      }

      for (let i = snaps.length - 1; i >= 0; i--) {
        unmakeMove(board);
        const d = diff(board, snaps[i]);
        if (d !== null) throw new Error(`unmake mismatch (${d}) in game ${game}, ply ${i}`);
      }
      expect(board.getFen()).toBe(startFen);
    }
    expect(totalPlies).toBeGreaterThan(50_000);
  }, 300_000);
});
