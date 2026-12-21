/**
 * Rates every move a bot played in a set of games using Stockfish, and lists the biggest mistakes.
 *
 *   npm run review -- --pgn games.pgn --engine JokerAssassinBot \
 *       --stockfish engines/stockfish/stockfish-macos-universal [--depth 12] [--threads 2] \
 *       [--hash 128] [--max-games 20] [--min-loss 100] [--out mistakes.tsv]
 *
 * Get the games from Lichess (public games need no token):
 *   curl "https://lichess.org/api/games/user/JokerAssassinBot?max=100&moves=true&tags=true" \
 *        -H "Accept: application/x-chess-pgn" -o games.pgn
 *
 *   e.g. curl -sS -w "HTTP %{http_code}\n" "https://lichess.org/game/export/MqmWTBi5" -o games/MqmWTBi5.pgn
 *
 * Loss of a move = Stockfish score of the best move minus the score after the move actually
 * played, in centipawns (clamped to +-1000; positions that were already decided are ignored).
 * Inaccuracy >= 50, mistake >= 100, blunder >= 300.
 */

import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { UciAnalyzer } from './lib/analyzer.js';
import {
  reviewGame,
  splitGames,
  summarize,
  type Evaluation,
  type GameReview,
} from './lib/review.js';

const USAGE =
  'Usage: npm run review -- --pgn FILE --engine NAME --stockfish PATH [--depth N] [--threads N] [--hash MB] [--max-games N] [--min-loss CP] [--out FILE]';

function fail(message: string): never {
  console.error(message);
  console.error(USAGE);
  process.exit(1);
}

const VALUE_FLAGS = new Set([
  '--pgn',
  '--engine',
  '--stockfish',
  '--depth',
  '--threads',
  '--hash',
  '--max-games',
  '--min-loss',
  '--out',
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

function required(name: string): string {
  const value = flags.get(name);
  if (value === undefined) fail(`Missing ${name}`);
  return value;
}

function integer(name: string, fallback: number, min: number): number {
  const raw = flags.get(name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) fail(`Invalid value for ${name}: ${raw}`);
  return value;
}

const pgnPath = required('--pgn');
const botName = required('--engine');
const stockfishPath = required('--stockfish');
const depth = integer('--depth', 12, 1);
const threads = integer('--threads', 2, 1);
const hash = integer('--hash', 128, 1);
const maxGames = integer('--max-games', 0, 0);
const minLoss = integer('--min-loss', 100, 0);
const outPath = flags.get('--out');

/** A single PGN file, or every *.pgn file of a folder. */
function readPgn(location: string): string {
  if (!statSync(location).isDirectory()) return readFileSync(location, 'utf8');
  return readdirSync(location)
    .filter((name) => name.toLowerCase().endsWith('.pgn'))
    .sort()
    .map((name) => readFileSync(path.join(location, name), 'utf8'))
    .join('\n\n');
}

const pgnText = readPgn(pgnPath);
let games = splitGames(pgnText);
if (games.length === 0) {
  const eventTags = (pgnText.match(/^\[Event /gm) ?? []).length;
  console.error(
    `No standard-chess games found in ${pgnPath} (${pgnText.length} bytes, ${eventTags} "[Event" tags).`,
  );
  console.error('The file starts with:');
  console.error(pgnText.slice(0, 300));
  process.exit(1);
}
if (maxGames > 0) games = games.slice(0, maxGames);
console.log(`${games.length} standard games found; analysing at depth ${depth} ...`);

const analyzer = await UciAnalyzer.start(stockfishPath, { Threads: threads, Hash: hash });
const cache = new Map<string, Evaluation>();
const evaluator = async (fen: string): Promise<Evaluation> => {
  const known = cache.get(fen);
  if (known !== undefined) return known;
  const result = await analyzer.analyse(fen, depth);
  cache.set(fen, result);
  return result;
};

const reviews: GameReview[] = [];
const rows = ['game\tply\tmove\tside\tplayed\tbest\tloss\tseverity\tfen'];
try {
  for (const game of games) {
    const { review, reason } = await reviewGame(game, botName, evaluator);
    if (review === null) {
      console.log(`skipping ${game.id}: ${reason}`);
      continue;
    }
    reviews.push(review);
    const summary = summarize([review]);
    console.log(
      `${review.id}  ${review.white} vs ${review.black}  (bot is ${review.botColor})  ` +
        `${summary.moves} moves, average loss ${summary.acpl.toFixed(0)} cp`,
    );
    for (const move of review.moves) {
      if (move.lossCp < minLoss) continue;
      const label = `${move.moveNumber}${move.side === 'white' ? '.' : '...'}`;
      console.log(
        `    ${label.padEnd(6)} played ${move.played}  best ${move.best || '-'}  ` +
          `-${move.lossCp.toFixed(0)} cp  (${move.severity})`,
      );
      rows.push(
        [
          review.id,
          move.ply,
          move.moveNumber,
          move.side,
          move.played,
          move.best,
          move.lossCp.toFixed(0),
          move.severity,
          move.fenBefore,
        ].join('\t'),
      );
    }
  }
} finally {
  await analyzer.close();
}

const total = summarize(reviews);
const phase = (name: string, p: { moves: number; acpl: number }): string =>
  `  ${name.padEnd(11)} ${String(p.moves).padStart(5)} moves, average loss ${p.acpl.toFixed(0)} cp`;
console.log('');
console.log(
  `games ${total.games}, bot moves ${total.moves}, average loss ${total.acpl.toFixed(1)} cp`,
);
console.log(
  `inaccuracies ${total.inaccuracies}, mistakes ${total.mistakes}, blunders ${total.blunders}`,
);
console.log(phase('opening', total.phases.opening));
console.log(phase('middlegame', total.phases.middlegame));
console.log(phase('endgame', total.phases.endgame));

if (outPath !== undefined) {
  writeFileSync(outPath, `${rows.join('\n')}\n`);
  console.log(
    `${rows.length - 1} moves with a loss of at least ${minLoss} cp written to ${outPath}`,
  );
}
