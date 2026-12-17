/** Counts the results of one engine in a PGN produced by fastchess / cutechess-cli. */

import type { Wdl } from './elo.js';

export interface PgnScore extends Wdl {
  /** Games with result "*" (aborted or still running), not counted in wins/draws/losses. */
  unfinished: number;
}

function tag(chunk: string, name: string): string | null {
  const match = new RegExp(`^\\[${name} "([^"]*)"\\]`, 'm').exec(chunk);
  return match === null ? null : match[1];
}

export function scoreFromPgn(text: string, engine: string): PgnScore {
  const score: PgnScore = { wins: 0, draws: 0, losses: 0, unfinished: 0 };
  // Everything before the first "[Event " is not a game.
  for (const chunk of text.split(/^\[Event /m).slice(1)) {
    const white = tag(chunk, 'White');
    const black = tag(chunk, 'Black');
    const result = tag(chunk, 'Result');
    if (white === black) continue;
    const asWhite = white === engine;
    const asBlack = black === engine;
    if (!asWhite && !asBlack) continue;

    if (result === '1/2-1/2') score.draws++;
    else if (result === '1-0') {
      if (asWhite) score.wins++;
      else score.losses++;
    } else if (result === '0-1') {
      if (asBlack) score.wins++;
      else score.losses++;
    } else score.unfinished++;
  }
  return score;
}
