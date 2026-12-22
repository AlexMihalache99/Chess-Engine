import { describe, expect, it } from 'vitest';
import { Board } from '../../src/core/board.js';
import { parseMove } from '../../src/movegen/notation.js';
import { see } from '../../src/search/see.js';

function seeOf(fen: string, uci: string): number {
  const board = new Board();
  board.setFen(fen);
  const move = parseMove(board, uci);
  if (move === 0) throw new Error(`illegal test move ${uci} in ${fen}`);
  return see(board, move);
}

describe('see', () => {
  it('quiet moves to safe squares are worth 0', () => {
    expect(seeOf('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'e2e4')).toBe(0);
  });

  it('wins an undefended pawn', () => {
    expect(seeOf('1k1r4/1pp4p/p7/4p3/8/P5P1/1PP4P/2K1R3 w - - 0 1', 'e1e5')).toBe(100);
  });

  it('does not count an illegal king recapture onto a defended square', () => {
    expect(seeOf('4k3/3p4/4P3/8/3R4/8/8/4K3 w - - 0 1', 'd4d7')).toBe(100);
  });

  it('pawn takes a pawn that is defended only by the queen: even trade', () => {
    expect(seeOf('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', 'e4d5')).toBe(0);
  });

  it('queen takes a pawn defended by a pawn: loses the queen for a pawn', () => {
    expect(seeOf('4k3/8/3p4/4p3/8/8/7Q/4K3 w - - 0 1', 'h2e5')).toBe(-800);
  });

  it('follows the whole x-ray exchange sequence (CPW example)', () => {
    expect(seeOf('1k1r3q/1ppn3p/p4b2/4p3/8/P2N2P1/1PP1R1BP/2K1Q3 w - - 0 1', 'd3e5')).toBe(-220);
  });

  it('a quiet move onto an attacked square loses the piece', () => {
    expect(seeOf('4k3/8/2p5/8/8/8/8/3QK3 w - - 0 1', 'd1d5')).toBe(-900);
  });

  it('counts the promotion gain', () => {
    expect(seeOf('1n5k/P7/8/8/8/8/8/K7 w - - 0 1', 'a7b8q')).toBe(1120);
  });

  it('handles en passant (the captured pawn is the victim)', () => {
    expect(seeOf('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1', 'e5d6')).toBe(100);
  });
});
