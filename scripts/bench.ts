import {
  BENCH_DEFAULT_DEPTH,
  BENCH_DEFAULT_HASH_MB,
  benchSignature,
  runBench,
} from '../src/bench/bench.js';

const depth = Number(process.argv[2] ?? BENCH_DEFAULT_DEPTH);
const hashMb = Number(process.argv[3] ?? BENCH_DEFAULT_HASH_MB);

try {
  console.log(`JokerAssassin benchmark`);
  console.log(`Depth: ${depth} | Hash: ${hashMb} MB | Threads: 1`);
  console.log('');

  const summary = runBench({
    depth,
    hashMb,

    onPosition(result, index, total) {
      console.log(
        `[${String(index).padStart(2, '0')}/${total}] ` +
          `${result.name.padEnd(25)} ` +
          `depth ${result.depth} ` +
          `score ${String(result.score).padStart(6)} ` +
          `best ${result.bestMove.padEnd(6)} ` +
          `nodes ${String(result.nodes).padStart(10)} ` +
          `time ${Math.round(result.timeMs)} ms`,
      );
    },
  });

  console.log('');
  console.log('=== BENCHMARK SUMMARY ===');
  console.log(`Positions: ${summary.positions}`);
  console.log(`Depth:     ${summary.depth}`);
  console.log(`Hash:      ${summary.hashMb} MB`);
  console.log(`Nodes:     ${summary.nodes}`);
  console.log(`Time:      ${Math.round(summary.timeMs)} ms`);
  console.log(`NPS:       ${summary.nps}`);
  console.log(`Signature: ${benchSignature(summary)}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
