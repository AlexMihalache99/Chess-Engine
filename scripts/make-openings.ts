/**
 * Generates an EPD opening file (one FEN per line) for engine matches.
 *
 *   npm run make-openings -- 1000
 *   npm run make-openings -- 2000 --plies 8 --max-eval 100 --depth 6 --seed 7 --out openings/random8.epd
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { generateOpenings } from './lib/openings.js';

const USAGE =
  'Usage: npm run make-openings -- <count> [--plies N] [--max-eval CP] [--depth N] [--seed N] [--out FILE]';

function fail(message: string): never {
  console.error(message);
  console.error(USAGE);
  process.exit(1);
}

const settings = { plies: 8, maxEval: 100, depth: 6, seed: 1 };
let out = 'openings/random8.epd';
let count: number | null = null;

const numericFlags: Record<string, keyof typeof settings> = {
  '--plies': 'plies',
  '--max-eval': 'maxEval',
  '--depth': 'depth',
  '--seed': 'seed',
};

const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  const key = numericFlags[arg];
  if (arg === '--out') {
    const value = args[++i];
    if (value === undefined) fail('Missing value for --out');
    out = value;
  } else if (key !== undefined) {
    const value = args[++i];
    if (value === undefined) fail(`Missing value for ${arg}`);
    settings[key] = Number(value);
  } else if (arg.startsWith('--')) {
    fail(`Unknown option: ${arg}`);
  } else if (count === null) {
    count = Number(arg);
  } else {
    fail(`Unexpected argument: ${arg}`);
  }
}

if (
  count === null ||
  !Number.isInteger(count) ||
  count < 1 ||
  !Number.isInteger(settings.plies) ||
  settings.plies < 1 ||
  settings.plies > 40 ||
  !Number.isInteger(settings.depth) ||
  settings.depth < 1 ||
  !Number.isInteger(settings.seed) ||
  !Number.isFinite(settings.maxEval) ||
  settings.maxEval < 0
) {
  fail('Invalid or missing arguments');
}

const { fens, attempts } = generateOpenings({
  count,
  plies: settings.plies,
  maxEvalCp: settings.maxEval,
  depth: settings.depth,
  seed: settings.seed,
});

mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, `${fens.join('\n')}\n`);

console.log(
  `wrote ${fens.length} of ${count} positions to ${out} (${attempts} random lines tried)`,
);
if (fens.length < count) {
  console.warn('fewer positions than requested: raise --max-eval or lower --depth');
  process.exit(2);
}
