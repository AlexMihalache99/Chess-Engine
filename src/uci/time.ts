/**
 * Time management.
 *
 * Two limits are produced (milliseconds, measured from the start of the search):
 *   softTimeMs  no NEW iteration is started after this (the normal stopping point)
 *   hardTimeMs  the search is aborted mid-iteration (the last completed iteration is played)
 * 0 means "no time limit".
 *
 * Clock mode:
 *   avail = timeLeft - moveOverhead              (never negative: at least 1)
 *   soft  = avail / movesToGo + 0.75 * increment, at most 40% of avail
 *   hard  = 3 * soft, at most 80% of avail
 * movesToGo is `movestogo` (capped at 40) or 30 when the GUI does not send it. Because hard is
 * capped at 80% of the time that is actually left (after the overhead), the engine can never
 * spend its whole clock on one move, even with large increments or `movestogo 1`.
 *
 * `movetime`: soft = hard = movetime - moveOverhead (at least 1).
 */

import { WHITE } from '../core/types.js';
import type { GoParams } from './protocol.js';

export interface TimeLimits {
  softTimeMs: number;
  hardTimeMs: number;
}

const NO_LIMIT: TimeLimits = { softTimeMs: 0, hardTimeMs: 0 };

export function computeTimeLimits(
  params: GoParams,
  sideToMove: number,
  moveOverhead: number,
  fastOpening = false,
): TimeLimits {
  if (params.movetime !== undefined) {
    const t = Math.max(1, params.movetime - moveOverhead);
    return { softTimeMs: t, hardTimeMs: t };
  }

  const white = sideToMove === WHITE;
  const timeLeft = white ? params.wtime : params.btime;
  if (timeLeft === undefined) return NO_LIMIT;
  const increment = (white ? params.winc : params.binc) ?? 0;

  const avail = Math.max(1, timeLeft - moveOverhead);
  const movesToGo =
    params.movestogo !== undefined && params.movestogo > 0 ? Math.min(params.movestogo, 40) : 30;

  const normalSoft = Math.min(avail / movesToGo + increment * 0.75, avail * 0.4);
  const rawSoft = fastOpening ? normalSoft * 0.5 : normalSoft;
  const hardCap = Math.max(1, Math.floor(avail * 0.8));
  const hard = Math.max(1, Math.min(Math.floor(rawSoft * 3), hardCap));
  const soft = Math.max(1, Math.min(Math.floor(rawSoft), hard));
  return { softTimeMs: soft, hardTimeMs: hard };
}
