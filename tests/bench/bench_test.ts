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
    expect(summary.nodes).toBe(304871);

    expect(benchSignature(summary)).toBe(
      'ad4b77d44dd02f2dc94a7534b497feecab244c5ef4c43f91a595c5979324c724',
    );
  });
});
