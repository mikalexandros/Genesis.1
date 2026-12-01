/**
 * The aggregate model of an alien civilization (stored in GameState.life.civs).
 *
 * A civilization is created from its nominal trajectory (./history.ts) at the age it is first needed
 * (game start, or the tick its species becomes intelligent). From then on it is advanced on the
 * fixed one-year tick grid of `LifeState.nextTickAge` with closed-form relaxations (population,
 * energy, stability) and per-tick hazards (collapse, recovery, extinction, emigration, settling the
 * bodies of its own system), so the result does not depend on how `advance` is called. Its expected
 * pace is the nominal one (a calm run is a few percent faster, a troubled one slower); collapses and
 * recoveries add delays of their own. It never interacts with the player (Phase 7).
 */
import * as mathLib from '../../core/math';
import type { AlienCivSample, AlienCivState, AlienCivStatus, AlienMilestone, BodyDescriptor, BodyId, LifeStage, SpeciesDescriptor, Years } from '../types';
import { getSystem } from '../universe';
import { CIV_STAGE_LIST, RUIN_YEARS, civAliveAt, type CivPlan, type FullHistory } from './history';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
const { clamp, clamp01 } = mathLib;

const L_SUN_W = 3.828e26;
/** Tick of the model, years (the resolution of light-delayed viewing; the model's own timescales are ≥ 30 years). */
export const LIFE_TICK_YEARS = 2;
/** Light-delay margin kept in the trail, years. */
const TRAIL_MARGIN = 6;
const MAX_MILESTONES = 80;

export const civIdOf = (bodyId: BodyId) => `alien:${bodyId}`;

/** 5..9 for a living stage, else -1. */
export function civStageIndex(stage: LifeStage): number {
  const i = CIV_STAGE_LIST.indexOf(stage);
  return i < 0 ? -1 : 5 + i;
}

/* ------------------------------------------------------------------ species-level constants */

export interface CivTraits {
  /** Population multiplier relative to a human-like species on an Earth-like world. */
  popScale: number;
  stabilityTarget: number;
  adaptability: number;
  curiosity: number;
  starW: number;
  /** Years each living stage 5..9 lasts at the nominal pace (spacefaring: to full progress). */
  durations: [number, number, number, number, number];
}

export function traitsOf(f: FullHistory, plan: CivPlan, starLuminositySolar: number): CivTraits {
  const sp = f.species!, b = f.basis!, body = f.body;
  const area = sp.habitat === 'underwater' ? b.oceanShare : sp.habitat === 'ice-shell' || sp.habitat === 'subsurface' ? 0.5
    : sp.habitat === 'amphibious' ? b.landShare + 0.3 * b.oceanShare : sp.habitat === 'aerial' ? 1 : b.landShare;
  const popScale = clamp(((body.radiusKm / 6371) ** 2) * Math.max(0.02, area) / 0.29 * Math.pow(65 / sp.massKg, 0.75), 0.005, 100);
  const t = sp.temperament;
  return {
    popScale,
    stabilityTarget: clamp(0.45 + 0.3 * t.cooperation - 0.25 * t.aggression + 0.15 * sp.adaptability, 0.15, 0.92),
    adaptability: sp.adaptability, curiosity: t.curiosity, starW: starLuminositySolar * L_SUN_W,
    durations: [plan.t[1] - plan.t[0], plan.t[2] - plan.t[1], plan.t[3] - plan.t[2], plan.t[4] - plan.t[3], plan.d9],
  };
}

const POP = [[1e5, 1e6], [3e6, 5e8], [1e9, 6e9], [7e9, 1e10], [1e10, 3e10]];
const PER_CAPITA_W = [[50, 80], [100, 800], [1000, 3000], [5000, 2e4], [3e4, 1e5]];
const lerpLog = (a: number, b: number, p: number) => a * Math.pow(b / a, clamp01(p));

/** Carrying capacity of a living stage at progress p. */
export function capacity(tr: CivTraits, stageIdx: number, p: number, settled: number): number {
  const [a, b] = POP[stageIdx - 5];
  return lerpLog(a, b, p) * tr.popScale * (stageIdx >= 8 ? 1 + 0.5 * Math.max(0, settled - 1) : 1);
}

/** Power harnessed by a population at a stage; a spacefaring civilization at p > 0.5 collects starlight. */
export function energyOf(tr: CivTraits, stageIdx: number, p: number, population: number): number {
  const [a, b] = PER_CAPITA_W[stageIdx - 5];
  let e = population * lerpLog(a, b, p);
  if (stageIdx === 9 && p > 0.5) e = Math.max(e, tr.starW * 0.3 * ((p - 0.5) / 0.5) ** 2);
  return e;
}

/** Megastructure of a civilization at a stage / progress (null = none). */
export function megastructureOf(stage: LifeStage, p: number, hasMilestone: boolean): 'orbital-ring' | 'statite-swarm' | 'dyson-swarm' | null {
  if (!hasMilestone) return null;
  if (stage !== 'spacefaring') return 'orbital-ring';
  return p >= 0.85 ? 'dyson-swarm' : p >= 0.5 ? 'statite-swarm' : 'orbital-ring';
}

/* ------------------------------------------------------------------ settlement order */

/** Bodies of the civilization's own system in the order it settles them (home first). Pure. */
export function settleOrder(seed: string, f: FullHistory): BodyId[] {
  const sys = getSystem(seed, f.body.id.split(':')[0]);
  const sp = f.species!;
  const home = f.body;
  const score = (b: BodyDescriptor) => {
    if (b.class === 'gasGiant' || b.class === 'iceGiant') return -1;
    const dt = Math.abs(b.surface.meanTempC - home.surface.meanTempC);
    const dg = Math.abs(Math.log(Math.max(0.01, b.gravityG) / Math.max(0.01, home.gravityG)));
    const near = b.parentId === home.id ? 40 : 0;
    return 100 + near - dt * 0.3 - dg * 30 - (b.atmosphere ? 0 : 10) - b.radiusKm / 2000 * (sp.extremes.includes('low-gravity') ? -1 : 0);
  };
  return [home.id, ...sys.bodies.filter((b) => b.id !== home.id && score(b) >= 0).sort((a, b) => score(b) - score(a) || (a.id < b.id ? -1 : 1)).map((b) => b.id)];
}

/* ------------------------------------------------------------------ nominal state at an age */

interface Nominal { stage: LifeStage; progress: number; population: number; energyW: number; stability: number; settled: number }

const SETTLE_YEARS_ADVANCED = 400;
const SETTLE_YEARS_SPACE = 60;

function nominalAt(plan: CivPlan, tr: CivTraits, maxSettle: number, age: Years): Nominal {
  if (age >= plan.endAt) return { stage: plan.endKind, progress: 0, population: 0, energyW: 0, stability: 0, settled: 0 };
  let i = 0;
  for (let j = 1; j < 5; j++) if (plan.t[j] <= age) i = j;
  const span = i < 4 ? plan.t[i + 1] - plan.t[i] : plan.d9;
  const p = Number.isFinite(span) && span > 0 ? clamp01((age - plan.t[i]) / span) : 0;
  const idx = 5 + i;
  let settled = 1;
  if (idx >= 8) settled += Math.floor((Math.min(age, plan.t[4]) - plan.t[3]) / SETTLE_YEARS_ADVANCED);
  if (idx === 9) settled += Math.floor((age - plan.t[4]) / SETTLE_YEARS_SPACE);
  settled = Math.min(settled, maxSettle);
  const population = capacity(tr, idx, p, settled);
  return { stage: CIV_STAGE_LIST[i], progress: p, population, energyW: energyOf(tr, idx, p, population), stability: tr.stabilityTarget, settled };
}

const sampleOf = (age: Years, n: AlienCivState): AlienCivSample =>
  ({ age, population: n.population, stage: n.stage, progress: n.progress, energyW: n.energyW, stability: n.stability, status: n.status, settled: n.settledBodyIds.length });

/** Condition of a civilization on its nominal trajectory. */
function nominalStatus(plan: CivPlan, n: Nominal, age: Years): AlienCivStatus {
  if (civAliveAt(plan, age)) return n.stage === 'spacefaring' && n.progress >= 1 ? 'stable' : 'rising';
  return plan.endKind === 'abandoned' ? 'emigrated' : 'extinct';
}

function nominalSample(plan: CivPlan, n: Nominal, age: Years): AlienCivSample {
  const alive = civAliveAt(plan, age);
  return { age, population: n.population, stage: n.stage, progress: n.progress, energyW: n.energyW, stability: n.stability, status: nominalStatus(plan, n, age), settled: alive ? Math.max(1, n.settled) : 0 };
}

/** Ages (nominal) of the megastructure and beacon milestones. */
function nominalExtras(plan: CivPlan, tr: CivTraits): { mega: number; beacon: number } {
  return {
    mega: plan.t[4] + 0.15 * plan.d9,
    beacon: tr.curiosity > 0.45 ? plan.t[3] + 0.5 * (plan.t[4] - plan.t[3]) : Infinity,
  };
}

/** A civilization as it is at `age` according to its nominal trajectory, with its past milestones and a trail covering `trailYears`. */
export function createCiv(seed: string, f: FullHistory, tr: CivTraits, age: Years, trailYears: number): AlienCivState {
  const plan = f.civ!;
  const order = settleOrder(seed, f);
  const n = nominalAt(plan, tr, order.length, age);
  const milestones: AlienMilestone[] = [];
  for (let i = 1; i < 5; i++) if (plan.t[i] <= age && plan.t[i] < plan.endAt) milestones.push({ age: plan.t[i], kind: 'stage', stage: CIV_STAGE_LIST[i] });
  const settledIds = order.slice(0, Math.max(1, n.settled));
  // Settlement dates follow the nominal pace.
  for (let s = 1; s < settledIds.length; s++) {
    const adv = Math.floor((plan.t[4] - plan.t[3]) / SETTLE_YEARS_ADVANCED);
    const at = s <= adv ? plan.t[3] + s * SETTLE_YEARS_ADVANCED : plan.t[4] + (s - adv) * SETTLE_YEARS_SPACE;
    if (at <= age) milestones.push({ age: at, kind: 'settlement', bodyId: settledIds[s] });
  }
  const ex = nominalExtras(plan, tr);
  if (ex.mega <= age && ex.mega < plan.endAt) milestones.push({ age: ex.mega, kind: 'megastructure' });
  if (ex.beacon <= age && ex.beacon < plan.endAt) milestones.push({ age: ex.beacon, kind: 'beacon' });
  if (plan.endAt <= age) milestones.push({ age: plan.endAt, kind: plan.endKind === 'abandoned' ? 'emigration' : 'extinction' });
  milestones.sort((a, b) => a.age - b.age);
  const trail: AlienCivSample[] = [];
  const start = Math.max(plan.t[0], age - trailYears);
  for (let a = 0; age + a >= start - 1e-9; a -= LIFE_TICK_YEARS) trail.unshift(nominalSample(plan, nominalAt(plan, tr, order.length, age + a), age + a));
  const alive = civAliveAt(plan, age);
  return {
    id: civIdOf(f.body.id), speciesId: f.species!.id, homeBodyId: f.body.id, systemId: f.body.id.split(':')[0],
    emergedAt: plan.t[0], stage: n.stage, progress: n.progress, population: n.population, energyW: n.energyW, stability: n.stability,
    status: nominalStatus(plan, n, age),
    settledBodyIds: alive ? settledIds : [], milestones, trail, steppedTo: age,
  };
}

/* ------------------------------------------------------------------ one tick */

/** Shocks: per-year chance, and the largest loss of stability (the loss is uniform up to it). */
const SHOCK_RATE = 0.01, SHOCK_MAX = 0.3;
/** Mean stability lost to shocks at equilibrium: rate × mean loss × relaxation time (30 years, on the tick grid). */
const SHOCK_MEAN_LOSS = SHOCK_RATE * (SHOCK_MAX / 2) * (LIFE_TICK_YEARS / (1 - Math.exp(-LIFE_TICK_YEARS / 30)));

/** Per-year hazard of collapse by living stage 5..9 at the target stability. */
/** (Stage 9: an interstellar civilization over-extends — wars, schisms, frontier revolts: rare but real, Phase 7.) */
const COLLAPSE = [0, 1 / 20000, 1 / 3000, 1 / 6000, 1 / 40000];

/** Highest living stage the civilization has reached (from its milestones; at least stage 5). */
export function peakStage(civ: AlienCivState): number {
  let best = Math.max(5, civStageIndex(civ.stage));
  for (const m of civ.milestones) if (m.stage) best = Math.max(best, civStageIndex(m.stage));
  return best;
}

/** The stage it fell from (last stage milestone before a collapse). */
function fallenFrom(civ: AlienCivState): number {
  for (let i = civ.milestones.length - 1; i >= 0; i--) {
    const m = civ.milestones[i];
    if (m.stage && civStageIndex(m.stage) > 0) return civStageIndex(m.stage);
  }
  return 6;
}

function pushMilestone(civ: AlienCivState, m: AlienMilestone): void {
  civ.milestones.push(m);
  if (civ.milestones.length > MAX_MILESTONES) {
    const i = civ.milestones.findIndex((x) => x.kind === 'settlement' || x.kind === 'collapse' || x.kind === 'recovery');
    civ.milestones.splice(i >= 0 ? i : 0, 1);
  }
}

export const hasMilestone = (civ: AlienCivState, kind: AlienMilestone['kind']) => civ.milestones.some((m) => m.kind === kind);

/** Ruins of a dead civilization are visible until this age (Infinity while alive / collapsed). */
export function ruinsUntil(civ: AlienCivState): number {
  if (civ.stage !== 'extinct' && civ.stage !== 'abandoned') return Infinity;
  const end = civ.milestones.findLast((m) => m.kind === 'extinction' || m.kind === 'emigration');
  return (end?.age ?? civ.steppedTo) + RUIN_YEARS[peakStage(civ)];
}

/**
 * Advance one civilization by one tick ending at `age`. `u` are four uniform draws for this tick
 * (always consumed, whatever happens). Returns the milestones that occurred.
 */
export function tickCiv(civ: AlienCivState, tr: CivTraits, order: BodyId[], age: Years, u: readonly number[], trailYears: number): AlienMilestone[] {
  const T = LIFE_TICK_YEARS;
  const events: AlienMilestone[] = [];
  const mark = (m: AlienMilestone) => { pushMilestone(civ, m); events.push(m); };
  const idx = civStageIndex(civ.stage);
  if (civ.stage === 'collapsed') {
    const from = fallenFrom(civ);
    const recover = (0.2 + tr.adaptability) / 400;
    const die = (1 - tr.adaptability) / 6000 * (from >= 7 ? 2 : 1);
    civ.population += (0.1 * capacity(tr, Math.max(6, from - 1), 0, 1) - civ.population) * (1 - Math.exp(-T / 200));
    civ.energyW = energyOf(tr, 6, 0, civ.population);
    if (u[0] < 1 - Math.exp(-die * T)) {
      civ.stage = 'extinct'; civ.status = 'extinct'; civ.population = 0; civ.energyW = 0; civ.settledBodyIds = [];
      mark({ age, kind: 'extinction' });
    } else if (u[1] < 1 - Math.exp(-recover * T)) {
      const to = CIV_STAGE_LIST[Math.max(6, from - 1) - 5];
      civ.stage = to; civ.progress = 0; civ.status = 'recovering'; civ.stability = Math.max(civ.stability, 0.4);
      mark({ age, kind: 'recovery', stage: to });
    }
  } else if (idx >= 5) {
    const S0 = tr.stabilityTarget;
    // Stability relaxes to the species' target with occasional shocks; industrialisation is a stressful time.
    const target = clamp(S0 - (idx === 7 ? 0.08 : 0), 0.05, 0.95);
    civ.stability += (target - civ.stability) * (1 - Math.exp(-T / 30));
    if (u[2] < SHOCK_RATE * T) civ.stability = Math.max(0.02, civ.stability - SHOCK_MAX * u[3]);
    // Progress speeds up / slows down with stability around its expected value in this stage (the target
    // less the mean loss to shocks), so the expected pace is the nominal one.
    const pRate = (0.5 + civ.stability) / (0.5 + target - SHOCK_MEAN_LOSS) / tr.durations[idx - 5];
    if (Number.isFinite(pRate) && pRate > 0) civ.progress = Math.min(1, civ.progress + pRate * T);
    if (civ.progress >= 1 && idx < 9) {
      civ.stage = CIV_STAGE_LIST[idx - 4];
      civ.progress = 0;
      mark({ age, kind: 'stage', stage: civ.stage });
    }
    const i2 = civStageIndex(civ.stage);
    // Settling its own system, megastructures and beacons.
    if (i2 >= 8 && civ.settledBodyIds.length < order.length && u[1] < T / (i2 === 9 ? SETTLE_YEARS_SPACE : SETTLE_YEARS_ADVANCED)) {
      const next = order.find((id) => !civ.settledBodyIds.includes(id));
      if (next) { civ.settledBodyIds.push(next); mark({ age, kind: 'settlement', bodyId: next }); }
    }
    if (i2 === 9 && civ.progress >= 0.15 && !hasMilestone(civ, 'megastructure')) mark({ age, kind: 'megastructure' });
    if (i2 >= 8 && tr.curiosity > 0.45 && !hasMilestone(civ, 'beacon') && u[3] < T / 300) mark({ age, kind: 'beacon' });
    const cap = capacity(tr, i2, civ.progress, civ.settledBodyIds.length);
    civ.population += (cap - civ.population) * (1 - Math.exp(-T / (i2 >= 7 ? 40 : 400)));
    civ.energyW = energyOf(tr, i2, civ.progress, civ.population);
    if (civ.status === 'recovering' && civ.stability > 0.5) civ.status = 'rising';
    else if (civ.status !== 'recovering') civ.status = civ.stability < 0.3 ? 'declining' : i2 === 9 && civ.progress >= 1 ? 'stable' : 'rising';
    // Hazards: collapse (stage ≥ 6), quiet extinction (stage 5), emigration (a spacefaring civilization at its peak).
    const m = clamp(((1 - civ.stability) / Math.max(0.05, 1 - S0)) ** 2, 0.2, 20);
    if (i2 === 5) {
      if (u[0] < 1 - Math.exp(-T / 4e6)) { civ.stage = 'extinct'; civ.status = 'extinct'; civ.population = 0; civ.energyW = 0; civ.settledBodyIds = []; mark({ age, kind: 'extinction' }); }
    } else if (u[0] < 1 - Math.exp(-COLLAPSE[i2 - 5] * m * T)) {
      mark({ age, kind: 'collapse' });
      civ.stage = 'collapsed'; civ.status = 'collapsed'; civ.progress = 0;
      civ.population *= 0.3; civ.energyW = energyOf(tr, 6, 0, civ.population);
      civ.settledBodyIds = civ.settledBodyIds.slice(0, 1);
    } else if (i2 === 9 && civ.progress >= 0.9 && u[2] > 1 - T / 2e7) {
      civ.stage = 'abandoned'; civ.status = 'emigrated'; civ.population = 0; civ.energyW = 0; civ.settledBodyIds = [];
      mark({ age, kind: 'emigration' });
    }
  }
  civ.steppedTo = age;
  // Trail: one sample per tick over the light-delay window (plus one older sample to interpolate from).
  if (civ.stage !== 'extinct' && civ.stage !== 'abandoned' || civ.trail.length === 0 || civ.trail[civ.trail.length - 1].stage !== civ.stage) {
    civ.trail.push(sampleOf(age, civ));
  }
  const keepFrom = age - trailYears;
  let drop = 0;
  while (drop + 1 < civ.trail.length && civ.trail[drop + 1].age <= keepFrom) drop++;
  if (drop > 0) civ.trail.splice(0, drop);
  return events;
}

/** The civilization as it was at `age` (the latest trail sample at or before it; null if it did not exist yet). */
export function sampleAt(civ: AlienCivState, age: Years): AlienCivSample | null {
  if (age < civ.emergedAt - 1e-6) return null;
  const tr = civ.trail;
  if (!tr.length) return sampleOf(civ.steppedTo, civ);
  if (age >= tr[tr.length - 1].age) return tr[tr.length - 1];
  if (tr[0].age > age + 1e-6) return tr[0];
  // Binary search for the last sample at or before `age` (trails of distant civilizations hold a hundred samples).
  let lo = 0, hi = tr.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tr[mid].age <= age + 1e-6) lo = mid; else hi = mid - 1;
  }
  return tr[lo];
}

export const TRAIL_MARGIN_YEARS = TRAIL_MARGIN;

/** Species of a civilization's history (for traits). */
export type { SpeciesDescriptor };
