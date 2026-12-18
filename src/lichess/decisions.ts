/** Resign and draw decisions from the engine's recent scores (pure functions). */

import type { GameConfig } from './config.js';

export interface Trackers {
  /** Our consecutive moves whose score was at or below the resign threshold. */
  resignCount: number;
  /** Our consecutive moves whose score was within the draw threshold. */
  drawCount: number;
  /** Score of our last search in centipawns from our point of view. */
  lastScoreCp: number | null;
}

/** Call once after every search of ours. A missing score resets the counters. */
export function updateTrackers(t: Trackers, scoreCp: number | null, cfg: GameConfig): void {
  t.lastScoreCp = scoreCp;
  if (scoreCp === null) {
    t.resignCount = 0;
    t.drawCount = 0;
    return;
  }
  t.resignCount = scoreCp <= cfg.resign.scoreCp ? t.resignCount + 1 : 0;
  t.drawCount = Math.abs(scoreCp) <= cfg.draw.scoreCp ? t.drawCount + 1 : 0;
}

export function shouldResign(t: Trackers, cfg: GameConfig): boolean {
  return cfg.resign.enabled && t.resignCount >= cfg.resign.moves;
}

export function shouldOfferDraw(t: Trackers, cfg: GameConfig, pieces: number): boolean {
  return cfg.draw.offer && t.drawCount >= cfg.draw.moves && pieces <= cfg.draw.maxPieces;
}

export function shouldAcceptDraw(t: Trackers, cfg: GameConfig, pieces: number): boolean {
  return cfg.draw.accept && t.drawCount >= cfg.draw.moves && pieces <= cfg.draw.maxPieces;
}
