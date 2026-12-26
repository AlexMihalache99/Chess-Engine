/**
 * Move ordering.
 *
 * Score bands (higher is searched first):
 *   2,000,000   transposition-table move
 *   1,000,000+  captures that are not losing by SEE, ordered by MVV-LVA; queen promotions on top
 *     900,000   first killer, 800,000 second killer
 *   -16384..16384 quiet moves by history heuristic
 *  -1,000,000+  captures that lose material by SEE (tried after all quiets)
 *  -2,000,000   underpromotions
 *
 * SEE is only computed when the capturer is worth more than the victim (otherwise the capture
 * cannot lose material on the first exchange), keeping ordering cheap.
 *
 * History uses the "gravity" update, which keeps every entry within +-MAX_HISTORY_SCORE.
 */

import type { Board } from '../core/board.js';
import { PAWN, QUEEN, typeOf } from '../core/types.js';
import {
  FLAG_CAPTURE,
  FLAG_EP,
  isPromotion,
  moveFlags,
  moveFrom,
  moveTo,
  type MoveList,
} from '../movegen/move.js';
import { SEE_VALUE, see } from './see.js';

const SCORE_TT = 2_000_000;
const SCORE_GOOD_CAPTURE = 1_000_000;
const SCORE_KILLER1 = 900_000;
const SCORE_KILLER2 = 800_000;
const SCORE_BAD_CAPTURE = -1_000_000;
const SCORE_UNDERPROMOTION = -2_000_000;

export const MAX_HISTORY_SCORE = 16384;

function mvvLva(victim: number, attacker: number): number {
  return victim * 8 + (7 - attacker);
}

export function captureHistoryIndex(attacker: number, to: number, victim: number): number {
  return (attacker * 64 + to) * 6 + victim;
}

/**
 * Scores every move in `list`. `history` is indexed color * 4096 + (move & 4095), where the
 * low 12 bits of a move are exactly from | to << 6.
 */
export function scoreMoves(
  board: Board,
  list: MoveList,
  ttMove: number,
  killer1: number,
  killer2: number,
  history: Int32Array,
  captureHistory?: Int32Array,
): void {
  const color = board.sideToMove;
  for (let i = 0; i < list.count; i++) {
    const m = list.moves[i];
    let s: number;
    if (m === ttMove) {
      s = SCORE_TT;
    } else {
      const flags = (m >> 15) & 7;
      const promo = (m >> 12) & 7;
      if (promo !== 0 && promo !== QUEEN) {
        s = SCORE_UNDERPROMOTION;
      } else if (flags >= FLAG_CAPTURE) {
        const attacker = typeOf(board.squares[m & 63]);
        const victim = flags === FLAG_EP ? PAWN : typeOf(board.squares[(m >> 6) & 63]);
        const mv = mvvLva(victim, attacker);
        const historyScore =
          captureHistory && promo === 0
            ? captureHistory[captureHistoryIndex(attacker, (m >> 6) & 63, victim)] >> 7
            : 0;

        const captureScore = promo === 0 && captureHistory ? mv * 128 + historyScore : mv;
        if (SEE_VALUE[attacker] > SEE_VALUE[victim] && see(board, m) < 0) {
          s = SCORE_BAD_CAPTURE + captureScore;
        } else {
          s = SCORE_GOOD_CAPTURE + captureScore + (promo === QUEEN ? 1000 : 0);
        }
      } else if (promo === QUEEN) {
        s = SCORE_GOOD_CAPTURE + 2000;
      } else if (m === killer1) {
        s = SCORE_KILLER1;
      } else if (m === killer2) {
        s = SCORE_KILLER2;
      } else {
        s = history[color * 4096 + (m & 4095)];
      }
    }
    list.scores[i] = s;
  }
}

/** Cheap MVV-LVA scoring for the quiescence search (captures and queen promotions only). */
export function scoreCaptures(board: Board, list: MoveList): void {
  for (let i = 0; i < list.count; i++) {
    const m = list.moves[i];
    const flags = (m >> 15) & 7;
    const promo = (m >> 12) & 7;
    let s: number;
    if (flags >= FLAG_CAPTURE) {
      const attacker = typeOf(board.squares[m & 63]);
      const victim = flags === FLAG_EP ? PAWN : typeOf(board.squares[(m >> 6) & 63]);
      s = mvvLva(victim, attacker) + (promo === QUEEN ? 1000 : 0);
    } else {
      s = 2000; // quiet queen promotion
    }
    list.scores[i] = s;
  }
}

/** Selection-sort step: moves the best remaining move to `start` and returns it. */
export function pickNext(list: MoveList, start: number): number {
  let best = start;
  let bestScore = list.scores[start];
  for (let j = start + 1; j < list.count; j++) {
    if (list.scores[j] > bestScore) {
      best = j;
      bestScore = list.scores[j];
    }
  }
  if (best !== start) {
    const m = list.moves[start];
    list.moves[start] = list.moves[best];
    list.moves[best] = m;
    list.scores[best] = list.scores[start];
    list.scores[start] = bestScore;
  }
  return list.moves[start];
}

/** Gravity update: positive bonus rewards the move, negative penalises it. */
export function updateHistory(
  history: Int32Array,
  color: number,
  move: number,
  bonus: number,
): void {
  const i = color * 4096 + (move & 4095);
  const h = history[i];
  history[i] = h + bonus - (((h * Math.abs(bonus)) / MAX_HISTORY_SCORE) | 0);
}

/** Gravity update for an ordinary capture, indexed by attacker, destination and victim. */
export function updateCaptureHistory(
  board: Board,
  history: Int32Array,
  move: number,
  bonus: number,
): void {
  if (!(moveFlags(move) >= FLAG_CAPTURE) || isPromotion(move)) return;

  const attacker = typeOf(board.squares[moveFrom(move)]);
  const flags = moveFlags(move);
  const victim = flags === FLAG_EP ? PAWN : typeOf(board.squares[moveTo(move)]);
  const i = captureHistoryIndex(attacker, moveTo(move), victim);
  const h = history[i];

  history[i] = h + bonus - (((h * Math.abs(bonus)) / MAX_HISTORY_SCORE) | 0);
}
