import { describe, expect, it } from 'vitest';
import { Board } from '../../src/core/board.js';
import { parseMove } from '../../src/movegen/notation.js';
import { MoveList } from '../../src/movegen/move.js';
import { PAWN, ROOK } from '../../src/core/types.js';
import { captureHistoryIndex, scoreMoves } from '../../src/search/ordering.js';

function scoreOf(fen: string, uci: string, captureHistory?: Int32Array): number {
  const board = new Board();
  board.setFen(fen);

  const move = parseMove(board, uci);
  if (move === 0) throw new Error(`illegal test move ${uci} in ${fen}`);

  const list = new MoveList();
  list.push(move);
  scoreMoves(board, list, 0, 0, 0, new Int32Array(2 * 4096), captureHistory);
  return list.scores[0];
}

describe('capture history ordering', () => {
  it('maps attacker, destination and victim to distinct entries', () => {
    const a = captureHistoryIndex(PAWN, 0, PAWN);
    expect(captureHistoryIndex(PAWN, 1, PAWN)).not.toBe(a);
    expect(captureHistoryIndex(ROOK, 0, PAWN)).not.toBe(a);
    expect(captureHistoryIndex(PAWN, 0, ROOK)).not.toBe(a);
  });

  it('keeps the original MVV-LVA score when capture history is absent', () => {
    const fen = '4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1';
    expect(scoreOf(fen, 'e4d5')).toBe(1_000_000 + (PAWN * 8 + (7 - PAWN)));
  });

  it('uses capture history as a bounded secondary ordering signal', () => {
    const fen = '4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1';
    const history = new Int32Array(6 * 64 * 6);
    const index = captureHistoryIndex(PAWN, 35, PAWN); // d5 = square 35
    history[index] = 8192;

    const baseline = scoreOf(fen, 'e4d5', new Int32Array(6 * 64 * 6));
    const adjusted = scoreOf(fen, 'e4d5', history);

    expect(adjusted - baseline).toBe(64);
  });

  it('does not apply capture history to capture-promotions', () => {
    const fen = '1n5k/P7/8/8/8/8/8/K7 w - - 0 1';
    const history = new Int32Array(6 * 64 * 6);
    history[captureHistoryIndex(PAWN, 57, ROOK)] = 16384; // b8

    expect(scoreOf(fen, 'a7b8q', history)).toBe(scoreOf(fen, 'a7b8q'));
  });

  it('uses a pawn as the victim for en passant', () => {
    const fen = '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1';
    const history = new Int32Array(6 * 64 * 6);
    history[captureHistoryIndex(PAWN, 43, PAWN)] = 4096; // d6

    const baseline = scoreOf(fen, 'e5d6', new Int32Array(6 * 64 * 6));
    const adjusted = scoreOf(fen, 'e5d6', history);

    expect(adjusted - baseline).toBe(32);
  });
});
