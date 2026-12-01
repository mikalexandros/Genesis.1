/**
 * Phase 5: the pre-intelligent life history of a body — when life arises (or never) and when it
 * reaches stages 1..5 — as a pure function of (universe seed, body) and the body's LIFE BASIS: the
 * few environmental facts the generator knows when it builds the body (before life changes its air).
 *
 * This module imports nothing from the universe lookup so the generator can call it while building
 * a system. Timescales are Earth-like medians with wide log-normal spreads; harsh worlds are slower
 * and stall at early stages (see `maxStage`).
 */
import { clamp, clamp01 } from '../../core/math';
import { nextFloat, seedRng, type RngState } from '../../core/rng';
import type { BodyDescriptor, LifeLevel, Years } from '../types';

/** What life can dissolve its chemistry in. */
export type Solvent = 'water' | 'subsurface' | 'hydrocarbon' | 'none';

export interface LifeBasis {
  bodyId: string;
  /** Age the body formed (years since the Big Bang). */
  formedAt: Years;
  /** Age after which the biosphere cannot continue (stellar evolution); Infinity when far beyond. */
  habitableUntil: Years;
  /** 0..1 favourability for a biosphere, independent of the body's age (biosphere potential without its time factor). */
  habitability: number;
  solvent: Solvent;
  oceanShare: number;
  landShare: number;
  iceShare: number;
  meanTempC: number;
  gravityG: number;
  pressureBar: number;
  radiationMSvYr: number;
  /** Effective temperature of the star (light available to photosynthesis). */
  starTempK: number;
  tidallyLocked: boolean;
}

export interface PreHistory {
  /** Abiogenesis; null = never. */
  abiogenesisAt: Years | null;
  /** stageAt[k] = first age stage k (1..5) is reached; NaN = never. Index 0 unused. */
  stageAt: number[];
  /** Highest stage the environment allows this body to reach (0..5). */
  maxStage: number;
}

/** A sub-surface ocean under an ice shell, kept liquid by tides or internal heat (same test as the biosphere potential). */
export function hasSubsurfaceOcean(body: BodyDescriptor): boolean {
  const g = body.geophysics;
  return g.waterInventoryKm > 5 && (g.tectonics === 'tidal' || body.surface.volcanism > 0.05) && body.surface.iceCoverage > 0.5;
}

export function gauss(rng: RngState): number {
  const u = Math.max(1e-12, nextFloat(rng)), v = nextFloat(rng);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Median timescales (years) of the transitions 0→1 … 4→5 on an ideal world. */
export const STAGE_MEDIAN_YEARS = [4.5e8, 3e8, 2.2e9, 4e8, 5e8] as const;

/**
 * Pre-intelligent history. Every draw is taken in a fixed order whatever the branch, so a change of
 * one environmental number never reshuffles the others.
 */
export function preHistory(seed: string, basis: LifeBasis): PreHistory {
  const rng = seedRng(`${seed}|life|${basis.bodyId}`);
  const u = Array.from({ length: 6 }, () => nextFloat(rng));
  // u[0] abiogenesis, u[1] environmental cap, u[2] multicellularity, u[3] intelligence.
  const g = Array.from({ length: 5 }, () => gauss(rng));
  const none: PreHistory = { abiogenesisAt: null, stageAt: [NaN, NaN, NaN, NaN, NaN, NaN], maxStage: 0 };
  const h = clamp01(basis.habitability);
  if (basis.solvent === 'none' || h < 0.06) return none;

  // Will life ever arise? Surface water is the best cradle; ice-covered oceans and hydrocarbon seas less so.
  const pAbio = basis.solvent === 'water' ? clamp(0.1 + 1.1 * h, 0, 0.95)
    : basis.solvent === 'subsurface' ? clamp(1.3 * h, 0, 0.5) : 0.2;
  if (u[0] >= pAbio) return none;

  // How far the environment lets evolution go.
  let maxStage = 5;
  if (basis.solvent === 'hydrocarbon') maxStage = u[1] < 0.75 ? 2 : 3;
  else if (basis.solvent === 'subsurface') maxStage = u[1] < 0.45 ? 2 : u[1] < 0.85 ? 3 : u[1] < 0.93 ? 4 : 5;
  else {
    if (basis.meanTempC > 55) maxStage = u[1] < 0.6 ? 3 : u[1] < 0.92 ? 4 : 5; // thermophile worlds
    if (basis.radiationMSvYr > 3000) maxStage = Math.min(maxStage, 3); // sterilising surface dose
    if (basis.pressureBar < 0.02) maxStage = Math.min(maxStage, 3);    // too thin for land life
  }
  // Two great filters: most biospheres stay microbial; most complex biospheres never produce intelligence.
  if (maxStage >= 3 && u[2] >= clamp(0.1 + 0.35 * h, 0, 0.45)) maxStage = 2;
  if (maxStage >= 5 && u[3] >= clamp(0.1 + 0.25 * h, 0, 0.35)) maxStage = 4;

  const solventSlow = basis.solvent === 'water' ? 1 : basis.solvent === 'subsurface' ? 1.6 : 4;
  const envSlow = solventSlow / (0.4 + 0.6 * h);
  const sigma = [0.7, 0.6, 0.55, 0.6, 0.8];
  const stageAt = [NaN, NaN, NaN, NaN, NaN, NaN];
  let t = basis.formedAt + 1.5e8 + STAGE_MEDIAN_YEARS[0] * Math.exp(g[0] * sigma[0]) * envSlow;
  // Under an ice shell, once complex life exists it evolves faster than its sunless chemistry first
  // allowed (tidal heat is steady); the first two stages keep the slow pace (descriptors depend on them).
  const lateSlow = basis.solvent === 'subsurface' ? 1.1 / (0.4 + 0.6 * h) : envSlow;
  for (let k = 1; k <= maxStage; k++) {
    if (k > 1) t += STAGE_MEDIAN_YEARS[k - 1] * Math.exp(g[k - 1] * sigma[k - 1]) * (k >= 3 ? lateSlow : envSlow);
    if (!(t < basis.habitableUntil)) break;
    stageAt[k] = t;
  }
  if (!(stageAt[1] >= 0)) return none;
  return { abiogenesisAt: stageAt[1], stageAt, maxStage };
}

/** Highest stage 1..5 reached at `age` (0 = no life yet or ever). */
export function preStageAt(pre: PreHistory, age: Years): number {
  let k = 0;
  for (let i = 1; i <= 5; i++) if (pre.stageAt[i] <= age) k = i;
  return k;
}

/** Whether a biosphere at stage ≥ 4 on this body greens its land (photosynthetic land life). */
export function greensLand(basis: LifeBasis): boolean {
  return basis.solvent === 'water' && basis.landShare > 0.01 && basis.starTempK > 2300;
}

/**
 * The coarse present-day classification (BodyDescriptor.life) of a pre-intelligent stage, or of a
 * body that once had intelligence (the biosphere outlives the civilization).
 */
export function lifeLevelOf(basis: LifeBasis, stage: number): LifeLevel {
  if (stage <= 0) return 'none';
  return stage >= 4 && greensLand(basis) ? 'vegetation' : 'microbial';
}

/* ---- registry: the generator records each body's basis as it builds the body ---- */

const BASIS = new WeakMap<BodyDescriptor, LifeBasis>();
const PRE = new WeakMap<BodyDescriptor, PreHistory>();

export function registerLifeBasis(body: BodyDescriptor, basis: LifeBasis, pre: PreHistory): void {
  BASIS.set(body, basis);
  PRE.set(body, pre);
}

/** Basis recorded by the generator (null for authored bodies and giants). */
export function recordedBasis(body: BodyDescriptor): LifeBasis | null {
  return BASIS.get(body) ?? null;
}

export function recordedPreHistory(body: BodyDescriptor): PreHistory | null {
  return PRE.get(body) ?? null;
}
