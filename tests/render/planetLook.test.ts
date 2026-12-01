/**
 * Phase 4 renderer: SurfaceRecipe -> look mapping and knowledge limiting (pure TS, no GPU).
 */
import { describe, expect, it } from 'vitest';
import { derivePlanetLook, limitLook, type PlanetLook } from '@/render/planet/look';
import { SOLID_STYLE } from '@/render/planet/recipeLook';
import type { BodyDescriptor } from '@/sim/types';
import { SOL_SYSTEM } from '@/sim/universe/sol';
import { SAMPLE_BODIES } from '../../dev/planetSamples';

const sample = (key: string): BodyDescriptor => SAMPLE_BODIES.find((b) => b.id === `sample:${key}`)!;

function numbers(x: unknown, out: number[] = []): number[] {
  if (typeof x === 'number') out.push(x);
  else if (Array.isArray(x)) for (const v of x) numbers(v, out);
  else if (x && typeof x === 'object') for (const v of Object.values(x)) numbers(v, out);
  return out;
}

function signature(l: PlanetLook): string {
  const r = l.recipe;
  const c = r.kind === 'gas' ? r.palette[0].concat(r.palette[1]) : r.colorMid.concat(r.colorHigh, [r.style]);
  return c.map((v) => v.toFixed(2)).join(',');
}

describe('procedural planet looks', () => {
  it('every sample and every Sol body gives a finite look', () => {
    for (const b of [...SAMPLE_BODIES, ...SOL_SYSTEM.bodies]) {
      const look = derivePlanetLook(b, SOL_SYSTEM.star);
      for (const n of numbers(look)) expect(Number.isFinite(n), `${b.id}`).toBe(true);
    }
  });

  it('samples of different classes look different', () => {
    const sigs = new Set(SAMPLE_BODIES.map((b) => signature(derivePlanetLook(b))));
    expect(sigs.size).toBe(SAMPLE_BODIES.length);
  });

  it('maps classes and recipe parts to the right bake paths', () => {
    expect(derivePlanetLook(sample('ignis')).recipe).toMatchObject({ kind: 'solid', style: SOLID_STYLE.volcanic });
    expect(derivePlanetLook(sample('boreas')).recipe).toMatchObject({ kind: 'solid', style: SOLID_STYLE.terran });
    expect(derivePlanetLook(sample('acid')).source).toBe('gas');
    expect(derivePlanetLook(sample('smog')).source).toBe('solid');         // toxic but solid form: ground visible
    expect(derivePlanetLook(sample('magma')).surface.glow[1]).toBeGreaterThan(0);
    expect(derivePlanetLook(sample('cinder')).clouds).toBeNull();          // airless
    expect(derivePlanetLook(sample('aurum')).rings).not.toBeNull();
    // Vegetation pigment: chlorophyll green vs near-black red-dwarf foliage.
    const green = derivePlanetLook(sample('terra')).recipe;
    const dark = derivePlanetLook(sample('umbra')).recipe;
    if (green.kind !== 'solid' || dark.kind !== 'solid') throw new Error('solid expected');
    expect(green.colorVegB[1]).toBeGreaterThan(green.colorVegB[0]);
    expect(dark.colorVegB[1]).toBeLessThan(0.06);
  });

  it('keeps the hand-tuned Solar System presets', () => {
    const mars = derivePlanetLook(SOL_SYSTEM.bodies.find((b) => b.id === 'sol:mars')!).recipe;
    expect(mars).toMatchObject({ kind: 'solid', landmarks: 1, colorMid: [0.56, 0.29, 0.15], biome: [0, 27, 0, 0], features: [0, 0, 0, 0] });
    const jupiter = derivePlanetLook(SOL_SYSTEM.bodies.find((b) => b.id === 'sol:jupiter')!).recipe;
    expect(jupiter).toMatchObject({ kind: 'gas', jovian: 1 });
    expect(derivePlanetLook(SOL_SYSTEM.bodies.find((b) => b.id === 'sol:earth')!).source).toBe('earth');
  });
});

describe('knowledge-limited looks', () => {
  it('level 1 is a neutral grey sphere with nothing else', () => {
    for (const b of [sample('terra'), sample('aurum'), sample('magma')]) {
      const l = limitLook(derivePlanetLook(b), b, 1);
      expect(l.source).toBe('flat');
      expect(l.atmosphere).toBeNull();
      expect(l.clouds).toBeNull();
      expect(l.rings).toBeNull();
      expect(l.surface.glow[1]).toBe(0);
      expect(new Set(l.placeholder).size).toBe(1);
    }
  });

  it('level 2 keeps atmosphere, deck and rings but no surface features or weather', () => {
    const terra = limitLook(derivePlanetLook(sample('terra')), sample('terra'), 2);
    expect(terra.source).toBe('flat');
    expect(terra.atmosphere).not.toBeNull();
    expect(terra.clouds).toBeNull();
    const zeus = limitLook(derivePlanetLook(sample('zeus')), sample('zeus'), 2);
    expect(zeus.source).toBe('gas');
    if (zeus.recipe.kind !== 'gas') throw new Error('gas expected');
    expect(zeus.recipe.spot[3]).toBe(0);
    expect(zeus.recipe.storms).toBe(0);
    expect(limitLook(derivePlanetLook(sample('aurum')), sample('aurum'), 2).rings).not.toBeNull();
  });

  it('level 3 is the full look', () => {
    const full = derivePlanetLook(sample('ignis'));
    expect(limitLook(full, sample('ignis'), 3)).toBe(full);
  });
});
