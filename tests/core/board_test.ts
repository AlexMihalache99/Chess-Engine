import { describe, expect, it } from 'vitest';
import { Board } from '../../src/core/board.js';
import { BLACK, WHITE, parseSquare } from '../../src/core/types.js';

function boardOf(fen: string): Board {
  const board = new Board();
  board.setFen(fen);
  return board;
}

describe('isSquareAttacked', () => {
  it('start position: pawns and knights cover the third rank', () => {
    const b = boardOf('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    expect(b.isSquareAttacked(parseSquare('f3'), WHITE)).toBe(true);
    expect(b.isSquareAttacked(parseSquare('e3'), WHITE)).toBe(true);
    expect(b.isSquareAttacked(parseSquare('e4'), WHITE)).toBe(false);
    expect(b.isSquareAttacked(parseSquare('e6'), BLACK)).toBe(true);
    expect(b.isSquareAttacked(parseSquare('e5'), BLACK)).toBe(false);
    // pieces defending their own side count as attacking the square they stand on
    expect(b.isSquareAttacked(parseSquare('e1'), WHITE)).toBe(true);
  });

  it('sliders are blocked by intervening pieces', () => {
    const open = boardOf('4k3/8/8/8/4r3/8/8/4K3 w - - 0 1');
    expect(open.isSquareAttacked(parseSquare('e1'), BLACK)).toBe(true);
    const blocked = boardOf('4k3/8/8/8/4r3/8/4P3/4K3 w - - 0 1');
    expect(blocked.isSquareAttacked(parseSquare('e2'), BLACK)).toBe(true);
    expect(blocked.isSquareAttacked(parseSquare('e1'), BLACK)).toBe(false);
  });
});

describe('inCheck', () => {
  it('detects checks by every piece type', () => {
    expect(boardOf('4k3/8/8/8/4r3/8/8/4K3 w - - 0 1').inCheck()).toBe(true); // rook
    expect(boardOf('4k3/8/8/8/8/8/3b4/4K3 w - - 0 1').inCheck()).toBe(true); // bishop
    expect(boardOf('4k3/8/8/8/8/5n2/8/4K3 w - - 0 1').inCheck()).toBe(true); // knight
    expect(boardOf('4k3/8/8/8/8/8/3p4/4K3 w - - 0 1').inCheck()).toBe(true); // pawn
    expect(boardOf('4k3/8/8/8/8/8/4q3/4K3 w - - 0 1').inCheck()).toBe(true); // queen adjacent
  });

  it('is false when the king is safe', () => {
    expect(boardOf('4k3/8/8/8/4r3/8/4P3/4K3 w - - 0 1').inCheck()).toBe(false);
    expect(
      boardOf('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1').inCheck(),
    ).toBe(false);
  });

  it('works for black to move', () => {
    expect(boardOf('4k3/4R3/8/8/8/8/8/4K3 b - - 0 1').inCheck()).toBe(true);
  });
});

describe('toString', () => {
  it('includes the board diagram and the FEN', () => {
    const text = boardOf('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1').toString();
    expect(text).toContain('8  r n b q k b n r');
    expect(text).toContain('a b c d e f g h');
    expect(text).toContain('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  });
});
