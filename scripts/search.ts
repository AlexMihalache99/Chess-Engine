/**
 * Command-line search for quick experiments and speed checks.
 *   npm run search -- 10
 *   npm run search -- 12 "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1"
 *
 * Optional flags (anywhere after the first `--`) switch search features off for A/B tests:
 *   --no-lmr   --no-null   --no-rfp
 */

import { Board } from '../src/core/board.js';
import { START_FEN } from '../src/core/fen.js';
import { moveToUci } from '../src/movegen/move.js';
import { Searcher } from '../src/search/search.js';

const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith('--'));
const positional = args.filter((a) => !a.startsWith('--'));

const depth = Number(positional[0] ?? '10');
const fen = positional[1] ?? START_FEN;

if (!Number.isInteger(depth) || depth < 1) {
  console.error('Usage: npm run search -- <depth> ["<fen>"] [--no-lmr] [--no-null] [--no-rfp]');
  process.exit(1);
}

const board = new Board();
board.setFen(fen);
const searcher = new Searcher(64);
if (flags.includes('--no-lmr')) searcher.options.lmr = false;
if (flags.includes('--no-null')) searcher.options.nullMove = false;
if (flags.includes('--no-rfp')) searcher.options.reverseFutility = false;

searcher.onInfo = (i) => {
  console.log(
    `depth ${i.depth} seldepth ${i.seldepth} score ${i.scoreType} ${i.score} nodes ${i.nodes} ` +
      `nps ${i.nps} time ${i.timeMs} hashfull ${i.hashfull} pv ${i.pv.map(moveToUci).join(' ')}`,
  );
};
const result = searcher.search(board, { maxDepth: depth });
console.log(`bestmove ${result.bestMove === 0 ? '(none)' : moveToUci(result.bestMove)}`);
