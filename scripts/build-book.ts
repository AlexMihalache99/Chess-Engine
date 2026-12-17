/**
 * Builds an opening book from PGN files.
 *
 *   npm run build-book -- book.txt games1.pgn games2.pgn
 *   npm run build-book -- book.txt --max-ply 16 --min-count 3 --winners-only games.pgn
 *   npm run build-book -- book.txt --max-moves 4 openings.pgn
 *
 * The first positional argument is the OUTPUT file, the rest are PGN inputs.
 *
 *   --max-ply N     use only the first N plies of every game (default 16)
 *   --min-count N   drop moves seen fewer than N times (default 2)
 *   --max-moves N   keep only the N most frequent moves per position (default: all)
 *   --winners-only  in decisive games, count only the winner's moves
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { buildBookText } from '../src/book/builder.js';
import { extractGames } from '../src/book/pgn.js';

const args = process.argv.slice(2);
let maxPly = 16;
let minCount = 2;
let maxMoves = 0;
let winnersOnly = false;
const files: string[] = [];

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--max-ply' || arg === '--min-count' || arg === '--max-moves') {
    const value = args[++i];
    if (value === undefined || value.startsWith('--')) {
      console.error(`Missing value for ${arg}`);
      process.exit(1);
    }
    if (arg === '--max-ply') maxPly = Number(value);
    else if (arg === '--min-count') minCount = Number(value);
    else maxMoves = Number(value);
  } else if (arg === '--winners-only') winnersOnly = true;
  else if (arg.startsWith('--')) {
    console.error(`Unknown option: ${arg}`);
    process.exit(1);
  } else files.push(arg);
}

if (
  files.length < 2 ||
  !Number.isInteger(maxPly) ||
  !Number.isInteger(minCount) ||
  !Number.isInteger(maxMoves) ||
  maxPly < 1 ||
  minCount < 1 ||
  maxMoves < 0
) {
  console.error(
    'Usage: npm run build-book -- <output> [--max-ply N] [--min-count N] [--max-moves N] ' +
      '[--winners-only] <games.pgn...>',
  );
  process.exit(1);
}

const [output, ...inputs] = files;
const games = inputs.flatMap((file) => extractGames(readFileSync(file, 'utf8')));
const { text, stats } = buildBookText(games, { maxPly, minCount, maxMoves, winnersOnly });
writeFileSync(output, text);

console.log(`games read:        ${stats.games}`);
console.log(`skipped (FEN):     ${stats.skippedGames}`);
console.log(`duplicate games:   ${stats.duplicateGames}`);
console.log(`stopped at an unparseable move: ${stats.unparsedGames}`);
console.log(`book positions:    ${stats.positions}`);
console.log(`book entries:      ${stats.entries}`);
console.log(`trimmed by --max-moves: ${stats.trimmedEntries}`);
console.log(`written to:        ${output}`);
