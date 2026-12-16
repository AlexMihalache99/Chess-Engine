/**
 * Command-line search for quick experiments and speed checks.
 *   npm run search -- 10
 *   npm run search -- 12 "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1"
 */

import { Board } from '../src/core/board.js';
import { START_FEN } from '../src/core/fen.js';
import { moveToUci } from '../src/movegen/move.js';
import { Searcher } from '../src/search/search.js';

const depth = Number(process.argv[2] ?? '10');
const fen = process.argv[3] ?? START_FEN;

if (!Number.isInteger(depth) || depth < 1) {
  console.error('Usage: npm run search -- <depth> ["<fen>"]');
  process.exit(1);
}

const board = new Board();
board.setFen(fen);
const searcher = new Searcher(64);
searcher.onInfo = (i) => {
  console.log(
    `depth ${i.depth} seldepth ${i.seldepth} score ${i.scoreType} ${i.score} nodes ${i.nodes} ` +
      `nps ${i.nps} time ${i.timeMs} hashfull ${i.hashfull} pv ${i.pv.map(moveToUci).join(' ')}`,
  );
};
const result = searcher.search(board, { maxDepth: depth });
console.log(`bestmove ${result.bestMove === 0 ? '(none)' : moveToUci(result.bestMove)}`);
