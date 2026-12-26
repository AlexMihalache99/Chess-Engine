import { describe, expect, it } from 'vitest';
import {
  BENCH_DEFAULT_DEPTH,
  BENCH_DEFAULT_HASH_MB,
  benchSignature,
  runBench,
} from '../../src/bench/bench.js';

describe('benchmark regression', () => {
  it('matches the baseline with SEE pruning disabled', () => {
    const summary = runBench({
      depth: BENCH_DEFAULT_DEPTH,
      hashMb: BENCH_DEFAULT_HASH_MB,
      seePruning: false,
    });

    expect(summary.positions).toBe(32);
    expect(summary.nodes).toBe(304871);

    expect(benchSignature(summary)).toBe(
      'ad4b77d44dd02f2dc94a7534b497feecab244c5ef4c43f91a595c5979324c724',
    );
  });

  it('matches the SEE-pruning benchmark', () => {
    const summary = runBench({
      depth: BENCH_DEFAULT_DEPTH,
      hashMb: BENCH_DEFAULT_HASH_MB,
      seePruning: true,
    });

    expect(summary.positions).toBe(32);
    expect(summary.nodes).toBe(295998);

    expect(benchSignature(summary)).toBe(
      '0b84ed84d3f71c9d2f4885b834015490a92ff31994efa32e3a2dd736971eb824',
    );
  });
});
