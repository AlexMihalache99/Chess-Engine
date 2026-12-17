/**
 * Elo difference with error bar and, optionally, a rating estimate from an anchor.
 *
 *   npm run elo -- --wins 120 --draws 80 --losses 100
 *   npm run elo -- --wins 62 --draws 8 --losses 30 --anchor 1800
 *   npm run elo -- --pgn games.pgn --engine new --anchor 1800 [--anchor-error 30]
 *
 * Note: fastchess prints results as "wins - losses - draws"; the flags here are named so the
 * order cannot be mixed up. Reading a PGN avoids the issue completely.
 */

import { readFileSync } from 'node:fs';
import { estimateElo, ratingFromAnchor, type Wdl } from './lib/elo.js';
import { scoreFromPgn } from './lib/pgnscore.js';

const USAGE = `Usage:
  npm run elo -- --wins W --draws D --losses L [--anchor RATING] [--anchor-error E]
  npm run elo -- --pgn FILE --engine NAME [--anchor RATING] [--anchor-error E]`;

function fail(message: string): never {
  console.error(message);
  console.error(USAGE);
  process.exit(1);
}

const VALUE_FLAGS = new Set([
  '--wins',
  '--draws',
  '--losses',
  '--pgn',
  '--engine',
  '--anchor',
  '--anchor-error',
]);

const flags = new Map<string, string>();
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (!VALUE_FLAGS.has(arg)) fail(`Unknown argument: ${arg}`);
  const value = args[++i];
  if (value === undefined) fail(`Missing value for ${arg}`);
  flags.set(arg, value);
}

function number(name: string, fallback: number | null): number {
  const raw = flags.get(name);
  if (raw === undefined) {
    if (fallback === null) fail(`Missing ${name}`);
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) fail(`Invalid value for ${name}: ${raw}`);
  return value;
}

let result: Wdl;
const pgnPath = flags.get('--pgn');
if (pgnPath !== undefined) {
  const engine = flags.get('--engine');
  if (engine === undefined) fail('--pgn needs --engine <name>');
  const counted = scoreFromPgn(readFileSync(pgnPath, 'utf8'), engine);
  if (counted.unfinished > 0) console.log(`unfinished games ignored: ${counted.unfinished}`);
  result = counted;
} else {
  result = {
    wins: number('--wins', 0),
    draws: number('--draws', 0),
    losses: number('--losses', 0),
  };
}

if (result.wins + result.draws + result.losses === 0) fail('No finished games to evaluate');

const fixed = (x: number, digits = 1): string =>
  Number.isFinite(x) ? x.toFixed(digits) : String(x);
const signed = (x: number): string => (Number.isFinite(x) && x >= 0 ? `+${fixed(x)}` : fixed(x));

const estimate = estimateElo(result);
console.log(
  `games: ${estimate.games}  (W ${result.wins} / D ${result.draws} / L ${result.losses})`,
);
console.log(`score: ${fixed(estimate.score * 100)}%`);
console.log(`Elo difference: ${signed(estimate.elo)} +/- ${fixed(estimate.errorElo95)} (95%)`);
console.log(`LOS: ${fixed(estimate.los * 100)}%`);

const anchor = flags.get('--anchor');
if (anchor !== undefined) {
  const anchorRating = number('--anchor', null);
  const rated = ratingFromAnchor(result, anchorRating, number('--anchor-error', 0));
  console.log(`estimated rating: ${fixed(rated.rating, 0)} +/- ${fixed(rated.error, 0)}`);
}
