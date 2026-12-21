import { describe, expect, it } from 'vitest';
import { Board } from '../../src/core/board.js';
import { QUEEN, BISHOP, KNIGHT, ROOK } from '../../src/core/types.js';
import {
  FLAG_CAPTURE,
  FLAG_CASTLE_K,
  FLAG_DOUBLE_PUSH,
  FLAG_EP,
  FLAG_QUIET,
  MoveList,
  encodeMove,
  isCapture,
  isCastle,
  isPromotion,
  moveFlags,
  moveFrom,
  movePromo,
  moveTo,
  moveToUci,
} from '../../src/movegen/move.js';
import { generateMoves } from '../../src/movegen/movegen.js';
import { parseMove } from '../../src/movegen/notation.js';

function boardOf(fen: string): Board {
  const board = new Board();
  board.setFen(fen);
  return board;
}

function movesOf(fen: string, capturesOnly = false): string[] {
  const board = boardOf(fen);
  const list = new MoveList();
  generateMoves(board, list, capturesOnly);
  return list.toArray().map(moveToUci).sort();
}

describe('move encoding', () => {
  it('round-trips all fields', () => {
    const m = encodeMove(12, 28, 0, FLAG_DOUBLE_PUSH);
    expect(moveFrom(m)).toBe(12);
    expect(moveTo(m)).toBe(28);
    expect(movePromo(m)).toBe(0);
    expect(moveFlags(m)).toBe(FLAG_DOUBLE_PUSH);
    expect(moveToUci(m)).toBe('e2e4');
    expect(m).toBeGreaterThan(0);
  });

  it('encodes promotions, captures and castling', () => {
    const q = encodeMove(48, 56, QUEEN, FLAG_QUIET);
    expect(moveToUci(q)).toBe('a7a8q');
    expect(isPromotion(q)).toBe(true);
    expect(isCapture(q)).toBe(false);
    expect(moveToUci(encodeMove(48, 57, KNIGHT, FLAG_CAPTURE))).toBe('a7b8n');
    expect(moveToUci(encodeMove(48, 57, BISHOP, FLAG_CAPTURE))).toBe('a7b8b');
    expect(moveToUci(encodeMove(48, 57, ROOK, FLAG_CAPTURE))).toBe('a7b8r');
    expect(isCapture(encodeMove(48, 57, ROOK, FLAG_CAPTURE))).toBe(true);
    expect(isCapture(encodeMove(36, 43, 0, FLAG_EP))).toBe(true);
    const castle = encodeMove(4, 6, 0, FLAG_CASTLE_K);
    expect(moveToUci(castle)).toBe('e1g1');
    expect(isCastle(castle)).toBe(true);
    expect(isCapture(castle)).toBe(false);
  });
});

describe('MoveList', () => {
  it('push / contains / clear', () => {
    const list = new MoveList();
    const m = encodeMove(1, 18, 0, FLAG_QUIET);
    expect(list.contains(m)).toBe(false);
    list.push(m);
    expect(list.count).toBe(1);
    expect(list.contains(m)).toBe(true);
    expect(list.toArray()).toEqual([m]);
    list.clear();
    expect(list.count).toBe(0);
  });
});

describe('move generation', () => {
  it('start position has the 20 expected moves', () => {
    const moves = movesOf('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    expect(moves).toHaveLength(20);
    expect(moves).toContain('e2e4');
    expect(moves).toContain('e2e3');
    expect(moves).toContain('g1f3');
    expect(moves).toContain('b1c3');
    expect(moves).not.toContain('e1e2');
  });

  it("recognises checkmate (fool's mate)", () => {
    const fen = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
    expect(movesOf(fen)).toHaveLength(0);
    expect(boardOf(fen).inCheck()).toBe(true);
  });

  it('recognises stalemate', () => {
    const fen = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';
    expect(movesOf(fen)).toHaveLength(0);
    expect(boardOf(fen).inCheck()).toBe(false);
  });

  it('double check allows only king moves', () => {
    const moves = movesOf('4k3/8/8/8/1b6/5n2/8/4K3 w - - 0 1');
    expect(moves).toEqual(['e1d1', 'e1e2', 'e1f1', 'e1f2']);
  });

  it('a pinned rook can only move along the pin line', () => {
    const moves = movesOf('4k3/4r3/8/8/8/8/4R3/4K3 w - - 0 1');
    expect(moves).toHaveLength(9);
    const rookMoves = moves.filter((m) => m.startsWith('e2'));
    expect(rookMoves).toEqual(['e2e3', 'e2e4', 'e2e5', 'e2e6', 'e2e7']);
  });

  it('a pinned knight cannot move', () => {
    const moves = movesOf('4k3/4r3/8/8/8/4N3/8/4K3 w - - 0 1');
    expect(moves.filter((m) => m.startsWith('e3'))).toEqual([]);
  });

  it('a king cannot step along the line of a checking slider', () => {
    const moves = movesOf('4k3/8/8/8/8/8/8/r3K3 w - - 0 1');
    expect(moves).not.toContain('e1f1');
    expect(moves).not.toContain('e1d1');
    expect(moves).toContain('e1e2');
  });

  it('a king can capture an undefended checker but not a defended one', () => {
    // Queen on e2 undefended.
    expect(movesOf('4k3/8/8/8/8/8/4q3/4K3 w - - 0 1')).toContain('e1e2');
    // Queen on e2 defended by the bishop on c4 (c4-d3-e2).
    expect(movesOf('4k3/8/8/8/2b5/8/4q3/4K3 w - - 0 1')).not.toContain('e1e2');
  });

  it('check evasion: block or capture with other pieces', () => {
    // Rook check on the first rank from h1: the rook on a3 cannot help, so it must not move.
    const moves = movesOf('4k3/8/8/8/8/R7/8/4K2r w - - 0 1');
    expect(moves).not.toContain('a3a4');
    // Rook check on the e-file: the rook on a3 can block on e3.
    const moves2 = movesOf('4k3/8/8/8/4r3/R7/8/4K3 w - - 0 1');
    expect(moves2).toContain('a3e3');
    expect(moves2).not.toContain('a3a4');
  });

  it('generates all four promotions', () => {
    const moves = movesOf('8/P6k/8/8/8/8/8/K7 w - - 0 1');
    expect(moves).toHaveLength(7);
    for (const p of ['q', 'r', 'b', 'n']) expect(moves).toContain(`a7a8${p}`);
  });

  it('generates capture-promotions', () => {
    const moves = movesOf('1n5k/P7/8/8/8/8/8/K7 w - - 0 1');
    for (const p of ['q', 'r', 'b', 'n']) {
      expect(moves).toContain(`a7a8${p}`);
      expect(moves).toContain(`a7b8${p}`);
    }
  });

  it('generates en passant', () => {
    expect(movesOf('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1')).toContain('e5d6');
  });

  it('rejects en passant that exposes the king along the rank', () => {
    const moves = movesOf('8/8/8/KPp4r/8/8/8/7k w - c6 0 1');
    expect(moves).not.toContain('b5c6');
    expect(moves).toContain('b5b6');
  });

  it('allows en passant that captures a pawn giving check', () => {
    // The white pawn on e4 (just pushed e2-e4) checks the black king on d5.
    const fen = '8/8/8/3k4/3pP3/8/8/4K3 b - e3 0 1';
    expect(boardOf(fen).inCheck()).toBe(true);
    const moves = movesOf(fen);
    expect(moves).toContain('d4e3'); // en passant removes the checker
    expect(moves).toContain('d5e4'); // king takes the (undefended) checker
    expect(moves).not.toContain('d4d3'); // does not address the check
  });

  describe('castling', () => {
    it('is generated when the path is clear and safe', () => {
      const moves = movesOf('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
      expect(moves).toContain('e1g1');
      expect(moves).toContain('e1c1');
      const black = movesOf('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1');
      expect(black).toContain('e8g8');
      expect(black).toContain('e8c8');
    });

    it('is not allowed through an attacked square', () => {
      const moves = movesOf('4kr2/8/8/8/8/8/8/R3K2R w KQ - 0 1');
      expect(moves).not.toContain('e1g1');
      expect(moves).toContain('e1c1');
    });

    it('is not allowed out of check', () => {
      const moves = movesOf('4r1k1/8/8/8/8/8/8/R3K2R w KQ - 0 1');
      expect(moves).not.toContain('e1g1');
      expect(moves).not.toContain('e1c1');
    });

    it('queenside castling is allowed when only the b-file square is attacked', () => {
      expect(movesOf('1r4k1/8/8/8/8/8/8/R3K2R w KQ - 0 1')).toContain('e1c1');
    });

    it('is not allowed with a piece in the way', () => {
      const moves = movesOf('4k3/8/8/8/8/8/8/RN2K1NR w KQ - 0 1');
      expect(moves).not.toContain('e1g1');
      expect(moves).not.toContain('e1c1');
    });

    it('is not allowed without rights', () => {
      const moves = movesOf('r3k2r/8/8/8/8/8/8/R3K2R w kq - 0 1');
      expect(moves).not.toContain('e1g1');
      expect(moves).not.toContain('e1c1');
    });
  });

  describe('captures-only mode', () => {
    it('returns captures but no quiet moves or castling (Kiwipete)', () => {
      const fen = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
      const full = movesOf(fen);
      const caps = movesOf(fen, true);
      expect(caps.length).toBeGreaterThan(0);
      expect(caps.length).toBeLessThan(full.length);
      for (const m of caps) expect(full).toContain(m);
      for (const m of ['e5f7', 'f3f6', 'f3h3', 'e2a6', 'g2h3']) expect(caps).toContain(m);
      expect(caps).not.toContain('e1g1');
      expect(caps).not.toContain('e2d3');
    });

    it('includes queen promotions only, not underpromotions', () => {
      const caps = movesOf('1n5k/P7/8/8/8/8/8/K7 w - - 0 1', true);
      expect(caps).toContain('a7b8q');
      expect(caps).toContain('a7a8q');
      expect(caps).not.toContain('a7a8n');
      expect(caps).not.toContain('a7b8n');
      expect(caps).not.toContain('a1a2');
    });

    it('is empty when the only legal moves are quiet evasions (check by bishop)', () => {
      // Chess Programming Wiki position 4: white is in check from the bishop on b6.
      const fen = 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1';
      expect(boardOf(fen).inCheck()).toBe(true);
      expect(movesOf(fen)).toHaveLength(6);
      expect(movesOf(fen, true)).toHaveLength(0);
    });
  });
});

describe('parseMove', () => {
  it('returns the legal move with its flags', () => {
    const board = boardOf('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    const m = parseMove(board, 'e2e4');
    expect(m).not.toBe(0);
    expect(moveFlags(m)).toBe(FLAG_DOUBLE_PUSH);
    const ep = parseMove(boardOf('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1'), 'e5d6');
    expect(moveFlags(ep)).toBe(FLAG_EP);
  });

  it('returns 0 for illegal or malformed moves', () => {
    const board = boardOf('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    expect(parseMove(board, 'e2e5')).toBe(0);
    expect(parseMove(board, 'e7e5')).toBe(0);
    expect(parseMove(board, 'zz')).toBe(0);
    expect(parseMove(board, '')).toBe(0);
  });
});
