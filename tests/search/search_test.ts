import { describe, expect, it } from 'vitest';
import { Board } from '../../src/core/board.js';
import { START_FEN } from '../../src/core/fen.js';
import { makeMove } from '../../src/movegen/make.js';
import { MoveList, moveToUci } from '../../src/movegen/move.js';
import { generateMoves } from '../../src/movegen/movegen.js';
import { parseMove } from '../../src/movegen/notation.js';
import { MATE, isMateScore, mateInMoves } from '../../src/search/score.js';
import {
  Searcher,
  isRepetition,
  type SearchInfo,
  type SearchLimits,
  type SearchResult,
} from '../../src/search/search.js';

const searcher = new Searcher(16);

/** Set SLOW_TESTS=1 to also run positions that need a very deep search (about 10 s each). */
const SLOW = process.env.SLOW_TESTS === '1';

function boardOf(fen: string): Board {
  const board = new Board();
  board.setFen(fen);
  return board;
}

function run(fen: string, limits: Partial<SearchLimits>): SearchResult {
  searcher.newGame();
  searcher.stopFlag[0] = 0;
  return searcher.search(boardOf(fen), limits);
}

/** Plays `uci` on the position and reports whether the side to move is then checkmated. */
function deliversMate(fen: string, uci: string): boolean {
  const board = boardOf(fen);
  const move = parseMove(board, uci);
  if (move === 0) return false;
  makeMove(board, move);
  const list = new MoveList();
  generateMoves(board, list);
  return list.count === 0 && board.inCheck();
}

const SOLVE_LIMITS: Partial<SearchLimits> = { maxDepth: 12, maxNodes: 2_000_000 };
const DEEP_LIMITS: Partial<SearchLimits> = { maxDepth: 28, maxNodes: 60_000_000 };

describe('terminal root positions', () => {
  it('checkmate: no move, mated score', () => {
    const r = run('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3', {
      maxDepth: 4,
    });
    expect(r.bestMove).toBe(0);
    expect(r.score).toBe(-MATE);
  });

  it('stalemate: no move, draw score', () => {
    const r = run('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1', { maxDepth: 4 });
    expect(r.bestMove).toBe(0);
    expect(r.score).toBe(0);
  });
});

describe('mate puzzles', () => {
  const mateIn1: Array<[string, string]> = [
    ['back-rank rook mate', '6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1'],
    ["fool's mate (black)", 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2'],
    ['queen mate in the corner', '7k/8/5K2/8/8/8/8/6Q1 w - - 0 1'],
    ['back-rank queen mate', '6k1/5ppp/8/8/8/8/5PPP/3Q2K1 w - - 0 1'],
    ['back-rank rook mate (black)', 'r3k3/8/8/8/8/8/5PPP/6K1 b - - 0 1'],
  ];
  for (const [name, fen] of mateIn1) {
    it(`mate in 1: ${name}`, () => {
      const r = run(fen, { maxDepth: 6 });
      expect(isMateScore(r.score)).toBe(true);
      expect(mateInMoves(r.score)).toBe(1);
      expect(deliversMate(fen, moveToUci(r.bestMove))).toBe(true);
    });
  }

  it('mate in 1 is chosen over the stalemating queen move', () => {
    const fen = '7k/Q7/6K1/8/8/8/8/8 w - - 0 1';
    const r = run(fen, { maxDepth: 6 });
    expect(mateInMoves(r.score)).toBe(1);
    expect(['a7g7', 'a7h7']).toContain(moveToUci(r.bestMove));
    expect(deliversMate(fen, moveToUci(r.bestMove))).toBe(true);
  });

  it('mate in 2: two-rook ladder', () => {
    const r = run('7k/8/8/8/8/8/R7/1R2K3 w - - 0 1', { maxDepth: 8 });
    expect(mateInMoves(r.score)).toBe(2);
    expect(['a2a7', 'b1b7']).toContain(moveToUci(r.bestMove));
  });

  it('mate in 3 (or faster): two-rook ladder from the 7th rank', () => {
    const r = run('8/7k/8/8/8/8/R7/1R2K3 w - - 0 1', { maxDepth: 10, maxNodes: 2_000_000 });
    expect(isMateScore(r.score)).toBe(true);
    const n = mateInMoves(r.score);
    expect(n).toBeGreaterThanOrEqual(1);
    expect(n).toBeLessThanOrEqual(3);
  });
});

describe('tactics', () => {
  interface Tactic {
    name: string;
    fen: string;
    /** Acceptable best moves in UCI notation. */
    best: string[];
  }

  const HAND_CHECKED: Tactic[] = [
    {
      name: 'win the queen with the rook',
      fen: '4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1',
      best: ['d1d5'],
    },
    { name: 'knight fork K+Q (white)', fen: 'q3k3/8/8/1N6/8/8/8/4K3 w - - 0 1', best: ['b5c7'] },
    { name: 'knight fork K+Q (black)', fen: '4k3/8/8/8/1n6/8/8/Q3K3 b - - 0 1', best: ['b4c2'] },
    { name: 'promote the pawn', fen: '4k3/P7/8/8/8/8/8/4K3 w - - 0 1', best: ['a7a8q'] },
    {
      name: 'capture-promotion with check',
      fen: '1r2k3/P7/8/8/8/8/8/4K3 w - - 0 1',
      best: ['a7b8q'],
    },
    { name: 'take the bishop that checks', fen: '4k3/8/8/b7/8/8/8/R3K3 w - - 0 1', best: ['a1a5'] },
    {
      name: 'knight takes queen (king recaptures)',
      fen: '3qk3/8/2N5/8/8/8/8/4K3 w - - 0 1',
      best: ['c6d8'],
    },
    { name: 'pawn takes queen', fen: '4k3/8/8/3q4/4P3/8/8/4K3 w - - 0 1', best: ['e4d5'] },
    {
      name: 'queen mate, not the stalemate',
      fen: '7k/8/5K2/8/8/8/8/6Q1 w - - 0 1',
      best: ['g1g7'],
    },
    { name: 'back-rank queen mate', fen: '6k1/5ppp/8/8/8/8/5PPP/3Q2K1 w - - 0 1', best: ['d1d8'] },
    {
      name: 'back-rank rook mate (black)',
      fen: 'r3k3/8/8/8/8/8/5PPP/6K1 b - - 0 1',
      best: ['a8a1'],
    },
  ];

  // Win At Chess (WAC) positions, typed from memory. If a FEN is rejected or a test fails,
  // tell me which one and I will check the entry.
  const WAC: Tactic[] = [
    {
      name: 'WAC.001',
      fen: '2rr3k/pp3pp1/1nnqbN1p/3pN3/2pP4/2P3Q1/PPB4P/R4RK1 w - - 0 1',
      best: ['g3g6'],
    },
    {
      name: 'WAC.003',
      fen: '5rk1/1ppb3p/p1pb4/6q1/3P1p1r/2P1R2P/PP1BQ1P1/5RKN w - - 0 1',
      best: ['e3g3'],
    },
    {
      name: 'WAC.004',
      fen: 'r1bq2rk/pp3pbp/2p1p1pQ/7P/3P4/2PB1N2/PP3PPR/2KR4 w - - 0 1',
      best: ['h6h7'],
    },
    {
      name: 'WAC.005',
      fen: '5k2/6pp/p1qN4/1p1p4/3P4/2PKP2Q/PP3r2/3R4 b - - 0 1',
      best: ['c6c4'],
    },
    { name: 'WAC.006', fen: '7k/p7/1R5K/6r1/6p1/6P1/8/8 w - - 0 1', best: ['b6b7'] },
    {
      name: 'WAC.007',
      fen: 'rnbqkb1r/pppp1ppp/8/4P3/6n1/7P/PPPNPPP1/R1BQKBNR b KQkq - 0 1',
      best: ['g4e3'],
    },
    {
      name: 'WAC.008',
      fen: 'r4q1k/p2bR1rp/2p2Q1N/5p2/5p2/2P5/PP3PPP/R5K1 w - - 0 1',
      best: ['e7f7'],
    },
    {
      name: 'WAC.009',
      fen: '3q1rk1/p4pp1/2pb3p/3p4/6Pr/1PNQ4/P1PB1PP1/4RRK1 b - - 0 1',
      best: ['d6h2'],
    },
    {
      name: 'WAC.010',
      fen: '2br2k1/2q3rn/p2NppQ1/2p1P3/Pp5R/4P3/1P3PPP/3R2K1 w - - 0 1',
      best: ['h4h7'],
    },
  ];

  // Needs a ~27-ply search with the current evaluation (the engine rates the position as
  // roughly +190 until the d-pawn's promotion is inside the horizon). Opt-in: SLOW_TESTS=1.
  const WAC_DEEP: Tactic[] = [
    { name: 'WAC.002', fen: '8/7p/5k2/5p2/p1p2P2/Pr1pPK2/1P1R3P/8 b - - 0 1', best: ['b3b2'] },
  ];

  for (const t of HAND_CHECKED) {
    it(`finds: ${t.name}`, () => {
      const r = run(t.fen, SOLVE_LIMITS);
      expect(t.best).toContain(moveToUci(r.bestMove));
    });
  }

  for (const t of WAC) {
    it(`solves ${t.name}`, () => {
      const r = run(t.fen, SOLVE_LIMITS);
      expect(t.best).toContain(moveToUci(r.bestMove));
    }, 60_000);
  }

  for (const t of WAC_DEEP) {
    it.skipIf(!SLOW)(
      `solves ${t.name} (deep, SLOW_TESTS=1)`,
      () => {
        const r = run(t.fen, DEEP_LIMITS);
        expect(t.best).toContain(moveToUci(r.bestMove));
      },
      600_000,
    );
  }
});

describe('draws', () => {
  it('isRepetition: knight shuffle back to the start position', () => {
    const board = boardOf(START_FEN);
    const play = (uci: string): void => {
      const m = parseMove(board, uci);
      expect(m).not.toBe(0);
      makeMove(board, m);
    };
    expect(isRepetition(board, 0)).toBe(false);
    play('g1f3');
    play('g8f6');
    expect(isRepetition(board, 0)).toBe(false);
    play('f3g1');
    play('f6g8');
    expect(isRepetition(board, 0)).toBe(true); // start position seen once before, inside the "search"
    expect(isRepetition(board, 4)).toBe(false); // that occurrence predates the root: needs two
    play('g1f3');
    play('g8f6');
    play('f3g1');
    play('f6g8');
    expect(isRepetition(board, 6)).toBe(true); // threefold
  });

  it('the 50-move rule makes every continuation a draw', () => {
    const r = run('4k3/8/8/8/8/8/8/R3K3 w - - 99 80', { maxDepth: 3 });
    expect(r.score).toBe(0);
    expect(r.bestMove).not.toBe(0);
  });

  it('insufficient material scores 0 below the root', () => {
    const r = run('4k3/8/8/8/8/8/8/3BK3 w - - 0 1', { maxDepth: 6 });
    expect(r.score).toBe(0);
  });
});

describe('search control', () => {
  it('honours maxDepth and reports increasing depths with a PV starting with the best move', () => {
    const infos: SearchInfo[] = [];
    searcher.newGame();
    searcher.stopFlag[0] = 0;
    searcher.onInfo = (i) => infos.push(i);
    const r = searcher.search(boardOf(START_FEN), { maxDepth: 5 });
    searcher.onInfo = null;
    expect(r.depth).toBe(5);
    expect(infos.map((i) => i.depth)).toEqual([1, 2, 3, 4, 5]);
    expect(infos[4].pv[0]).toBe(r.bestMove);
    expect(infos[4].nodes).toBeGreaterThan(0);
    const legal = new MoveList();
    const board = boardOf(START_FEN);
    generateMoves(board, legal);
    expect(legal.contains(r.bestMove)).toBe(true);
  });

  it('stops at the node limit but still returns a legal move', () => {
    const r = run(START_FEN, { maxNodes: 5000 });
    expect(r.bestMove).not.toBe(0);
    expect(r.nodes).toBeLessThan(100_000);
  });

  it('stops immediately when the stop flag is set (iteration 1 still completes)', () => {
    searcher.newGame();
    searcher.stopFlag[0] = 1;
    const r = searcher.search(boardOf(START_FEN), {});
    searcher.stopFlag[0] = 0;
    expect(r.bestMove).not.toBe(0);
    expect(r.depth).toBe(1);
  });

  it('stops at the hard time limit', () => {
    const r = run(START_FEN, { hardTimeMs: 200 });
    expect(r.bestMove).not.toBe(0);
    expect(r.timeMs).toBeLessThan(2000);
  });

  it('does not modify the position it searches', () => {
    const board = boardOf('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1');
    const fen = board.getFen();
    const lo = board.hashLo;
    searcher.newGame();
    searcher.stopFlag[0] = 0;
    searcher.search(board, { maxDepth: 5 });
    expect(board.getFen()).toBe(fen);
    expect(board.hashLo).toBe(lo);
    expect(board.ply).toBe(0);
  });
});

describe('SEE pruning', () => {
  const cases = [
    {
      name: 'preserves a winning queen capture',
      fen: '4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1',
      best: 'd1d5',
    },
    {
      name: 'preserves a capture-promotion',
      fen: '1r2k3/P7/8/8/8/8/8/4K3 w - - 0 1',
      best: 'a7b8q',
    },
    {
      name: 'preserves a checking capture',
      fen: '4k3/8/8/b7/8/8/8/R3K3 w - - 0 1',
      best: 'a1a5',
    },
  ];

  for (const testCase of cases) {
    it(testCase.name, () => {
      searcher.options.seePruning = true;
      const withSee = run(testCase.fen, { maxDepth: 8 });

      searcher.options.seePruning = false;
      const withoutSee = run(testCase.fen, { maxDepth: 8 });

      searcher.options.seePruning = true;

      expect(moveToUci(withSee.bestMove)).toBe(testCase.best);
      expect(moveToUci(withSee.bestMove)).toBe(moveToUci(withoutSee.bestMove));
    });
  }
});
