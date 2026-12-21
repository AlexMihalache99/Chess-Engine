import { describe, expect, it } from 'vitest';
import { Board } from '../../src/core/board.js';
import { START_FEN } from '../../src/core/fen.js';
import { divide, perft } from '../../src/movegen/perft.js';

interface PerftCase {
  name: string;
  fen: string;
  /** nodes[d - 1] = expected leaf count at depth d (Chess Programming Wiki "Perft Results"). */
  nodes: readonly number[];
  /** Depths 1..ciDepth always run; deeper ones only with PERFT_DEEP=1. */
  ciDepth: number;
}

const POS4 = 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1';
const POS4_MIRRORED = 'r2q1rk1/pP1p2pp/Q4n2/bbp1p3/Np6/1B3NBn/pPPP1PPP/R3K2R b KQ - 0 1';

const CASES: readonly PerftCase[] = [
  {
    name: 'startpos',
    fen: START_FEN,
    nodes: [20, 400, 8902, 197281, 4865609, 119060324],
    ciDepth: 5,
  },
  {
    name: 'position 2 (Kiwipete)',
    fen: 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    nodes: [48, 2039, 97862, 4085603, 193690690],
    ciDepth: 4,
  },
  {
    name: 'position 3',
    fen: '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
    nodes: [14, 191, 2812, 43238, 674624, 11030083],
    ciDepth: 6,
  },
  { name: 'position 4', fen: POS4, nodes: [6, 264, 9467, 422333, 15833292], ciDepth: 5 },
  {
    name: 'position 4 (colour-mirrored)',
    fen: POS4_MIRRORED,
    nodes: [6, 264, 9467, 422333, 15833292],
    ciDepth: 5,
  },
  {
    name: 'position 5',
    fen: 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
    nodes: [44, 1486, 62379, 2103487, 89941194],
    ciDepth: 4,
  },
  {
    name: 'position 6',
    fen: 'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
    nodes: [46, 2079, 89890, 3894594, 164075551],
    ciDepth: 4,
  },
];

const DEEP = process.env.PERFT_DEEP === '1';

function boardOf(fen: string): Board {
  const board = new Board();
  board.setFen(fen);
  return board;
}

describe('perft', () => {
  for (const c of CASES) {
    it(`${c.name}: depths 1..${c.ciDepth}`, () => {
      const board = boardOf(c.fen);
      const fenBefore = board.getFen();
      for (let d = 1; d <= c.ciDepth; d++) {
        expect(perft(board, d), `depth ${d}`).toBe(c.nodes[d - 1]);
      }
      expect(board.getFen()).toBe(fenBefore);
      expect(board.ply).toBe(0);
    });

    it.skipIf(!DEEP)(
      `${c.name}: depths ${c.ciDepth + 1}..${c.nodes.length} (PERFT_DEEP=1)`,
      () => {
        const board = boardOf(c.fen);
        for (let d = c.ciDepth + 1; d <= c.nodes.length; d++) {
          expect(perft(board, d), `depth ${d}`).toBe(c.nodes[d - 1]);
        }
      },
      1_800_000,
    );
  }
});

describe('divide', () => {
  it('lists every root move and sums to perft', () => {
    const board = boardOf(START_FEN);
    const entries = divide(board, 1);
    expect(entries).toHaveLength(20);
    for (const e of entries) expect(e.nodes).toBe(1);

    const entries3 = divide(board, 3);
    expect(entries3).toHaveLength(20);
    expect(entries3.reduce((sum, e) => sum + e.nodes, 0)).toBe(8902);
    expect(board.getFen()).toBe(START_FEN);
  });

  it('rejects depth < 1', () => {
    expect(() => divide(boardOf(START_FEN), 0)).toThrow(RangeError);
  });
});
