import { describe, expect, it } from 'vitest';
import {
  hashString, isRngState, mixSeed, nextExponential, nextFloat, nextInt, nextRange, nextUint32, pickWeighted, seedRng,
} from '../../src/core/rng';

describe('rng', () => {
  it('is deterministic for a seed and differs between seeds', () => {
    const a = seedRng('genesis');
    const b = seedRng('genesis');
    const c = seedRng('genesis2');
    const seqA = Array.from({ length: 20 }, () => nextUint32(a));
    const seqB = Array.from({ length: 20 }, () => nextUint32(b));
    const seqC = Array.from({ length: 20 }, () => nextUint32(c));
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
  });

  it('state survives a JSON round trip', () => {
    const a = seedRng('save');
    for (let i = 0; i < 7; i++) nextUint32(a);
    const b = JSON.parse(JSON.stringify(a));
    expect(isRngState(b)).toBe(true);
    expect(nextUint32(b)).toBe(nextUint32(a));
  });

  it('floats are uniform in [0, 1)', () => {
    const s = seedRng('uniform');
    let sum = 0;
    const buckets = new Array(10).fill(0);
    const n = 20_000;
    for (let i = 0; i < n; i++) {
      const x = nextFloat(s);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      sum += x;
      buckets[Math.floor(x * 10)]++;
    }
    expect(sum / n).toBeGreaterThan(0.48);
    expect(sum / n).toBeLessThan(0.52);
    for (const b of buckets) expect(Math.abs(b / n - 0.1)).toBeLessThan(0.015);
  });

  it('helpers stay in range', () => {
    const s = seedRng('helpers');
    for (let i = 0; i < 500; i++) {
      const r = nextRange(s, -2, 3);
      expect(r).toBeGreaterThanOrEqual(-2);
      expect(r).toBeLessThan(3);
      const k = nextInt(s, 6);
      expect(Number.isInteger(k) && k >= 0 && k < 6).toBe(true);
      const e = nextExponential(s, 10);
      expect(e > 0 && Number.isFinite(e)).toBe(true);
    }
    expect(nextInt(s, 0)).toBe(0);
  });

  it('weighted pick ignores unusable weights', () => {
    const s = seedRng('weights');
    for (let i = 0; i < 200; i++) expect(pickWeighted(s, [0, 5, NaN, -1])).toBe(1);
    expect(pickWeighted(s, [0, 0])).toBe(0);
    const counts = [0, 0];
    for (let i = 0; i < 4000; i++) counts[pickWeighted(s, [1, 3])]++;
    expect(counts[1] / 4000).toBeGreaterThan(0.7);
    expect(counts[1] / 4000).toBeLessThan(0.8);
  });

  it('hashing is stable', () => {
    expect(hashString('')).toBe(0x811c9dc5);
    expect(hashString('a')).toBe(0xe40c292c);
    expect(hashString('genesis')).toBe(hashString('genesis'));
    expect(hashString('genesis')).not.toBe(hashString('Genesis'));
    expect(mixSeed(1, 2)).not.toBe(mixSeed(2, 1));
    expect(isRngState([1, 2, 3])).toBe(false);
    expect(isRngState([1, 2, 3, -1])).toBe(false);
  });
});
