/**
 * Phase 5 ground truth: life histories, biospheres, species and the alien-civilization model.
 * Pure / deterministic (seed + body + age; civ state only through `state.life`). Internal to src/sim:
 * the app, UI and renderer use the observed views in ./views.ts.
 *
 *   prehistory.ts  stages 1..5 from the body's life basis (called by the generator)
 *   history.ts     nominal civilization trajectories, the neighbourhood arrangement, LifeHistory
 *   species.ts     procedural species        biosphere.ts  ecosystem summaries
 *   civ.ts         stored aggregate civilization model     detect.ts  detections, events, decoding
 */
import * as rngLib from '../../core/rng';
import type { AlienCivState, BiosphereDescriptor, BodyId, GameEvent, GameState, LifeHistory, LifeState, SpeciesDescriptor, SpeciesId, Years } from '../types';
import { getBody, getSystem } from '../universe';
import { EARTH_ID } from '../universe/sol';
import { civAliveAt, fullHistory, fullHistoryOf, lifeHistoryOf, type FullHistory } from './history';
import { bioStageIndex, biosphereOf } from './biosphere';
import { greensLand } from './prehistory';
import { LIFE_TICK_YEARS, TRAIL_MARGIN_YEARS, civIdOf, createCiv, settleOrder, tickCiv, traitsOf, type CivTraits } from './civ';
import { detect, distanceOf, detectCtx, type DetectCtx } from './detect';
import { civBodies, galacticCivBodies } from './registry';
import { systemDistanceLy } from '../planetary/knowledge';
import { HUMAN_SPECIES_ID } from '../planetary/suitability';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
const { nextFloat, seedRng } = rngLib;

/** Life history of a body at `age` (pure, cached per seed + body). */
export function lifeHistory(seed: string, bodyId: BodyId, age: Years): LifeHistory {
  return lifeHistoryOf(fullHistory(seed, bodyId), age);
}

const EARTH_BIOSPHERE: BiosphereDescriptor = {
  bodyId: EARTH_ID, biochemistry: 'carbon-water',
  domains: [{ domain: 'aquatic', share: 0.55 }, { domain: 'land', share: 0.37 }, { domain: 'subsurface', share: 0.07 }, { domain: 'aerial', share: 0.01 }],
  biomassEarth: 1, complexity: 1, diversity: 1, photosynthesis: true, atmosphereModified: true,
  summary: 'A rich web of complex organisms in the seas and across the land; photosynthesis has filled the air with oxygen.',
};

/** Ecosystem of a body at `age`; null when it has no life then. */
export function biosphere(seed: string, bodyId: BodyId, age: Years): BiosphereDescriptor | null {
  if (bodyId === EARTH_ID) return age >= lifeHistory(seed, EARTH_ID, age).stageAt.land! ? EARTH_BIOSPHERE : null;
  return biosphereOf(fullHistory(seed, bodyId), age);
}

/** 0..1 share of a body's vegetation potential realised by its native life at `age` (land plants or their equivalent). */
export function vegetationAt(seed: string, bodyId: BodyId, age: Years): number {
  const f = fullHistory(seed, bodyId);
  if (bodyId === EARTH_ID) return age >= lifeHistoryOf(f, age).stageAt.land! ? 1 : 0;
  return f.basis && greensLand(f.basis) && bioStageIndex(f, age) >= 4 ? 1 : 0;
}

/** The intelligent species of a body (`species:<bodyId>`), or null if none ever evolves there. */
export function speciesOfBody(seed: string, bodyId: BodyId): SpeciesDescriptor | null {
  return fullHistory(seed, bodyId).species;
}

/** Species descriptor by id (null for unknown ids and humans, whose profile lives in planetary/suitability). */
export function speciesDescriptor(seed: string, id: SpeciesId): SpeciesDescriptor | null {
  if (id === HUMAN_SPECIES_ID || !id.startsWith('species:')) return null;
  const bodyId = id.slice('species:'.length);
  try {
    return speciesOfBody(seed, bodyId);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ civilizations */

const TRAITS = new WeakMap<FullHistory, { traits: CivTraits; order: BodyId[] }>();
function traitsFor(seed: string, f: FullHistory): { traits: CivTraits; order: BodyId[] } {
  let t = TRAITS.get(f);
  if (!t) {
    const star = getSystem(seed, f.body.id.split(':')[0]).star;
    t = { traits: traitsOf(f, f.civ!, star.luminositySolar), order: settleOrder(seed, f) };
    TRAITS.set(f, t);
  }
  return t;
}

const CIV_TRAITS = new WeakMap<AlienCivState, { seed: string; t: { traits: CivTraits; order: BodyId[] } }>();
export function civTraits(seed: string, civ: AlienCivState): { traits: CivTraits; order: BodyId[] } {
  const hit = CIV_TRAITS.get(civ);
  if (hit && hit.seed === seed) return hit.t;
  const t = traitsFor(seed, fullHistory(seed, civ.homeBodyId));
  CIV_TRAITS.set(civ, { seed, t });
  return t;
}

const trailYearsOf = (state: GameState, systemId: string) => systemDistanceLy(state.seed, state.player.homeSystemId, systemId) + TRAIL_MARGIN_YEARS;


/** Whether a nominal civilization still leaves anything at `age` (alive, or ruins not yet erased). */
function existsAt(f: FullHistory, age: Years): boolean {
  const p = f.civ!;
  return age >= p.t[0] && (civAliveAt(p, age) || age < p.ruinsUntil);
}

function newCiv(state: GameState, f: FullHistory, age: Years): AlienCivState {
  return createCiv(state.seed, f, traitsFor(state.seed, f).traits, age, trailYearsOf(state, f.body.id.split(':')[0]));
}

/**
 * Phase 7: the civilizations of the wider stellar neighbourhood (a simulated sample, see history.ts
 * `galacticArrangement`) join once the player's civilization has radio — before that nothing of them could matter, and
 * generating their worlds is not free. They then start from their nominal trajectories at that age, exactly like the
 * civilizations at a game start.
 */
export function widened(state: GameState): boolean {
  const civ = state.player.civId ? state.civs[state.player.civId] : undefined;
  return !!civ && civ.research.completed.includes('radio');
}

/** Initial life state of a game at `state.age` (civilizations that already exist, empty discoveries). */
export function createLife(state: GameState): LifeState {
  const civs: Record<string, AlienCivState> = {};
  // Nearest first (the catalogue systems before the wider neighbourhood of Phase 7).
  const start = [...civBodies(state.seed), ...(widened(state) ? galacticCivBodies(state.seed) : [])].filter((c) => c.t5 <= state.age)
    .map((c) => ({ ...c, d: systemDistanceLy(state.seed, state.player.homeSystemId, c.bodyId.split(':')[0]) }))
    .sort((a, b) => a.d - b.d || (a.bodyId < b.bodyId ? -1 : 1));
  for (const { bodyId } of start) {
    const f = fullHistoryOf(state.seed, getBody(state.seed, bodyId));
    if (!existsAt(f, state.age)) continue;
    civs[civIdOf(bodyId)] = newCiv(state, f, state.age);
  }
  return {
    civs, discoveries: [], nextDiscoveryId: 1, nextTickAge: state.age, programme: null, decoded: {},
    rng: seedRng(`${state.seed}|life|${state.scenarioId}`),
  };
}

/** Biosignatures are re-checked once a century (biospheres change over millions of years) and whenever the reach changes. */
const BIO_CHECK_YEARS = 100;
const DRAWS = [0, 0, 0, 0];

/** Sorted ids of `life.civs`, cached per civs object (only emergence in `tick` adds to it while it is cached). */
const IDS = new WeakMap<Record<string, AlienCivState>, string[]>();
function civIds(life: LifeState): string[] {
  let ids = IDS.get(life.civs);
  if (!ids) { ids = Object.keys(life.civs).sort(); IDS.set(life.civs, ids); }
  return ids;
}

/** One tick at age `a`: emergence of new intelligent species, every living civilization, detection. */
function tick(state: GameState, a: Years, out: GameEvent[], ctx: DetectCtx): void {
  const life = state.life;
  let ids = civIds(life);
  for (const { bodyId, civId, t5 } of civBodies(state.seed)) {
    if (t5 > a) break;
    if (t5 <= a - LIFE_TICK_YEARS || life.civs[civId]) continue;
    const f = fullHistoryOf(state.seed, getBody(state.seed, bodyId));
    life.civs[civId] = newCiv(state, f, a);
    ids = [...ids, civId].sort();
    IDS.set(life.civs, ids);
  }
  if (widened(state)) ids = joinGalactic(state, a, ids);
  for (const id of ids) {
    const civ = life.civs[id];
    if (civ.steppedTo >= a - 1e-9 || civ.stage === 'extinct' || civ.stage === 'abandoned') { if (civ.steppedTo < a) civ.steppedTo = a; continue; }
    const u = DRAWS;
    for (let i = 0; i < 4; i++) u[i] = nextFloat(life.rng);
    const { traits, order } = civTraits(state.seed, civ);
    tickCiv(civ, traits, order, a, u, distanceOf(state, ctx, civ.systemId) + TRAIL_MARGIN_YEARS);
  }
  const century = Math.floor(a / BIO_CHECK_YEARS) !== Math.floor((a - LIFE_TICK_YEARS) / BIO_CHECK_YEARS);
  detect(state, out, a, century, ids, ctx);
}

/** Galactic sample joined per life state (a fresh load checks once more: the check is idempotent). */
const JOINED = new WeakMap<LifeState, true>();

/**
 * The wider neighbourhood: on the first widened tick, every galactic civilization that exists then and is missing joins
 * (from its nominal trajectory); afterwards, those whose species become intelligent join like the catalogue ones.
 */
function joinGalactic(state: GameState, a: Years, ids: string[]): string[] {
  const life = state.life;
  const first = !JOINED.has(life);
  JOINED.set(life, true);
  let added = false;
  for (const { bodyId, civId, t5 } of galacticCivBodies(state.seed)) {
    if (t5 > a) break;
    if (life.civs[civId] || (!first && t5 <= a - LIFE_TICK_YEARS)) continue;
    const f = fullHistoryOf(state.seed, getBody(state.seed, bodyId));
    if (!existsAt(f, a)) continue;
    life.civs[civId] = newCiv(state, f, a);
    added = true;
  }
  if (!added) return ids;
  const next = Object.keys(life.civs).sort();
  IDS.set(life.civs, next);
  return next;
}

/** Advance alien civilizations and detection to `state.age` (called by `advance`). Appends events to `out`. */
export function stepLife(state: GameState, out: GameEvent[]): void {
  const life = state.life;
  if (life.nextTickAge > state.age + 1e-6) return;
  // Technologies and the programme do not change during one call: one detection context for all its ticks.
  const ctx = detectCtx(state);
  while (life.nextTickAge <= state.age + 1e-6) {
    tick(state, life.nextTickAge, out, ctx);
    life.nextTickAge += LIFE_TICK_YEARS;
  }
}

/** Ground-truth civilization (tests / internal). */
export function alienCiv(state: GameState, id: string): AlienCivState | null {
  return state.life.civs[id] ?? null;
}
