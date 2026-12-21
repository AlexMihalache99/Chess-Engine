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
 *
 * Opening cap (capOpeningTime): during the first OPENING_MOVES moves of a game the soft limit
 * is cut to `Opening Move Time` milliseconds, so long time controls do not spend minutes on the
 * first moves. It only applies to clock-based searches and never lengthens a limit.
 */

import { WHITE } from '../core/types.js';
import type { GoParams } from './protocol.js';

export interface TimeLimits {
  softTimeMs: number;
  hardTimeMs: number;
}

const NO_LIMIT: TimeLimits = { softTimeMs: 0, hardTimeMs: 0 };

/** Full moves (counted from the start of the game) during which the opening cap applies. */
export const OPENING_MOVES = 12;

export function computeTimeLimits(
  params: GoParams,
  sideToMove: number,
  moveOverhead: number,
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

  const rawSoft = Math.min(avail / movesToGo + increment * 0.75, avail * 0.4);
  const hardCap = Math.max(1, Math.floor(avail * 0.8));
  const hard = Math.max(1, Math.min(Math.floor(rawSoft * 3), hardCap));
  const soft = Math.max(1, Math.min(Math.floor(rawSoft), hard));
  return { softTimeMs: soft, hardTimeMs: hard };
}

/**
 * Shortens the limits in the opening. `capMs` is the `Opening Move Time` option (0 = off).
 * Limits that are already at or below the cap, searches without a time limit, and positions
 * after move OPENING_MOVES are returned unchanged (the same object).
 */
export function capOpeningTime(
  limits: TimeLimits,
  fullmoveNumber: number,
  capMs: number,
): TimeLimits {
  if (capMs <= 0 || fullmoveNumber > OPENING_MOVES) return limits;
  if (limits.softTimeMs === 0 || limits.softTimeMs <= capMs) return limits;
  // The hard limit also shrinks (twice the soft limit at most): an iteration started just
  // before the soft limit may otherwise run for a very long time.
  return { softTimeMs: capMs, hardTimeMs: Math.min(limits.hardTimeMs, capMs * 2) };
}
