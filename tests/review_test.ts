import { describe, expect, it } from 'vitest';
import { START_FEN } from '../src/core/fen.js';
import {
  CP_CLAMP,
  classify,
  moveLoss,
  playGame,
  reviewGame,
  splitGames,
  summarize,
  type Evaluation,
  type Evaluator,
  type GameReview,
  type ReviewGame,
} from '../scripts/lib/review.js';

const PGN = [
  '[Event "casual blitz game"]',
  '[Site "https://lichess.org/AbCdEfGh"]',
  '[White "K0miK0"]',
  '[Black "JokerAssassinBot"]',
  '[Result "0-1"]',
  '[Variant "Standard"]',
  '',
  '1. e4 { [%clk 0:05:00] } c5 { [%clk 0:05:00] } 2. Nc3 Nc6 0-1',
  '',
  '[Event "crazy game"]',
  '[Site "https://lichess.org/ZzZzZzZz"]',
  '[White "A"]',
  '[Black "B"]',
  '[Variant "Crazyhouse"]',
  '',
  '1. e4 e5 *',
  '',
].join('\n');

function game(white: string, black: string, moves: string[]): ReviewGame {
  return { id: 't', site: 'x', white, black, fen: null, moves };
}

function fakeEvaluator(table: Map<string, Evaluation>): { evaluator: Evaluator; calls: string[] } {
  const calls: string[] = [];
  const evaluator: Evaluator = (fen) => {
    calls.push(fen);
    const found = table.get(fen);
    return found === undefined
      ? Promise.reject(new Error(`unexpected position ${fen}`))
      : Promise.resolve(found);
  };
  return { evaluator, calls };
}

function fensOf(g: ReviewGame): string[] {
  const played = playGame(g);
  if (played === null) throw new Error('the test game could not be replayed');
  return [...played.steps.map((s) => s.fenBefore), played.finalFen];
}

describe('splitGames', () => {
  it('reads tags and moves, ignores comments and skips other variants', () => {
    const games = splitGames(PGN);
    expect(games).toHaveLength(1);
    expect(games[0]).toMatchObject({
      id: 'AbCdEfGh',
      white: 'K0miK0',
      black: 'JokerAssassinBot',
      fen: null,
      moves: ['e4', 'c5', 'Nc3', 'Nc6'],
    });
  });
});

describe('playGame', () => {
  it('records the position before every move', () => {
    const played = playGame(game('a', 'b', ['e4', 'e5', 'Nf3']));
    expect(played?.steps.map((s) => s.uci)).toEqual(['e2e4', 'e7e5', 'g1f3']);
    expect(played?.steps[0]).toMatchObject({ fenBefore: START_FEN, side: 'white', moveNumber: 1 });
    expect(played?.steps[1]).toMatchObject({ side: 'black', moveNumber: 1 });
    expect(played?.steps[2]).toMatchObject({ side: 'white', moveNumber: 2 });
  });

  it('returns null for an unreadable move or a custom start position', () => {
    expect(playGame(game('a', 'b', ['e4', 'Qh9']))).toBeNull();
    expect(playGame({ ...game('a', 'b', ['e4']), fen: '8/8/8/8/8/8/8/k6K w - - 0 1' })).toBeNull();
  });
});

describe('moveLoss and classify', () => {
  it('measures what the move gave up', () => {
    expect(moveLoss(30, -20)).toBe(10);
    expect(moveLoss(50, 400)).toBe(450);
    expect(moveLoss(10, -500)).toBe(0); // the move improved the position
  });

  it('clamps scores and ignores already decided positions', () => {
    expect(moveLoss(5000, -5000)).toBe(0);
    expect(moveLoss(900, -800)).toBe(0); // won before, still won
    expect(moveLoss(-900, 1000)).toBe(0); // lost before, still lost
    expect(moveLoss(CP_CLAMP, 1000)).toBe(2000 - 0);
  });

  it('classifies by the thresholds', () => {
    expect([0, 49, 50, 99, 100, 299, 300, 900].map(classify)).toEqual([
      'ok',
      'ok',
      'inaccuracy',
      'inaccuracy',
      'mistake',
      'mistake',
      'blunder',
      'blunder',
    ]);
  });
});

describe('reviewGame', () => {
  it('finds a blunder and skips games the bot did not play', async () => {
    const g = game('bot', 'opponent', ['e4', 'e5', 'Nf3', 'Nc6']);
    const f = fensOf(g);
    const table = new Map<string, Evaluation>([
      [f[0], { scoreCp: 30, bestMove: 'd2d4' }],
      [f[1], { scoreCp: -20, bestMove: 'e7e5' }],
      [f[2], { scoreCp: 50, bestMove: 'b1c3' }],
      [f[3], { scoreCp: 400, bestMove: 'b8c6' }],
    ]);
    const { evaluator, calls } = fakeEvaluator(table);
    const { review } = await reviewGame(g, 'bot', evaluator);
    expect(review?.botColor).toBe('white');
    expect(review?.moves.map((m) => m.lossCp)).toEqual([10, 450]);
    expect(review?.moves.map((m) => m.severity)).toEqual(['ok', 'blunder']);
    expect(review?.moves[1]).toMatchObject({ played: 'g1f3', best: 'b1c3', ply: 3, moveNumber: 2 });
    expect(calls).toHaveLength(4);

    const other = await reviewGame(g, 'somebody else', evaluator);
    expect(other.review).toBeNull();
  });

  it('counts a move equal to the engine move as lossless', async () => {
    const g = game('bot', 'opponent', ['e4', 'e5']);
    const f = fensOf(g);
    const table = new Map<string, Evaluation>([
      [f[0], { scoreCp: 20, bestMove: 'e2e4' }],
      [f[1], { scoreCp: 100, bestMove: 'g1f3' }], // an unrelated, inconsistent score: ignored
    ]);
    const { review } = await reviewGame(g, 'bot', fakeEvaluator(table).evaluator);
    expect(review?.moves[0].lossCp).toBe(0);
  });

  it('needs no engine for the final checkmate position', async () => {
    const g = game('opponent', 'bot', ['f3', 'e5', 'g4', 'Qh4#']);
    const f = fensOf(g);
    const table = new Map<string, Evaluation>([
      [f[1], { scoreCp: 20, bestMove: 'e7e5' }],
      [f[2], { scoreCp: -20, bestMove: 'g2g3' }],
      [f[3], { scoreCp: 900, bestMove: 'd8h4' }],
    ]);
    const { evaluator, calls } = fakeEvaluator(table);
    const { review } = await reviewGame(g, 'bot', evaluator);
    expect(review?.botColor).toBe('black');
    expect(review?.moves.map((m) => m.lossCp)).toEqual([0, 0]);
    expect(calls).toHaveLength(3); // the mate position was not sent to the engine
  });

  it('reports games that cannot be replayed', async () => {
    const { review, reason } = await reviewGame(game('bot', 'x', ['e4', 'Qh9']), 'bot', () =>
      Promise.reject(new Error('not needed')),
    );
    expect(review).toBeNull();
    expect(reason).toMatch(/replayed/);
  });
});

describe('summarize', () => {
  const move = (
    moveNumber: number,
    lossCp: number,
    severity: GameReview['moves'][number]['severity'],
  ) => ({
    ply: 1,
    moveNumber,
    side: 'white' as const,
    played: 'e2e4',
    best: 'd2d4',
    lossCp,
    severity,
    fenBefore: START_FEN,
  });

  it('computes averages, counts and phases', () => {
    const review: GameReview = {
      id: 'g',
      white: 'bot',
      black: 'x',
      botColor: 'white',
      moves: [
        move(3, 0, 'ok'),
        move(10, 60, 'inaccuracy'),
        move(20, 150, 'mistake'),
        move(40, 400, 'blunder'),
      ],
    };
    const s = summarize([review]);
    expect(s).toMatchObject({ games: 1, moves: 4, inaccuracies: 1, mistakes: 1, blunders: 1 });
    expect(s.acpl).toBeCloseTo(152.5, 5);
    expect(s.phases.opening).toEqual({ moves: 2, acpl: 30 });
    expect(s.phases.middlegame).toEqual({ moves: 1, acpl: 150 });
    expect(s.phases.endgame).toEqual({ moves: 1, acpl: 400 });
  });

  it('handles no data', () => {
    expect(summarize([]).acpl).toBe(0);
  });
});
