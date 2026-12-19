import { describe, expect, it } from 'vitest';
import { BLACK, WHITE } from '../src/core/types.js';
import type { GoParams } from '../src/uci/protocol.js';
import { computeTimeLimits } from '../src/uci/time.js';

function go(partial: Partial<GoParams>): GoParams {
  return { infinite: false, ponder: false, ...partial };
}

describe('computeTimeLimits', () => {
  it('movetime: uses the time minus the move overhead for both limits', () => {
    expect(computeTimeLimits(go({ movetime: 1000 }), WHITE, 100)).toEqual({
      softTimeMs: 900,
      hardTimeMs: 900,
    });
  });

  it('uses half the normal clock budget during the fast-opening phase', () => {
    const params = go({ wtime: 600_000, winc: 0, movestogo: 30 });
    const normal = computeTimeLimits(params, WHITE, 0);
    const fast = computeTimeLimits(params, WHITE, 0, true);

    expect(fast.softTimeMs).toBe(Math.floor(normal.softTimeMs / 2));
    expect(fast.hardTimeMs).toBe(Math.floor(normal.hardTimeMs / 2));
  });

it('keeps normal clock allocation outside the fast-opening phase', () => {
  const params = go({ wtime: 600_000, winc: 0, movestogo: 30 });

  expect(computeTimeLimits(params, WHITE, 0, false)).toEqual(
    computeTimeLimits(params, WHITE, 0),
  );
});

  it('movetime smaller than the overhead still allows 1 ms', () => {
    expect(computeTimeLimits(go({ movetime: 50 }), WHITE, 100)).toEqual({
      softTimeMs: 1,
      hardTimeMs: 1,
    });
  });

  it('no clock and no movetime means no time limit', () => {
    expect(computeTimeLimits(go({}), WHITE, 100)).toEqual({ softTimeMs: 0, hardTimeMs: 0 });
    expect(computeTimeLimits(go({ depth: 5 }), WHITE, 100)).toEqual({
      softTimeMs: 0,
      hardTimeMs: 0,
    });
    // Only the opponent's clock is known.
    expect(computeTimeLimits(go({ btime: 5000 }), WHITE, 100)).toEqual({
      softTimeMs: 0,
      hardTimeMs: 0,
    });
  });

  it('uses the clock and increment of the side to move', () => {
    const params = go({ wtime: 60000, btime: 1000, winc: 0, binc: 0 });
    const white = computeTimeLimits(params, WHITE, 100);
    expect(white.softTimeMs).toBeGreaterThan(1500);
    expect(white.softTimeMs).toBeLessThan(2500);
    const black = computeTimeLimits(params, BLACK, 100);
    expect(black).toEqual({ softTimeMs: 30, hardTimeMs: 90 });
  });

  it('adds most of the increment to the budget', () => {
    const without = computeTimeLimits(go({ wtime: 60000, winc: 0 }), WHITE, 100);
    const withInc = computeTimeLimits(go({ wtime: 60000, winc: 2000 }), WHITE, 100);
    expect(withInc.softTimeMs).toBeGreaterThan(without.softTimeMs + 1000);
  });

  it('movestogo 1 never spends more than 80% of the remaining time', () => {
    const r = computeTimeLimits(go({ wtime: 5000, movestogo: 1 }), WHITE, 100);
    expect(r.hardTimeMs).toBeLessThanOrEqual(Math.floor(4900 * 0.8));
    expect(r.softTimeMs).toBeLessThanOrEqual(r.hardTimeMs);
  });

  it('caps movestogo at 40', () => {
    const a = computeTimeLimits(go({ wtime: 100000, movestogo: 100 }), WHITE, 0);
    const b = computeTimeLimits(go({ wtime: 100000, movestogo: 40 }), WHITE, 0);
    expect(a).toEqual(b);
  });

  it('invariants hold over a wide parameter sweep (never flags, always >= 1 ms)', () => {
    for (const timeLeft of [0, 1, 50, 100, 150, 500, 1000, 5000, 60000, 600000]) {
      for (const inc of [0, 100, 2000, 30000]) {
        for (const movestogo of [undefined, 1, 2, 10, 100]) {
          for (const overhead of [0, 30, 100, 1000]) {
            for (const side of [WHITE, BLACK]) {
              const params = go({
                wtime: timeLeft,
                btime: timeLeft,
                winc: inc,
                binc: inc,
                movestogo,
              });
              const { softTimeMs, hardTimeMs } = computeTimeLimits(params, side, overhead);
              expect(softTimeMs).toBeGreaterThanOrEqual(1);
              expect(hardTimeMs).toBeGreaterThanOrEqual(softTimeMs);
              const avail = timeLeft - overhead;
              if (avail >= 2) expect(hardTimeMs).toBeLessThanOrEqual(Math.floor(avail * 0.8));
            }
          }
        }
      }
    }
  });
});
