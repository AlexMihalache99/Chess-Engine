import { describe, expect, it } from 'vitest';
import {
  BENCH_DEFAULT_DEPTH,
  BENCH_DEFAULT_HASH_MB,
  benchSignature,
  runBench,
} from '../../src/bench/bench.js';

describe('benchmark regression', () => {
  it('matches the deterministic baseline', () => {
    const summary = runBench({
      depth: BENCH_DEFAULT_DEPTH,
      hashMb: BENCH_DEFAULT_HASH_MB,
    });

    expect(summary.positions).toBe(32);
    expect(summary.nodes).toBe(305652);

    expect(benchSignature(summary)).toBe(
      '4c5b5fbbc7ff6c4f8b2155b58833d92188921b0fa6cb8a44219f826631ccdcd4',
    );
  });
});
