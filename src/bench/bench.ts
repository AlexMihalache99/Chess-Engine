import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Board } from '../core/board.js';
import { setEvalNoise } from '../eval/noisy.js';
import { moveToUci } from '../movegen/move.js';
import { Searcher } from '../search/search.js';
import { setupPosition } from '../uci/position.js';
import { BENCH_POSITIONS } from './positions.js';

export const BENCH_DEFAULT_DEPTH = 6;
export const BENCH_DEFAULT_HASH_MB = 16;

export interface BenchResult {
  name: string;
  depth: number;
  score: number;
  bestMove: string;
  nodes: number;
  timeMs: number;
}

export interface BenchSummary {
  depth: number;
  hashMb: number;
  positions: number;
  nodes: number;
  timeMs: number;
  nps: number;
  results: BenchResult[];
}

export interface BenchOptions {
  depth?: number;
  hashMb?: number;
  lateMovePruning?: boolean;
  seePruning?: boolean;
  onPosition?: (result: BenchResult, index: number, total: number) => void;
}

/**
 * Fingerprints deterministic search results, excluding wall-clock timing.
 */
export function benchSignature(summary: BenchSummary): string {
  const data = summary.results
    .map(
      ({ name, depth, score, bestMove, nodes }) =>
        `${name}|${depth}|${score}|${bestMove}|${nodes}\n`,
    )
    .join('');

  return createHash('sha256').update(data).digest('hex');
}

/**
 * Runs a deterministic, single-threaded search benchmark.
 *
 * Each position starts with an empty TT and cleared search history.
 * Opening book and evaluation noise are disabled.
 */
export function runBench(options: BenchOptions = {}): BenchSummary {
  const depth = options.depth ?? BENCH_DEFAULT_DEPTH;
  const hashMb = options.hashMb ?? BENCH_DEFAULT_HASH_MB;

  if (!Number.isInteger(depth) || depth < 1 || depth > 64) {
    throw new Error('Benchmark depth must be an integer between 1 and 64');
  }

  if (!Number.isInteger(hashMb) || hashMb < 1 || hashMb > 2048) {
    throw new Error('Benchmark hash must be an integer between 1 and 2048 MB');
  }

  setEvalNoise(0, 0);

  const searcher = new Searcher(hashMb);
  searcher.options.lateMovePruning = options.lateMovePruning ?? false;
  searcher.options.seePruning = options.seePruning ?? true;
  const board = new Board();
  const results: BenchResult[] = [];

  let totalNodes = 0;
  let totalTimeMs = 0;

  for (let i = 0; i < BENCH_POSITIONS.length; i++) {
    const position = BENCH_POSITIONS[i];

    setupPosition(board, position.fen, position.moves ?? []);

    searcher.newGame();
    searcher.stopFlag[0] = 0;

    const start = performance.now();

    const result = searcher.search(board, {
      maxDepth: depth,
      maxNodes: 0,
      softTimeMs: 0,
      hardTimeMs: 0,
    });

    const timeMs = performance.now() - start;

    const row: BenchResult = {
      name: position.name,
      depth: result.depth,
      score: result.score,
      bestMove: result.bestMove === 0 ? '(none)' : moveToUci(result.bestMove),
      nodes: result.nodes,
      timeMs,
    };

    results.push(row);
    totalNodes += result.nodes;
    totalTimeMs += timeMs;

    options.onPosition?.(row, i + 1, BENCH_POSITIONS.length);
  }

  return {
    depth,
    hashMb,
    positions: results.length,
    nodes: totalNodes,
    timeMs: totalTimeMs,
    nps: Math.floor((totalNodes * 1000) / Math.max(1, totalTimeMs)),
    results,
  };
}
