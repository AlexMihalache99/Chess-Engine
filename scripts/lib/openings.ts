/**
 * Opening-position generator for engine matches.
 *
 * Each position comes from a random legal line of `plies` plies from the start position. Lines
 * that end in check, are checkmate/stalemate, repeat an earlier position, or are judged lopsided
 * by a short search (|score| > maxEvalCp) are rejected. The result depends only on the options,
 * so the same seed always gives the same file.
 */

import { Board } from '../../src/core/board.js';
import { makeMove } from '../../src/movegen/make.js';
import { MoveList } from '../../src/movegen/move.js';
import { generateMoves } from '../../src/movegen/movegen.js';
import { Searcher } from '../../src/search/search.js';
import { makeRng } from './rng.js';

export interface OpeningOptions {
  /** Number of positions wanted. */
  count: number;
  /** Plies of random play from the start position (an even number gives White to move). */
  plies: number;
  /** Reject positions whose searched score exceeds this many centipawns either way. */
  maxEvalCp: number;
  /** Search depth used for the evaluation filter. */
  depth: number;
  seed: number;
  /** Safety limit on random lines tried (default: 200 per wanted position). */
  maxAttempts?: number;
}

export interface OpeningResult {
  /** FEN strings (6 fields). May hold fewer than `count` entries if maxAttempts ran out. */
  fens: string[];
  attempts: number;
}

export function generateOpenings(options: OpeningOptions): OpeningResult {
  const { count, plies, maxEvalCp, depth, seed } = options;
  const maxAttempts = options.maxAttempts ?? count * 200;
  const rng = makeRng(seed);
  const board = new Board();
  const list = new MoveList();
  const searcher = new Searcher(4);
  const seen = new Set<string>();
  const fens: string[] = [];
  let attempts = 0;

  while (fens.length < count && attempts < maxAttempts) {
    attempts++;
    board.setFen();
    let playable = true;
    for (let ply = 0; ply < plies; ply++) {
      generateMoves(board, list);
      if (list.count === 0) {
        playable = false;
        break;
      }
      makeMove(board, list.moves[Math.floor(rng() * list.count)]);
    }
    if (!playable || board.inCheck()) continue;
    generateMoves(board, list);
    if (list.count === 0) continue;

    const key = `${board.hashLo},${board.hashHi}`;
    if (seen.has(key)) continue;
    seen.add(key);

    searcher.newGame();
    searcher.stopFlag[0] = 0;
    const result = searcher.search(board, { maxDepth: depth });
    if (Math.abs(result.score) > maxEvalCp) continue;
    fens.push(board.getFen());
  }
  return { fens, attempts };
}
