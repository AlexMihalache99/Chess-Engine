/**
 * Command-line perft.
 *   npm run perft -- 5
 *   npm run perft -- 4 "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1"
 *   npm run perft -- 3 --divide
 */

import { performance } from 'node:perf_hooks';
import { Board } from '../src/core/board.js';
import { START_FEN } from '../src/core/fen.js';
import { divide, perft } from '../src/movegen/perft.js';

const args = process.argv.slice(2);
const showDivide = args.includes('--divide');
const rest = args.filter((a) => a !== '--divide');
const depth = Number(rest[0]);

if (!Number.isInteger(depth) || depth < 1) {
  console.error('Usage: npm run perft -- <depth> [--divide] ["<fen>"]');
  process.exit(1);
}

const fen = rest.length > 1 ? rest.slice(1).join(' ') : START_FEN;
const board = new Board();
board.setFen(fen);

const start = performance.now();
let total = 0;
if (showDivide) {
  for (const entry of divide(board, depth)) {
    console.log(`${entry.move}: ${entry.nodes}`);
    total += entry.nodes;
  }
} else {
  total = perft(board, depth);
}
const ms = performance.now() - start;

console.log(`Nodes: ${total}`);
console.log(`Time: ${ms.toFixed(0)} ms`);
console.log(`NPS (leaf nodes/s): ${Math.round((total / Math.max(ms, 1)) * 1000)}`);
