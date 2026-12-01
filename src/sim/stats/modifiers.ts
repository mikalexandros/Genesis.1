/**
 * Modifier pipeline: effective stats of a civilization = era-dependent base values changed by the
 * effects of every completed technology, every owned upgrade level, the budget policies (as
 * fractional levels above or below their default share) and the timed conditions in force.
 *   value = clamp((base + Σ add) × Π (1 + mul)^levels, min, max)
 */
import type { AdaptationStat, CivState, EffectDef } from '../types';
import { findCondition } from '../data/conditions';
import * as erasData from '../data/eras';
import { POLICIES, policyLevels } from '../data/policies';
import { STATS, statBase, type StatId } from '../data/stats';
import { findTech } from '../data/techs';
import { UPGRADES } from '../data/upgrades';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
const { eraById } = erasData;

export type Stats = Record<StatId, number>;

/**
 * Lessons a settlement technology teaches (adaptation stats) count in full; its yield is the yield of the
 * outpost it founds (sim/space settlements, through `CivExt.space`), not of the technology (Phase 6).
 */
const isAdapt = (e: EffectDef) => e.stat.startsWith('adapt');
const SPACE_STAT_IDS = new Set(['launchCost', 'missionRisk', 'probeSpeedC', 'lifeSupport', 'launchCapacity']);
const keptOfSettlementTech = (e: EffectDef) => isAdapt(e) || SPACE_STAT_IDS.has(e.stat);

interface Cached {
  era: string; techs: number; stats: Stats; upkeepWeight: number;
  /** Sums of technologies, upgrades and policies; `own` adds the timed conditions. */
  base: Sums; own: Sums; world: EffectDef[] | undefined; space: CivState['ext']['space']; galaxy: EffectDef[] | undefined;
  /** Phase 8: player treaties, war, catch-up (CivExt.multiplayer). */
  multiplayer: EffectDef[] | undefined;
  /** Set by `invalidateConditions`: only the timed conditions changed since `own` was summed. */
  conditionsChanged: boolean;
}
const CACHE = new WeakMap<CivState, Cached>();
// The civilization asked about last: nearly every call is for the same one.
let lastCiv: CivState | null = null;
let lastHit: Cached | undefined;

/**
 * Running totals of the effects of the technologies completed so far. The list only ever grows in
 * play; the totals are rebuilt whenever it is found shorter or with a different first or last entry.
 */
interface TechSums {
  count: number; first: string | undefined; last: string | undefined; sums: Sums;
}
const TECH_SUMS = new WeakMap<CivState, TechSums>();

/**
 * Forget the cached stats of a civilization. The simulation calls this whenever upgrade levels,
 * policies or timed conditions change (era and technology changes are detected automatically); GameState is otherwise only
 * mutated through `advance` and `applyCommand`.
 */
export function invalidateStats(civ: CivState): void {
  CACHE.delete(civ);
  if (lastCiv === civ) lastCiv = null;
}

/**
 * Like `invalidateStats`, for a change of the timed conditions only (upgrade levels and policies as
 * they were): the sums of everything else are kept, the stats are recomputed on the next request.
 */
export function invalidateConditions(civ: CivState): void {
  const hit = lastCiv === civ ? lastHit : CACHE.get(civ);
  if (hit) hit.conditionsChanged = true;
}

/**
 * Σ add and Π mul of every stat, by position in STATS. A stat no effect touches holds 0 and 1, which
 * leave the formula exactly as an absent term would ((0 + v) = v, 1 × f = f).
 */
interface Sums { adds: Float64Array; muls: Float64Array }
const STAT_INDEX = new Map<string, number>(STATS.map((def, k) => [def.id, k]));
/** The adaptation stats (the shares a settlement's suitability depends on) and their positions. */
const ADAPT = STATS.flatMap((def, k) => (def.id.startsWith('adapt') ? [{ id: def.id as AdaptationStat, k }] : []));

function blankSums(): Sums {
  return { adds: new Float64Array(STATS.length), muls: new Float64Array(STATS.length).fill(1) };
}

function copySums(from: Sums): Sums {
  return { adds: from.adds.slice(), muls: from.muls.slice() };
}

function accumulate(effects: readonly EffectDef[], levels: number, into: Sums): void {
  const adds = into.adds, muls = into.muls;
  for (const e of effects) {
    const k = STAT_INDEX.get(e.stat);
    if (k === undefined) continue;
    if (e.op === 'add') adds[k] = adds[k] + e.value * levels;
    else muls[k] = muls[k] * (levels === 1 ? Math.max(0, 1 + e.value) : Math.pow(Math.max(0, 1 + e.value), levels));
  }
}

/** Sums of every effect on a civilization except those of the state of the world (`ext.world`). */
function ownSums(civ: CivState): Sums {
  return withConditions(civ, baseSums(civ));
}

/** The timed conditions on top of `base` (which is never modified: with no condition in force it is returned as it is). */
function withConditions(civ: CivState, base: Sums): Sums {
  if (!civ.ext.conditions.length) return base;
  const sums = copySums(base);
  for (const active of civ.ext.conditions) {
    const spec = findCondition(active.id);
    if (spec) accumulate(spec.effects, 1, sums);
  }
  return sums;
}

/** Sums of the technologies, upgrade levels and policies. */
function baseSums(civ: CivState): Sums {
  // Technologies first, from the running totals: only those completed since the last call are added.
  const completed = civ.research.completed;
  let tech = TECH_SUMS.get(civ);
  if (!tech || tech.count > completed.length || (tech.count > 0 && (completed[0] !== tech.first || completed[tech.count - 1] !== tech.last))) {
    tech = { count: 0, first: undefined, last: undefined, sums: blankSums() };
    TECH_SUMS.set(civ, tech);
  }
  for (let i = tech.count; i < completed.length; i++) {
    const t = findTech(completed[i]);
    if (t) accumulate(t.settlement ? t.effects.filter(keptOfSettlementTech) : t.effects, 1, tech.sums);
  }
  tech.count = completed.length;
  tech.first = completed[0];
  tech.last = completed[completed.length - 1];
  const sums = copySums(tech.sums);
  for (const spec of UPGRADES) {
    const level = civ.upgrades[spec.id]?.level ?? 0;
    if (level > 0) accumulate(spec.effects, level, sums);
  }
  for (const policy of POLICIES) {
    const levels = policyLevels(policy, civ.policies[policy.id] ?? policy.defaultShare);
    if (levels !== 0) accumulate(policy.effects, levels, sums);
  }
  return sums;
}

/** The registry as flat arrays (read in the hot loop of `finish`). */
const STAT_IDS: readonly StatId[] = STATS.map((d) => d.id);
const STAT_MIN = Float64Array.from(STATS, (d) => d.min);
const STAT_MAX = Float64Array.from(STATS, (d) => d.max);
/** Scratch rows of `finish` (all zero / one between calls). */
const W_ADD = new Float64Array(STATS.length), W_MUL = new Float64Array(STATS.length).fill(1);
const W_TOUCHED: number[] = [];

/** Every stat (a placeholder fractional value, so the fields start out as doubles), in registry order: copying it gives each Stats object the same shape. */
const BLANK_STATS = Object.fromEntries(STATS.map((def) => [def.id, 0.5])) as Stats;
/** Base values of every stat by era index. */
const BASES: Float64Array[] = [];
const basesOf = (eraIndex: number): Float64Array => (BASES[eraIndex] ??= Float64Array.from(STATS, (def) => statBase(def, eraIndex)));

/**
 * Applies the effects of the state of the world's nations (trade, scientific cooperation, wars — see sim/geo/step.ts),
 * of the civilization's presence in space (infrastructure, settlements — sim/space) and the bounds.
 */
function finish(civ: CivState, own: Sums): Stats {
  const adds = own.adds, muls = own.muls;
  // These effects (a handful) are applied on top of the own sums exactly as `accumulate` would, without copying them.
  const w = civ.ext.world && civ.ext.world.length ? civ.ext.world : null;
  const sp = civ.ext.space && civ.ext.space.effects.length ? civ.ext.space.effects : null;
  const gx = civ.ext.galaxy && civ.ext.galaxy.length ? civ.ext.galaxy : null;
  let world = w && sp ? w.concat(sp) : w ?? sp;
  if (gx) world = world ? world.concat(gx) : gx;
  const mp = civ.ext.multiplayer && civ.ext.multiplayer.length ? civ.ext.multiplayer : null;
  if (mp) world = world ? world.concat(mp) : mp;
  // The world effects, accumulated once into scratch rows (reset below) instead of being searched for every stat.
  const wAdd = W_ADD, wMul = W_MUL, touched = W_TOUCHED;
  touched.length = 0;
  if (world) {
    for (let j = 0; j < world.length; j++) {
      const e = world[j];
      const k = STAT_INDEX.get(e.stat);
      if (k === undefined) continue;
      if (e.op === 'add') wAdd[k] = wAdd[k] + e.value * 1;
      else wMul[k] = wMul[k] * Math.max(0, 1 + e.value);
      touched.push(k);
    }
  }
  const base = basesOf(eraById(civ.era).index);
  const out = { ...BLANK_STATS };
  const ids = STAT_IDS, mins = STAT_MIN, maxs = STAT_MAX;
  for (let k = 0; k < ids.length; k++) {
    const raw = (base[k] + (adds[k] + wAdd[k])) * (muls[k] * wMul[k]);
    const lo = mins[k], hi = maxs[k];
    // Non-finite values (NaN, ±Infinity: raw − raw is NaN) fall to the minimum, as before.
    out[ids[k]] = raw - raw === 0 ? (raw < lo ? lo : raw > hi ? hi : raw) : lo;
  }
  for (const k of touched) { wAdd[k] = 0; wMul[k] = 1; }
  return out;
}

export function computeStats(civ: CivState): Stats {
  return finish(civ, ownSums(civ));
}

/** Effective stats, cached until the civilization's era, technologies or upgrade levels change. */
function cached(civ: CivState): Cached {
  let hit = lastCiv === civ ? lastHit : CACHE.get(civ);
  const techs = civ.research.completed.length;
  if (!hit || hit.era !== civ.era || hit.techs !== techs) {
    let upkeepWeight = 0;
    for (const spec of UPGRADES) upkeepWeight += (civ.upgrades[spec.id]?.level ?? 0) * spec.upkeepShare;
    const base = baseSums(civ);
    const own = withConditions(civ, base);
    hit = { era: civ.era, techs, stats: finish(civ, own), upkeepWeight, base, own, world: civ.ext.world, space: civ.ext.space, galaxy: civ.ext.galaxy, multiplayer: civ.ext.multiplayer, conditionsChanged: false };
    CACHE.set(civ, hit);
  } else if (hit.conditionsChanged) {
    hit.own = withConditions(civ, hit.base);
    hit.stats = finish(civ, hit.own);
    hit.world = civ.ext.world;
    hit.space = civ.ext.space;
    hit.galaxy = civ.ext.galaxy;
    hit.multiplayer = civ.ext.multiplayer;
    hit.conditionsChanged = false;
  } else if (hit.world !== civ.ext.world || hit.space !== civ.ext.space || hit.galaxy !== civ.ext.galaxy || hit.multiplayer !== civ.ext.multiplayer) {
    // Only the state of the world or the space presence changed (their steps replace the lists): everything else is reused.
    hit.stats = finish(civ, hit.own);
    hit.world = civ.ext.world;
    hit.space = civ.ext.space;
    hit.galaxy = civ.ext.galaxy;
    hit.multiplayer = civ.ext.multiplayer;
  }
  lastCiv = civ;
  lastHit = hit;
  return hit;
}

export function civStats(civ: CivState): Stats {
  return cached(civ).stats;
}

/** Σ level × upkeepShare over all lines (multiply by GDP / pace for ¤ per year). */
export function upkeepWeight(civ: CivState): number {
  return cached(civ).upkeepWeight;
}
