import { afterEach, describe, expect, it } from 'vitest';
import { Board } from '../src/core/board.js';
import { START_FEN } from '../src/core/fen.js';
import { evaluate as baseEvaluate } from '../src/eval/eval.js';
import { evalNoise, evaluate, setEvalNoise } from '../src/eval/noisy.js';
import { moveToUci } from '../src/movegen/move.js';
import { parseMove } from '../src/movegen/notation.js';
import { isMateScore, mateInMoves } from '../src/search/score.js';
import { Searcher } from '../src/search/search.js';
import { DEFAULT_OPTIONS, OPTION_LINES, applyOption } from '../src/uci/options.js';
import { OPENING_MOVES, capOpeningTime } from '../src/uci/time.js';

afterEach(() => {
  setEvalNoise(0, 0);
});

function boardOf(fen: string): Board {
  const board = new Board();
  board.setFen(fen);
  return board;
}

describe('capOpeningTime', () => {
  const long = { softTimeMs: 12_000, hardTimeMs: 36_000 };

  it('cuts the soft limit to the cap and the hard limit to twice the cap', () => {
    expect(capOpeningTime(long, 1, 8000)).toEqual({ softTimeMs: 8000, hardTimeMs: 16_000 });
    expect(capOpeningTime(long, OPENING_MOVES, 8000)).toEqual({
      softTimeMs: 8000,
      hardTimeMs: 16_000,
    });
  });

  it('never raises the hard limit', () => {
    expect(capOpeningTime({ softTimeMs: 12_000, hardTimeMs: 15_000 }, 1, 8000)).toEqual({
      softTimeMs: 8000,
      hardTimeMs: 15_000,
    });
  });

  it('leaves everything else untouched (same object)', () => {
    expect(capOpeningTime(long, OPENING_MOVES + 1, 8000)).toBe(long);
    expect(capOpeningTime(long, 1, 0)).toBe(long);
    const short = { softTimeMs: 6000, hardTimeMs: 18_000 };
    expect(capOpeningTime(short, 1, 8000)).toBe(short);
    const unlimited = { softTimeMs: 0, hardTimeMs: 0 };
    expect(capOpeningTime(unlimited, 1, 8000)).toBe(unlimited);
  });
});

describe('opening options', () => {
  it('are listed and default to off', () => {
    expect(OPTION_LINES).toContain(
      'option name Opening Move Time type spin default 0 min 0 max 60000',
    );
    expect(OPTION_LINES).toContain('option name Opening Variety type spin default 0 min 0 max 30');
    expect(OPTION_LINES).toContain('option name Variety Moves type spin default 10 min 1 max 30');
    expect(DEFAULT_OPTIONS.openingMoveTime).toBe(0);
    expect(DEFAULT_OPTIONS.openingVariety).toBe(0);
  });

  it('are parsed and clamped', () => {
    const values = { ...DEFAULT_OPTIONS };
    expect(applyOption(values, 'Opening Move Time', '8000')).toEqual({
      changed: 'openingMoveTime',
    });
    expect(values.openingMoveTime).toBe(8000);
    applyOption(values, 'Opening Move Time', '999999');
    expect(values.openingMoveTime).toBe(60_000);
    applyOption(values, 'Opening Variety', '99');
    expect(values.openingVariety).toBe(30);
    applyOption(values, 'Variety Moves', '0');
    expect(values.varietyMoves).toBe(1);
    expect('error' in applyOption(values, 'Opening Variety', 'lots')).toBe(true);
  });
});

describe('evaluation noise', () => {
  const FENS = [
    START_FEN,
    'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
    'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
    'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
    'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
  ];

  it('is exactly the plain evaluation when off', () => {
    for (const fen of FENS) {
      const board = boardOf(fen);
      expect(evalNoise(board)).toBe(0);
      expect(evaluate(board)).toBe(baseEvaluate(board));
    }
  });

  it('stays within the amplitude and is deterministic for a seed', () => {
    setEvalNoise(10, 123);
    for (const fen of FENS) {
      const board = boardOf(fen);
      const noise = evalNoise(board);
      expect(Math.abs(noise)).toBeLessThanOrEqual(10);
      expect(evalNoise(board)).toBe(noise);
      expect(evaluate(board)).toBe(baseEvaluate(board) + noise);
    }
  });

  it('differs between seeds for most positions', () => {
    const noiseFor = (seed: number): number[] => {
      setEvalNoise(10, seed);
      return FENS.map((fen) => evalNoise(boardOf(fen)));
    };
    const a = noiseFor(1);
    const b = noiseFor(2);
    expect(a.filter((value, i) => value !== b[i]).length).toBeGreaterThanOrEqual(3);
  });
});

describe('search with opening variety', () => {
  it('chooses different opening moves for different seeds, always legal', () => {
    const searcher = new Searcher(4);
    const board = boardOf(START_FEN);
    const chosen = new Set<string>();
    for (let seed = 1; seed <= 16; seed++) {
      setEvalNoise(12, seed);
      searcher.newGame();
      searcher.stopFlag[0] = 0;
      const result = searcher.search(board, { maxDepth: 5 });
      const uci = moveToUci(result.bestMove);
      expect(parseMove(board, uci)).not.toBe(0);
      chosen.add(uci);
    }
    expect(chosen.size).toBeGreaterThanOrEqual(2);
  });

  it('does not hide a forced mate', () => {
    setEvalNoise(30, 5);
    const searcher = new Searcher(4);
    searcher.stopFlag[0] = 0;
    const board = boardOf('6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1');
    const result = searcher.search(board, { maxDepth: 4 });
    expect(isMateScore(result.score)).toBe(true);
    expect(mateInMoves(result.score)).toBe(1);
    expect(moveToUci(result.bestMove)).toBe('a1a8');
  });
});
