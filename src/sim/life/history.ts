/**
 * Complete ground-truth life histories: the pre-intelligent stages (./prehistory.ts) plus, for a body
 * whose life becomes intelligent, the NOMINAL trajectory of its civilization (stage dates 5..9, its
 * end — extinction or emigration — and how long its ruins last). Pure: seed + body (+ age for stage).
 *
 * The nominal trajectory is what the civilization does when nobody simulates it: `lifeStats` and the
 * state of a civilization when a game starts (or when it emerges during play) come from it; from then
 * on the stored aggregate model (./civ.ts) takes over with its own random events.
 *
 * NEIGHBOURHOOD. The catalogue systems near Sol are the part of the universe the player can study,
 * so for every seed they are arranged (deterministically, among the bodies that already have land
 * life at the present epoch) to hold at least one living intelligent species and one exceptional case:
 * a civilization far older than humanity, or the ruins of one that died or left. Only the dates of
 * intelligence change (stages ≤ 4 stay as generated, so descriptors are unaffected). See `neighbourhood`;
 * `biosphereArrangement` likewise gives the nearby systems biospheres at several pre-intelligent stages.
 */
import { nextFloat, seedRng } from '../../core/rng';
import type { BodyDescriptor, BodyId, LifeHistory, LifeStage, SpeciesDescriptor, Years } from '../types';
import { getBody, NEARBY_SYSTEM_IDS, NOW_AGE, getSystem } from '../universe';
import { proceduralStarBasics } from '../universe/generator';
import { EARTH_ID } from '../universe/sol';
import { gauss, preStageAt, recordedBasis, recordedPreHistory, type LifeBasis, type PreHistory } from './prehistory';
import { generateSpecies } from './species';

export const PRE_STAGES: readonly LifeStage[] = ['none', 'primitive', 'aquatic', 'complex', 'land', 'intelligent'];
export const CIV_STAGE_LIST: readonly LifeStage[] = ['intelligent', 'early-civ', 'industrial', 'advanced', 'spacefaring'];

/** Nominal trajectory of a civilization. */
export interface CivPlan {
  /** Override index (0 = the body's natural draw). */
  k: number;
  /** Ages stages 5..9 are reached (index 0 = stage 5); Infinity = never. */
  t: [number, number, number, number, number];
  /** Years from reaching stage 9 to full use of its star (progress 1 of the last stage). */
  d9: number;
  /** End of the civilization on its home world (Infinity = not in the foreseeable future). */
  endAt: number;
  endKind: 'extinct' | 'abandoned';
  /** Until when its ruins can be seen (≥ endAt). */
  ruinsUntil: number;
}

export interface FullHistory {
  body: BodyDescriptor;
  basis: LifeBasis | null;
  pre: PreHistory | null;
  species: SpeciesDescriptor | null;
  civ: CivPlan | null;
}

/** How long the remains of a civilization that reached stage i stay visible (years). */
export const RUIN_YEARS = [0, 0, 0, 0, 0, 0, 3e4, 3e5, 2e6, 3e7];

/** Nominal trajectory of a species that becomes intelligent at `t5`. Pure (seed, body, k). */
export function civTrajectory(seed: string, body: BodyDescriptor, sp: SpeciesDescriptor, t5: number, k: number): CivPlan {
  const bodyId = body.id;
  const rf = industryResources(body);
  const rng = seedRng(`${seed}|civ|${bodyId}|${k}`);
  const g = Array.from({ length: 9 }, () => gauss(rng));
  const u = Array.from({ length: 2 }, () => nextFloat(rng));
  const tp = sp.techPotential;
  const fireless = sp.habitat === 'underwater' || sp.habitat === 'ice-shell' || sp.habitat === 'subsurface';
  const d5 = 2e5 * Math.exp(0.7 * g[0]) / (0.4 + tp);
  const d6 = fireless && u[0] < 0.5 ? Infinity : 1.2e4 * Math.exp(0.8 * g[1]) / (0.3 + tp) / rf * (fireless ? 25 : 1);
  const d7 = 300 * Math.exp(0.6 * g[2]) / (0.3 + tp);
  const d8 = 700 * Math.exp(0.6 * g[3]) / (0.3 + tp);
  const d9 = 5e4 * Math.exp(0.6 * g[4]);
  const t: CivPlan['t'] = [t5, t5 + d5, t5 + d5 + d6, t5 + d5 + d6 + d7, t5 + d5 + d6 + d7 + d8];
  const lPre = 4e6 * Math.exp(g[5]) * (0.5 + sp.adaptability);
  const lTech = 5000 * Math.exp(1.4 * g[6]) * (0.4 + sp.adaptability) * (1.3 - sp.temperament.aggression);
  const lSpace = 6e7 * Math.exp(1.5 * g[7]);
  let endAt: number, endKind: CivPlan['endKind'] = 'extinct';
  if (t5 + lPre < t[2]) endAt = t5 + lPre;
  else if (t[2] + lTech < t[4]) endAt = t[2] + lTech;
  else { endAt = t[4] + lSpace; endKind = u[1] < 0.55 ? 'abandoned' : 'extinct'; }
  let reached = 5;
  for (let i = 1; i < 5; i++) if (t[i] <= endAt) reached = 5 + i;
  const ruinsUntil = endAt + RUIN_YEARS[reached];
  return { k, t, d9, endAt, endKind, ruinsUntil };
}

/**
 * 0.4..1.3: how well the home world's resources support an industrial revolution (metals plus a
 * concentrated energy source: fossil hydrocarbons or fissiles). Speeds up or slows down stage 6 → 7.
 */
export function industryResources(body: BodyDescriptor): number {
  const r = body.resources;
  const metals = r.metals ?? 0, fuel = Math.max(r.hydrocarbons ?? 0, r.fissiles ?? 0);
  return Math.min(1.3, Math.max(0.4, 0.3 + 0.7 * ((metals + fuel) / 2) / 0.5));
}

/** Stage of a nominal civilization at `age` (null before it emerges; after its ruins fade, null too). */
export function civStageAt(plan: CivPlan, age: Years): LifeStage | null {
  if (age < plan.t[0]) return null;
  if (age >= plan.endAt) return age < plan.ruinsUntil ? plan.endKind : null;
  let i = 0;
  for (let j = 1; j < 5; j++) if (plan.t[j] <= age) i = j;
  return CIV_STAGE_LIST[i];
}

/** Living (stage 5..9) at `age`. */
export function civAliveAt(plan: CivPlan, age: Years): boolean {
  return age >= plan.t[0] && age < plan.endAt;
}

/* ------------------------------------------------------------------ Earth (authored) */

const EARTH_STAGE_AGO: Partial<Record<LifeStage, number>> = {
  primitive: 3.8e9, aquatic: 3.5e9, complex: 6e8, land: 4.7e8, intelligent: 3e5, 'early-civ': 1.2e4, industrial: 266,
};

/* ------------------------------------------------------------------ neighbourhood */

interface Override { t5: number; k: number }
const PLANS = new Map<string, Map<BodyId, Override>>();

function naturalPlan(seed: string, body: BodyDescriptor, pre: PreHistory, sp: () => SpeciesDescriptor): CivPlan | null {
  return pre.stageAt[5] >= 0 ? civTrajectory(seed, body, sp(), pre.stageAt[5], 0) : null;
}

const ruinsVisible = (p: CivPlan, age: number) => age >= p.endAt && age < p.ruinsUntil && p.ruinsUntil > p.endAt;
const exceptional = (p: CivPlan, age: number) =>
  (civAliveAt(p, age) && (age - p.t[0] > 1e6 || p.t[3] <= age)) || ruinsVisible(p, age);

/**
 * The deterministic arrangement of the nearby catalogue systems (see the module comment): bodies whose
 * intelligence dates are redrawn, with the redraw index. Candidates have land life at the present
 * epoch; the longer and more habitable, the better.
 */
export function neighbourhood(seed: string): Map<BodyId, Override> {
  let plan = PLANS.get(seed);
  if (plan) return plan;
  plan = new Map();
  PLANS.set(seed, plan);
  if (PLANS.size > 6) PLANS.delete(PLANS.keys().next().value as string);
  const cands: { body: BodyDescriptor; basis: LifeBasis; pre: PreHistory; score: number; natural: CivPlan | null; sp: SpeciesDescriptor }[] = [];
  for (const sysId of NEARBY_SYSTEM_IDS) {
    for (const body of getSystem(seed, sysId).bodies) {
      const basis = recordedBasis(body), pre = recordedPreHistory(body);
      if (!basis || !pre || NOW_AGE >= basis.habitableUntil || preStageAt(pre, NOW_AGE) < 4) continue;
      const sp = generateSpecies(seed, body, basis, sysId);
      cands.push({ body, basis, pre, sp, score: basis.habitability * (NOW_AGE - pre.stageAt[4]), natural: naturalPlan(seed, body, pre, () => sp) });
    }
  }
  if (!cands.length) return plan;
  cands.sort((a, b) => b.score - a.score || (a.body.id < b.body.id ? -1 : 1));
  const alive = (p: CivPlan | null) => p !== null && civAliveAt(p, NOW_AGE);
  const used = new Set<BodyId>();
  /** Try redraws k = 1…400 of a candidate: `when` gives the emergence age for a trajectory drawn at t5 = 0. */
  const redraw = (c: (typeof cands)[number], when: (rel: CivPlan, u: number) => number | null, ok: (p: CivPlan) => boolean): boolean => {
    const rng = seedRng(`${seed}|neighbourhood|${c.body.id}`);
    for (let k = 1; k <= 400; k++) {
      const u = nextFloat(rng);
      const t5 = when(civTrajectory(seed, c.body, c.sp, 0, k), u);
      if (t5 === null || !(t5 > c.pre.stageAt[4])) continue;
      const p = civTrajectory(seed, c.body, c.sp, t5, k);
      if (ok(p)) { plan!.set(c.body.id, { t5, k }); used.add(c.body.id); return true; }
    }
    return false;
  };
  const ancient = (c: (typeof cands)[number]) =>
    redraw(c, (_r, u) => NOW_AGE - Math.pow(10, 6.2 + 1.3 * u), (p) => civAliveAt(p, NOW_AGE) && p.t[4] <= NOW_AGE);
  const anyAlive = cands.some((c) => alive(c.natural));
  const anyExceptional = cands.some((c) => c.natural !== null && exceptional(c.natural, NOW_AGE));
  for (const c of cands) if (c.natural && (alive(c.natural) || exceptional(c.natural, NOW_AGE))) used.add(c.body.id);
  let exceptionalDone = anyExceptional;
  if (!anyAlive) {
    const c = cands.find((x) => !used.has(x.body.id));
    // With a single candidate it must be both: an ancient civilization that is still alive.
    if (c && cands.length === 1 && !anyExceptional) exceptionalDone = ancient(c);
    // Otherwise a young civilization that entered (or is about to enter) its industrial age: its
    // industry began between 120 years ago and 40 years from now (the light of it may not have arrived).
    else if (c && !redraw(c, (r, u) => Number.isFinite(r.t[2]) ? NOW_AGE - r.t[2] - (120 - 160 * u) : null, (p) => civAliveAt(p, NOW_AGE + 60) && p.t[3] > NOW_AGE)) {
      redraw(c, (r, u) => NOW_AGE - r.t[1] - 2e4 * u, (p) => civAliveAt(p, NOW_AGE) && !exceptional(p, NOW_AGE));
    }
  }
  if (!exceptionalDone) {
    const c = cands.find((x) => !used.has(x.body.id));
    if (c) {
      const coin = nextFloat(seedRng(`${seed}|neighbourhood|kind`));
      // Either an ancient civilization (intelligent for 1.5 – 30 million years, still alive) or the ruins of a dead / departed one.
      if (coin < 0.5) ancient(c);
      else redraw(c, (_r, u) => NOW_AGE - Math.pow(10, 5.4 + 1.6 * u), (p) => ruinsVisible(p, NOW_AGE));
    }
  }
  return plan;
}

/* ------------------------------------------------------------------ the wider neighbourhood (Phase 7) */

/** Procedural systems examined for intelligent life (see `galacticArrangement`). */
export const GALACTIC_LIFE_CANDIDATES = 48;
/** Listed procedural systems (galaxy/catalog.ts PROCEDURAL_SYSTEMS; repeated here to keep life independent of the galaxy module). */
const LISTED_PROCEDURAL = 4000;

const CANDIDATES = new Map<string, string[]>();
const GALACTIC = new Map<string, Map<BodyId, Override>>();

/**
 * Procedural systems of the stellar neighbourhood whose life is simulated (Phase 7): the planets of thousands of
 * systems cannot all be generated, so a deterministic sample of old F/G/K stars (the only hosts the generator gives
 * long-lived land biospheres) is examined — GALACTIC_LIFE_CANDIDATES systems drawn by a seeded stream. Cheap (no planets).
 */
export function galacticLifeSystems(seed: string): readonly string[] {
  let c = CANDIDATES.get(seed);
  if (c) return c;
  const pick = seedRng(`${seed}|galife`);
  const seen = new Set<number>();
  const chosen: number[] = [];
  for (let tries = 0; tries < 4 * LISTED_PROCEDURAL && chosen.length < GALACTIC_LIFE_CANDIDATES; tries++) {
    const i = Math.floor(nextFloat(pick) * LISTED_PROCEDURAL);
    if (seen.has(i)) continue;
    seen.add(i);
    const star = proceduralStarBasics(seed, i);
    if (star.temperatureK < 3900 || star.temperatureK > 7500 || star.ageYears < 2.5e9) continue;
    chosen.push(i);
  }
  c = chosen.sort((a, b) => a - b).map((i) => `gx-${i}`);
  if (CANDIDATES.size > 6) CANDIDATES.delete(CANDIDATES.keys().next().value as string);
  CANDIDATES.set(seed, c);
  return c;
}

/**
 * The arrangement of the wider neighbourhood, like `neighbourhood` for the catalogue stars: among the candidate
 * systems' bodies with land life at the present epoch, intelligence dates are redrawn so that the galaxy holds,
 * besides whatever arises naturally, two civilizations far older than humanity (spacefaring for at least ten
 * thousand years), one young living one, the ruins of two dead ones and of one that emigrated. Rare: a handful
 * among thousands of systems. Only the dates of intelligence change (descriptors are unaffected). Generates the
 * candidates' planets (tens of milliseconds): needed only once the wider neighbourhood matters (life/model.ts).
 */
export function galacticArrangement(seed: string): Map<BodyId, Override> {
  let plan = GALACTIC.get(seed);
  if (plan) return plan;
  plan = new Map();
  GALACTIC.set(seed, plan);
  if (GALACTIC.size > 6) GALACTIC.delete(GALACTIC.keys().next().value as string);

  const cands: { body: BodyDescriptor; pre: PreHistory; score: number; natural: CivPlan | null; sp: SpeciesDescriptor }[] = [];
  for (const sysId of galacticLifeSystems(seed)) {
    for (const body of getSystem(seed, sysId).bodies) {
      const basis = recordedBasis(body), pre = recordedPreHistory(body);
      if (!basis || !pre || NOW_AGE >= basis.habitableUntil || preStageAt(pre, NOW_AGE) < 4) continue;
      const sp = generateSpecies(seed, body, basis, sysId);
      cands.push({ body, pre, sp, score: basis.habitability * (NOW_AGE - pre.stageAt[4]), natural: naturalPlan(seed, body, pre, () => sp) });
    }
  }
  cands.sort((a, b) => b.score - a.score || (a.body.id < b.body.id ? -1 : 1));
  const used = new Set<BodyId>();
  for (const c of cands) if (c.natural && (civAliveAt(c.natural, NOW_AGE) || exceptional(c.natural, NOW_AGE))) used.add(c.body.id);
  const redraw = (c: (typeof cands)[number], when: (u: number) => number, ok: (p: CivPlan) => boolean): boolean => {
    const rng = seedRng(`${seed}|galactic|${c.body.id}`);
    for (let k = 1; k <= 400; k++) {
      const t5 = when(nextFloat(rng));
      if (!(t5 > c.pre.stageAt[4])) continue;
      const p = civTrajectory(seed, c.body, c.sp, t5, k);
      if (ok(p)) { plan!.set(c.body.id, { t5, k }); used.add(c.body.id); return true; }
    }
    return false;
  };
  const roles: { when: (u: number) => number; ok: (p: CivPlan) => boolean }[] = [
    // Far ahead of humanity: spacefaring for ten thousand years or more, still alive.
    { when: (u) => NOW_AGE - Math.pow(10, 6 + 1.2 * u), ok: (p) => civAliveAt(p, NOW_AGE) && p.t[4] <= NOW_AGE - 1e4 },
    { when: (u) => NOW_AGE - Math.pow(10, 6 + 1.2 * u), ok: (p) => civAliveAt(p, NOW_AGE) && p.t[4] <= NOW_AGE - 1e4 },
    // Young: alive, not yet spacefaring.
    { when: (u) => NOW_AGE - Math.pow(10, 4.3 + 1.2 * u), ok: (p) => civAliveAt(p, NOW_AGE + 100) && p.t[4] > NOW_AGE && !exceptional(p, NOW_AGE) },
    // Dead: ruins still visible.
    { when: (u) => NOW_AGE - Math.pow(10, 5.4 + 1.6 * u), ok: (p) => ruinsVisible(p, NOW_AGE) && p.endKind === 'extinct' },
    { when: (u) => NOW_AGE - Math.pow(10, 5.4 + 1.6 * u), ok: (p) => ruinsVisible(p, NOW_AGE) && p.endKind === 'extinct' },
    // Departed: reached the stars and left their home world empty.
    { when: (u) => NOW_AGE - Math.pow(10, 6.5 + 1.8 * u), ok: (p) => ruinsVisible(p, NOW_AGE) && p.endKind === 'abandoned' },
  ];
  for (const role of roles) {
    for (const c of cands) {
      if (used.has(c.body.id)) continue;
      if (redraw(c, role.when, role.ok)) break;
    }
  }
  return plan;
}

/**
 * BIOSPHERES of the neighbourhood: besides the civilizations, the nearby systems should show life at
 * different stages. Unless they already do, one simple aquatic water world (the most habitable) is
 * given complex life by now (its multicellularity came earlier), and one other — the least habitable,
 * where life arose late — is still primitive. Both stay 'microbial' in the descriptor
 * (lifeLevelOf maps stages 1..3 alike), and intelligence dates (neighbourhood) are not touched.
 * Returns the arranged pre-histories by body. Pure (seed).
 */
const ARRANGED = new Map<string, Map<BodyId, PreHistory>>();
export function biosphereArrangement(seed: string): Map<BodyId, PreHistory> {
  let out = ARRANGED.get(seed);
  if (out) return out;
  out = new Map();
  ARRANGED.set(seed, out);
  if (ARRANGED.size > 6) ARRANGED.delete(ARRANGED.keys().next().value as string);
  const civs = neighbourhood(seed);
  const aquatic: { body: BodyDescriptor; basis: LifeBasis; pre: PreHistory }[] = [];
  let complex = false, primitive = false;
  for (const sysId of NEARBY_SYSTEM_IDS) {
    for (const body of getSystem(seed, sysId).bodies) {
      const basis = recordedBasis(body), pre = recordedPreHistory(body);
      if (!basis || !pre || pre.abiogenesisAt === null || NOW_AGE >= basis.habitableUntil) continue;
      const k = preStageAt(pre, NOW_AGE);
      const intelligent = civs.has(body.id) || pre.stageAt[5] <= NOW_AGE;
      if (k === 1) primitive = true;
      if ((k === 3 || k === 4) && !intelligent) complex = true;
      if (k === 2 && basis.solvent === 'water' && !intelligent) aquatic.push({ body, basis, pre });
    }
  }
  if (!aquatic.length) return out;
  aquatic.sort((a, b) => b.basis.habitability - a.basis.habitability || (a.body.id < b.body.id ? -1 : 1));
  const g = (bodyId: BodyId) => gauss(seedRng(`${seed}|biospheres|${bodyId}`));
  if (!complex) {
    const c = aquatic[0];
    const room = NOW_AGE - c.pre.stageAt[2];
    if (room > 1e8) {
      const at = NOW_AGE - Math.min(0.8 * room, 4e8 * Math.exp(0.5 * g(c.body.id)));
      const stageAt = c.pre.stageAt.slice();
      stageAt[3] = at;
      out.set(c.body.id, { abiogenesisAt: c.pre.abiogenesisAt, stageAt, maxStage: Math.max(3, c.pre.maxStage) });
    }
  }
  if (!primitive) {
    // The least habitable of the others: its life arose late (abiogenesis is slowest on poor worlds) and
    // is still primitive; every later stage moves by the delay of the second.
    const c = aquatic.filter((x) => !out!.has(x.body.id)).sort((a, b) => a.basis.habitability - b.basis.habitability || (a.body.id < b.body.id ? -1 : 1))[0];
    if (c) {
      const rng = seedRng(`${seed}|biospheres|primitive|${c.body.id}`);
      const born = NOW_AGE - Math.min(0.5 * (NOW_AGE - c.basis.formedAt - 1.5e8), 3e8 * Math.exp(0.5 * gauss(rng)));
      const delay = NOW_AGE + 1e8 * Math.exp(0.6 * gauss(rng)) - c.pre.stageAt[2];
      const stageAt = c.pre.stageAt.map((t, i) => (i === 1 ? born : i >= 2 && t >= 0 ? t + delay : t));
      let maxStage = c.pre.maxStage;
      for (let i = 2; i <= 5; i++) if (!(stageAt[i] < c.basis.habitableUntil)) { stageAt[i] = NaN; maxStage = Math.min(maxStage, i - 1); }
      if (born > c.basis.formedAt) out.set(c.body.id, { abiogenesisAt: born, stageAt, maxStage });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ full history */

const FULL = new WeakMap<BodyDescriptor, FullHistory>();
const NEARBY = new Set(NEARBY_SYSTEM_IDS);

/** Everything about life on a body that does not depend on the age (cached per descriptor). */
export function fullHistoryOf(seed: string, body: BodyDescriptor): FullHistory {
  let f = FULL.get(body);
  if (f) return f;
  const sysId = body.id.split(':')[0];
  const basis = recordedBasis(body);
  const pre = (NEARBY.has(sysId) ? biosphereArrangement(seed).get(body.id) : undefined) ?? recordedPreHistory(body);
  let species: SpeciesDescriptor | null = null;
  let civ: CivPlan | null = null;
  if (basis && pre && pre.maxStage >= 4) {
    const over = NEARBY.has(sysId) ? neighbourhood(seed).get(body.id) : sysId.startsWith('gx-') ? galacticArrangement(seed).get(body.id) : undefined;
    const t5 = over ? over.t5 : pre.stageAt[5];
    if (t5 >= 0 && t5 < basis.habitableUntil) {
      species = generateSpecies(seed, body, basis, sysId);
      civ = civTrajectory(seed, body, species, t5, over ? over.k : 0);
    }
  }
  f = { body, basis, pre, species, civ };
  FULL.set(body, f);
  return f;
}

export function fullHistory(seed: string, bodyId: BodyId): FullHistory {
  return fullHistoryOf(seed, getBody(seed, bodyId));
}

/** Stage (pure, nominal) of a body at `age`. */
export function stageOf(f: FullHistory, age: Years): LifeStage {
  if (f.body.id === EARTH_ID) {
    let s: LifeStage = 'none';
    for (const [k, ago] of Object.entries(EARTH_STAGE_AGO) as [LifeStage, number][]) if (age >= NOW_AGE - ago) s = k;
    return s;
  }
  const { basis, pre } = f;
  if (!basis || !pre || pre.abiogenesisAt === null || age < pre.abiogenesisAt || age >= basis.habitableUntil) return 'none';
  const civ = f.civ ? civStageAt(f.civ, age) : null;
  if (civ) return civ;
  return PRE_STAGES[Math.min(4, preStageAt(pre, age))];
}

/** The LifeHistory contract object. */
export function lifeHistoryOf(f: FullHistory, age: Years): LifeHistory {
  const stageAt: LifeHistory['stageAt'] = {};
  let abiogenesisAt: number | null = null;
  let endsAt: number | null = null;
  if (f.body.id === EARTH_ID) {
    for (const [k, ago] of Object.entries(EARTH_STAGE_AGO) as [LifeStage, number][]) stageAt[k] = NOW_AGE - ago;
    abiogenesisAt = stageAt.primitive!;
    endsAt = NOW_AGE + 1e9;
  } else if (f.basis && f.pre && f.pre.abiogenesisAt !== null) {
    abiogenesisAt = f.pre.abiogenesisAt;
    for (let k = 1; k <= 4; k++) if (f.pre.stageAt[k] >= 0) stageAt[PRE_STAGES[k]] = f.pre.stageAt[k];
    if (f.civ) {
      for (let i = 0; i < 5; i++) if (Number.isFinite(f.civ.t[i]) && f.civ.t[i] < f.civ.endAt) stageAt[CIV_STAGE_LIST[i]] = f.civ.t[i];
      if (Number.isFinite(f.civ.endAt)) stageAt[f.civ.endKind] = f.civ.endAt;
    }
    endsAt = Number.isFinite(f.basis.habitableUntil) ? f.basis.habitableUntil : null;
  }
  return { bodyId: f.body.id, abiogenesisAt, stageAt, endsAt, stage: stageOf(f, age) };
}
