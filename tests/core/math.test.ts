import { describe, expect, it } from 'vitest';
import { clamp, clamp01, expRel, finiteOr, integrateLeaky, invLerp, lerp, relax, roundSig, roundTo, smoothstep, softMin } from '../../src/core/math';

describe('math helpers', () => {
  it('clamp, lerp, smoothstep', () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp01(-1)).toBe(0);
    expect(lerp(2, 4, 0.5)).toBe(3);
    expect(invLerp(2, 4, 3)).toBe(0.5);
    expect(invLerp(2, 2, 3)).toBe(0);
    expect(smoothstep(0, 1, 0.5)).toBe(0.5);
    expect(smoothstep(0, 1, 2)).toBe(1);
    expect(finiteOr(NaN, 7)).toBe(7);
  });

  it('relax is exact for any step split and never overshoots', () => {
    const once = relax(0, 1, 0.3, 10);
    let x = 0;
    for (let i = 0; i < 1000; i++) x = relax(x, 1, 0.3, 0.01);
    expect(x).toBeCloseTo(once, 10);
    expect(relax(0, 1, 5, 1e6)).toBe(1);
  });

  it('integrateLeaky is exact for any step split', () => {
    const once = integrateLeaky(2, 0.5, 0.1, 30);
    let x = 2;
    for (let i = 0; i < 300; i++) x = integrateLeaky(x, 0.5, 0.1, 0.1);
    expect(x).toBeCloseTo(once, 9);
    expect(integrateLeaky(1, 2, 0, 3)).toBeCloseTo(7, 12);
    expect(expRel(0)).toBe(1);
  });

  it('softMin is below both inputs and close to the smaller', () => {
    expect(softMin(1, 100)).toBeLessThanOrEqual(1);
    expect(softMin(1, 100)).toBeGreaterThan(0.99);
    expect(softMin(5, 5)).toBeLessThan(5);
    expect(softMin(0, 5)).toBe(0);
    expect(Number.isFinite(softMin(1e300, 1e300))).toBe(true);
  });

  it('rounding', () => {
    expect(roundSig(123456, 2)).toBe(120000);
    expect(roundSig(0.012345, 3)).toBeCloseTo(0.0123, 10);
    expect(roundTo(17, 5)).toBe(15);
  });
});
