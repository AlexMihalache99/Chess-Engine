/**
 * Root-move analysis: searches every legal move of a position separately and prints the
 * resulting scores, best first (scores are from the point of view of the side to move at the
 * root). Optional extra arguments are UCI moves played on the position before analysing.
 *
 *   npm run analyze -- 14 "8/7p/5k2/5p2/p1p2P2/Pr1pPK2/1P1R3P/8 b - - 0 1"
 *   npm run analyze -- 14 "8/7p/5k2/5p2/p1p2P2/Pr1pPK2/1P1R3P/8 b - - 0 1" b3b2 d2b2 c4c3
 */

import { performance } from 'node:perf_hooks';
import { Board } from '../../src/core/board.js';
import { START_FEN } from '../../src/core/fen.js';
import { makeMove, unmakeMove } from '../../src/movegen/make.js';
import { MoveList, moveToUci } from '../../src/movegen/move.js';
import { generateMoves } from '../../src/movegen/movegen.js';
import { parseMove } from '../../src/movegen/notation.js';
import { isMateScore, mateInMoves } from '../../src/search/score.js';
import { Searcher } from '../../src/search/search.js';

const depth = Number(process.argv[2] ?? '10');
const fen = process.argv[3] ?? START_FEN;
const prelude = process.argv.slice(4);

if (!Number.isInteger(depth) || depth < 1) {
  console.error('Usage: npm run analyze -- <depth> ["<fen>" [uci moves...]]');
  process.exit(1);
}

const board = new Board();
board.setFen(fen);
for (const text of prelude) {
  const move = parseMove(board, text);
  if (move === 0) {
    console.error(`Illegal move in the prelude: ${text}`);
    process.exit(1);
  }
  makeMove(board, move);
}
console.log(`Position: ${board.getFen()}`);

function format(score: number): string {
  if (isMateScore(score)) return `#${mateInMoves(score)}`;
  return `${score >= 0 ? '+' : ''}${score}`;
}

const root = new MoveList();
generateMoves(board, root);
if (root.count === 0) {
  console.log(board.inCheck() ? 'Checkmate.' : 'Stalemate.');
  process.exit(0);
}

const searcher = new Searcher(64);
const rows: Array<{ move: string; score: number; pv: string }> = [];
const start = performance.now();
for (let i = 0; i < root.count; i++) {
  const move = root.moves[i];
  makeMove(board, move);
  const r = searcher.search(board, { maxDepth: depth - 1 });
  unmakeMove(board);
  const pv = [move, ...r.pv].map(moveToUci).join(' ');
  rows.push({ move: moveToUci(move), score: -r.score, pv });
}
rows.sort((a, b) => b.score - a.score);
for (const row of rows) {
  console.log(`${row.move.padEnd(6)} ${format(row.score).padStart(7)}  ${row.pv}`);
}
console.log(`(${root.count} moves, depth ${depth}, ${Math.round(performance.now() - start)} ms)`);
