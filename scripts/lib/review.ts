/**
 * Game review: replays PGN games, asks an evaluator (Stockfish) for the score and best move of
 * every position, and measures how much each move of one player lost compared with the best move
 * ("centipawn loss"). The evaluator is injected, so all logic here is testable without an engine.
 */

import { tokenizeMovetext } from '../../src/book/pgn.js';
import { parseSan } from '../../src/book/san.js';
import { Board } from '../../src/core/board.js';
import { START_FEN } from '../../src/core/fen.js';
import { WHITE } from '../../src/core/types.js';
import { makeMove } from '../../src/movegen/make.js';
import { MoveList, moveToUci } from '../../src/movegen/move.js';
import { generateMoves } from '../../src/movegen/movegen.js';

/** Scores are clamped to +-this many centipawns (mate scores included). */
export const CP_CLAMP = 1000;
export const THRESHOLDS = { inaccuracy: 50, mistake: 100, blunder: 300 } as const;

export interface Evaluation {
  /** Score in centipawns from the point of view of the side to move. */
  scoreCp: number;
  /** Best move in UCI notation ('' if the position has no legal move). */
  bestMove: string;
}

export type Evaluator = (fen: string) => Promise<Evaluation>;

export interface ReviewGame {
  id: string;
  site: string;
  white: string;
  black: string;
  fen: string | null;
  /** SAN tokens of the main line. */
  moves: string[];
}

export function clampCp(cp: number): number {
  return Math.max(-CP_CLAMP, Math.min(CP_CLAMP, cp));
}

function tag(chunk: string, name: string): string | null {
  const match = new RegExp(`^\\[${name} "([^"]*)"\\]`, 'm').exec(chunk);
  return match === null ? null : match[1];
}

/** Splits a PGN file into standard-chess games (other variants are skipped). */
export function splitGames(text: string): ReviewGame[] {
  const games: ReviewGame[] = [];
  // Everything before the first "[Event " is not a game.
  for (const chunk of text.split(/^\[Event /m).slice(1)) {
    if ((tag(chunk, 'Variant') ?? 'Standard').toLowerCase() !== 'standard') continue;
    // The first line is the rest of the Event tag; tag lines start with "[".
    const movetext = chunk
      .split(/\r?\n/)
      .slice(1)
      .filter((line) => !line.startsWith('[') && !line.startsWith('%'))
      .join(' ');
    const site = tag(chunk, 'Site') ?? '';
    games.push({
      id: site.split('/').pop() ?? site,
      site,
      white: tag(chunk, 'White') ?? '',
      black: tag(chunk, 'Black') ?? '',
      fen: tag(chunk, 'FEN'),
      moves: tokenizeMovetext(movetext),
    });
  }
  return games;
}

export interface Step {
  fenBefore: string;
  uci: string;
  side: 'white' | 'black';
  /** Full move number of the position the move was played in. */
  moveNumber: number;
}

export interface PlayedGame {
  steps: Step[];
  finalFen: string;
}

/** Replays the SAN moves; null if the game starts from a custom FEN or a move cannot be read. */
export function playGame(game: ReviewGame): PlayedGame | null {
  if (game.fen !== null) return null;
  const board = new Board();
  board.setFen(START_FEN);
  const steps: Step[] = [];
  for (const san of game.moves) {
    const move = parseSan(board, san);
    if (move === 0) return null;
    steps.push({
      fenBefore: board.getFen(),
      uci: moveToUci(move),
      side: board.sideToMove === WHITE ? 'white' : 'black',
      moveNumber: board.fullmoveNumber,
    });
    makeMove(board, move);
  }
  return { steps, finalFen: board.getFen() };
}

/**
 * Centipawn loss of a move. `evalBefore` is the score of the position before the move for the
 * player who moved, `evalAfterOpponent` the score of the position after it for the opponent
 * (who is to move there). Moves inside an already decided position (both scores beyond +-700
 * on the same side) count as 0, because the game result no longer depended on them.
 */
export function moveLoss(evalBefore: number, evalAfterOpponent: number): number {
  const before = clampCp(evalBefore);
  const after = clampCp(-evalAfterOpponent);
  if (before >= 700 && after >= 700) return 0;
  if (before <= -700 && after <= -700) return 0;
  return Math.max(0, before - after);
}

export type Severity = 'ok' | 'inaccuracy' | 'mistake' | 'blunder';

export function classify(lossCp: number): Severity {
  if (lossCp >= THRESHOLDS.blunder) return 'blunder';
  if (lossCp >= THRESHOLDS.mistake) return 'mistake';
  if (lossCp >= THRESHOLDS.inaccuracy) return 'inaccuracy';
  return 'ok';
}

export interface ReviewedMove {
  /** 1-based ply number in the game. */
  ply: number;
  moveNumber: number;
  side: 'white' | 'black';
  played: string;
  best: string;
  lossCp: number;
  severity: Severity;
  fenBefore: string;
}

export interface GameReview {
  id: string;
  white: string;
  black: string;
  botColor: 'white' | 'black';
  moves: ReviewedMove[];
}

/** Checkmate and stalemate need no engine. */
function terminalEvaluation(fen: string): Evaluation | null {
  const board = new Board();
  board.setFen(fen);
  const list = new MoveList();
  generateMoves(board, list);
  if (list.count > 0) return null;
  return { scoreCp: board.inCheck() ? -CP_CLAMP : 0, bestMove: '' };
}

export async function reviewGame(
  game: ReviewGame,
  botName: string,
  evaluate: Evaluator,
): Promise<{ review: GameReview | null; reason: string }> {
  const botColor = game.white === botName ? 'white' : game.black === botName ? 'black' : null;
  if (botColor === null) return { review: null, reason: `${botName} did not play in this game` };
  const played = playGame(game);
  if (played === null) return { review: null, reason: 'the game could not be replayed' };

  const fens = [...played.steps.map((step) => step.fenBefore), played.finalFen];
  const cache = new Map<number, Evaluation>();
  const evaluationAt = async (index: number): Promise<Evaluation> => {
    const known = cache.get(index);
    if (known !== undefined) return known;
    const fen = fens[index];
    const result = terminalEvaluation(fen) ?? (await evaluate(fen));
    cache.set(index, result);
    return result;
  };

  const moves: ReviewedMove[] = [];
  for (let i = 0; i < played.steps.length; i++) {
    const step = played.steps[i];
    if (step.side !== botColor) continue;
    const before = await evaluationAt(i);
    const after = await evaluationAt(i + 1);
    const lossCp = step.uci === before.bestMove ? 0 : moveLoss(before.scoreCp, after.scoreCp);
    moves.push({
      ply: i + 1,
      moveNumber: step.moveNumber,
      side: step.side,
      played: step.uci,
      best: before.bestMove,
      lossCp,
      severity: classify(lossCp),
      fenBefore: step.fenBefore,
    });
  }
  return {
    review: { id: game.id, white: game.white, black: game.black, botColor, moves },
    reason: '',
  };
}

export interface PhaseStats {
  moves: number;
  /** Average centipawn loss. */
  acpl: number;
}

export interface Summary {
  games: number;
  moves: number;
  acpl: number;
  inaccuracies: number;
  mistakes: number;
  blunders: number;
  phases: { opening: PhaseStats; middlegame: PhaseStats; endgame: PhaseStats };
}

export function summarize(reviews: readonly GameReview[]): Summary {
  const sums = {
    opening: { n: 0, sum: 0 },
    middlegame: { n: 0, sum: 0 },
    endgame: { n: 0, sum: 0 },
  };
  let moves = 0;
  let total = 0;
  let inaccuracies = 0;
  let mistakes = 0;
  let blunders = 0;
  for (const review of reviews) {
    for (const move of review.moves) {
      moves++;
      total += move.lossCp;
      if (move.severity === 'inaccuracy') inaccuracies++;
      else if (move.severity === 'mistake') mistakes++;
      else if (move.severity === 'blunder') blunders++;
      const phase =
        move.moveNumber <= 12 ? 'opening' : move.moveNumber <= 30 ? 'middlegame' : 'endgame';
      sums[phase].n++;
      sums[phase].sum += move.lossCp;
    }
  }
  const stats = (p: { n: number; sum: number }): PhaseStats => ({
    moves: p.n,
    acpl: p.n === 0 ? 0 : p.sum / p.n,
  });
  return {
    games: reviews.length,
    moves,
    acpl: moves === 0 ? 0 : total / moves,
    inaccuracies,
    mistakes,
    blunders,
    phases: {
      opening: stats(sums.opening),
      middlegame: stats(sums.middlegame),
      endgame: stats(sums.endgame),
    },
  };
}
