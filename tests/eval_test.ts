import { describe, expect, it } from 'vitest';
import { Board } from '../src/core/board.js';
import { START_FEN } from '../src/core/fen.js';
import { evaluate, hasNonPawnMaterial, insufficientMaterial } from '../src/eval/eval.js';
import { TEMPO } from '../src/eval/params.js';
import { BLACK, WHITE } from '../src/core/types.js';

function boardOf(fen: string): Board {
  const board = new Board();
  board.setFen(fen);
  return board;
}

function swapCase(s: string): string {
  return s
    .split('')
    .map((ch) => (ch === ch.toUpperCase() ? ch.toLowerCase() : ch.toUpperCase()))
    .join('');
}

/** Colour-mirrors a position: flip ranks, swap piece colours, side, castling rights and ep rank. */
function mirrorFen(fen: string): string {
  const [placement, side, castling, ep, half = '0', full = '1'] = fen.split(' ');
  const ranks = placement.split('/').reverse().map(swapCase).join('/');
  const newSide = side === 'w' ? 'b' : 'w';
  const swapped = swapCase(castling);
  const newCastling =
    castling === '-'
      ? '-'
      : 'KQkq'
          .split('')
          .filter((ch) => swapped.includes(ch))
          .join('');
  const newEp = ep === '-' ? '-' : ep[0] + String(9 - Number(ep[1]));
  return `${ranks} ${newSide} ${newCastling === '' ? '-' : newCastling} ${newEp} ${half} ${full}`;
}

const SYMMETRY_FENS = [
  START_FEN,
  'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
  '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
  'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
  'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
  'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2',
  '4k3/8/8/8/4P3/8/8/4K3 w - - 0 1',
  '4k3/pppp4/8/8/8/8/1PPPP3/4K3 b - - 0 1',
  '2r3k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1',
];

describe('evaluate', () => {
  it('the start position is worth exactly the tempo bonus', () => {
    expect(evaluate(boardOf(START_FEN))).toBe(TEMPO);
  });

  for (const fen of SYMMETRY_FENS) {
    it(`is colour-symmetric: ${fen}`, () => {
      const a = evaluate(boardOf(fen));
      const b = evaluate(boardOf(mirrorFen(fen)));
      expect(b).toBe(a);
    });
  }

  it('values an extra queen for the side that has it (from either perspective)', () => {
    expect(evaluate(boardOf('4k3/8/8/8/8/8/8/3QK3 w - - 0 1'))).toBeGreaterThan(800);
    expect(evaluate(boardOf('4k3/8/8/8/8/8/8/3QK3 b - - 0 1'))).toBeLessThan(-800);
  });

  it('prefers a more advanced passed pawn', () => {
    const e4 = evaluate(boardOf('4k3/8/8/8/4P3/8/8/4K3 w - - 0 1'));
    const e6 = evaluate(boardOf('4k3/8/4P3/8/8/8/8/4K3 w - - 0 1'));
    expect(e6).toBeGreaterThan(e4);
  });

  it('penalises doubled and isolated pawns', () => {
    const doubled = evaluate(boardOf('4k3/8/8/8/8/4P3/4P3/4K3 w - - 0 1'));
    const connected = evaluate(boardOf('4k3/8/8/8/8/3P4/4P3/4K3 w - - 0 1'));
    expect(connected).toBeGreaterThan(doubled);
  });
});

describe('insufficientMaterial', () => {
  it('detects dead positions', () => {
    expect(insufficientMaterial(boardOf('4k3/8/8/8/8/8/8/4K3 w - - 0 1'))).toBe(true);
    expect(insufficientMaterial(boardOf('4k3/8/8/8/8/8/8/3NK3 w - - 0 1'))).toBe(true);
    expect(insufficientMaterial(boardOf('4k3/8/8/8/8/8/8/3BK3 w - - 0 1'))).toBe(true);
    expect(insufficientMaterial(boardOf('4kb2/8/8/8/8/8/8/3NK3 w - - 0 1'))).toBe(false);
  });

  it('is false whenever a pawn, rook or queen exists', () => {
    expect(insufficientMaterial(boardOf('4k3/8/8/8/8/8/4P3/4K3 w - - 0 1'))).toBe(false);
    expect(insufficientMaterial(boardOf('4k3/8/8/8/8/8/8/3RK3 w - - 0 1'))).toBe(false);
    expect(insufficientMaterial(boardOf('4k3/8/8/8/8/8/8/3QK3 w - - 0 1'))).toBe(false);
    expect(insufficientMaterial(boardOf(START_FEN))).toBe(false);
  });
});

describe('hasNonPawnMaterial', () => {
  it('distinguishes pawn endings from positions with pieces', () => {
    const pawns = boardOf('4k3/pppp4/8/8/8/8/PPPP4/4K3 w - - 0 1');
    expect(hasNonPawnMaterial(pawns, WHITE)).toBe(false);
    expect(hasNonPawnMaterial(pawns, BLACK)).toBe(false);
    const knight = boardOf('4k3/8/8/8/8/8/8/3NK3 w - - 0 1');
    expect(hasNonPawnMaterial(knight, WHITE)).toBe(true);
    expect(hasNonPawnMaterial(knight, BLACK)).toBe(false);
  });
});
