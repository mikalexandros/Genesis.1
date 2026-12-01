/**
 * Outposts and colonies on other bodies (Phase 6). Pure formulas of the settlement, its body's
 * suitability for the civilization's species with its adaptations (Phase 4), life support and supply;
 * the step (dt-robust closed forms on the space tick grid) and what a settlement yields.
 *
 *   efficiency  e = settlementEfficiency (home system, authored bodies) or of the suitability score
 *   capacity    K = base × (0.15 + 0.85 e) × (0.4 + lifeSupport) × habitat × (1 + 0.5 water deposit)
 *   growth      logistic toward K at r (outposts: crew rotation; colonies: births + immigration) × supply
 *   self-suff.  relaxes toward T = (0.05 + 0.45 e + 0.45 lifeSupport) (× 0.8 outposts, + deposits) with τ = 12 y / supply
 *   upkeep      a share of the economy (GDP / era pace, like development upkeep): √launchCost × supply × (1 + 2 (1 − e))
 *               × (fixed + per √person × √P) × (1 − self-sufficiency), ¤ / year from the home budget
 *   unpaid      the budget is in deficit (net income < 0) and the treasury cannot cover a year of the settlement's upkeep:
 *               growth −10 % / year (the people return home), incidents × 3
 *   room        people beyond the capacity (settlers landed into a full habitat, capacity lost) return home
 *   incidents   λ = base × (1 + 1.5 (1 − e)) × (1 − 0.6 lifeSupport) × supply × (3 when unpaid); loss = a share of them
 *   yields      research (and the technology's other effects, for a technology outpost) × e × √(P / P_ref);
 *               ¤ from assayed deposits (abundance ≥ 0.3, anomaly deposits) × e
 */
import type {
  CivState, DriverView, EffectDef, GameEvent, GameState, ResourceKind, SettlementIncident, SettlementState, SupplyPriority,
} from '../types';
import * as spaceData from '../data/space';
import * as rngLib from '../../core/rng';
import { formatInteger } from '../../core/format';
import * as erasData from '../data/eras';
import { findTech } from '../data/techs';
import * as modifiers from '../stats/modifiers';
import type { Stats } from '../stats/modifiers';
import { getBody } from '../universe';
import * as suitabilityLib from '../planetary/suitability';
import { emit } from '../systems/events';
import { anomaliesOfSystem } from './anomalies';
import * as galaxyData from '../data/galaxy';

// Bindings read once at load (step path; see advance.ts): under the test runner every access to an imported name is a getter call.
const { MAX_INCIDENTS, TECH_OUTPOST_POP } = spaceData;
const { nextFloat } = rngLib;
const { civStats } = modifiers;
const { eraById } = erasData;
const { findCharter } = galaxyData;
const { ADAPT_STATS, settlementEfficiency, settlementEfficiencyOfScore, suitability, suitabilityScore } = suitabilityLib;

export const SUPPLY: Record<SupplyPriority, { growth: number; upkeep: number; incident: number; selfSufficiency: number }> = {
  minimal: { growth: 0.5, upkeep: 0.6, incident: 1.6, selfSufficiency: 0.6 },
  normal: { growth: 1, upkeep: 1, incident: 1, selfSufficiency: 1 },
  high: { growth: 1.5, upkeep: 1.6, incident: 0.6, selfSufficiency: 1.4 },
};

/** Upkeep as shares of GDP / era pace (× the factors in the header): calibrated so a fresh low-suitability outpost at modern
 *  launch costs takes about 1.5 % of the treasury income and a 2,000-people colony about 3 %. */
const OUTPOST_UPKEEP_FIXED = 7.4e-4, OUTPOST_UPKEEP_PER_ROOT = 1.2e-4, COLONY_UPKEEP_FIXED = 1.2e-3, COLONY_UPKEEP_PER_ROOT = 4e-5;
const KIND = {
  outpost: { capacity: 400, fixedUpkeep: OUTPOST_UPKEEP_FIXED, perPerson: OUTPOST_UPKEEP_PER_ROOT, rate: 0.25, incident: 0.06, popRef: TECH_OUTPOST_POP, maxSize: 2, research: 0.03, deposit: 2e9 },
  colony: { capacity: 2e6, fixedUpkeep: COLONY_UPKEEP_FIXED, perPerson: COLONY_UPKEEP_PER_ROOT, rate: 0, incident: 0.04, popRef: 1e5, maxSize: 3, research: 0.05, deposit: 5e10 },
} as const;
const HABITAT_ROOM = { 'open-air': 2.5, 'protective-gear': 1.5, 'sealed-habitats': 1 } as const;
const RESOURCE_NAMES: Record<ResourceKind, string> = {
  metals: 'Metals', rareElements: 'Rare elements', hydrocarbons: 'Hydrocarbons', fissiles: 'Fissiles', water: 'Water ice', volatiles: 'Volatiles',
  organics: 'Organics', silicates: 'Silicates', helium3: 'Helium-3', exotics: 'Exotic matter',
};

export interface SettlementModel {
  efficiency: number;
  habitat: 'open-air' | 'protective-gear' | 'sealed-habitats';
  score: number | null;
  capacity: number;
  /** Logistic rate (per year) at the current supply. */
  rate: number;
  selfSufficiencyTarget: number;
  /** ¤ per year at the current supply and self-sufficiency (= upkeepShare × GDP / era pace now). */
  upkeep: number;
  /** Upkeep as a share of GDP / era pace (what the budget charges; CivExt.space.upkeepShare). */
  upkeepShare: number;
  incidentChancePerYear: number;
  lossChancePerYear: number;
  /** ¤ per year from worked deposits. */
  income: number;
  resources: ResourceKind[];
  effects: EffectDef[];
  unpaid: boolean;
}

const HAB = new Map<string, { habitat: SettlementModel['habitat']; score: number | null }>();
/** The suitability view is costly: cached by what it depends on here (the adaptation shares, the knowledge of the body). */
function habitatOf(state: GameState, civ: CivState, bodyId: string, st: Stats): { habitat: SettlementModel['habitat']; score: number | null } {
  const key = `${state.seed}|${civ.id}|${civ.homeBodyId}|${bodyId}|${state.bodies[bodyId]?.knowledge ?? 0}|${adaptKeyOf(st)}`;
  let h = HAB.get(key);
  if (!h) {
    const v = suitability(state, bodyId, { civId: civ.id });
    const hab = v.settlement === 'open-air' || v.settlement === 'protective-gear' ? v.settlement : 'sealed-habitats';
    h = { habitat: hab, score: v.score };
    if (HAB.size > 2000) HAB.clear();
    HAB.set(key, h);
  }
  return h;
}

/** Yield scale of a settlement on a body for the civilization now (Phase 4 settlementEfficiency). */
export function efficiencyOf(state: GameState, civ: CivState, bodyId: string, stats: Stats = civStats(civ)): number {
  if (bodyId.split(':')[0] === civ.homeBodyId.split(':')[0]) return settlementEfficiency(civ.homeBodyId, bodyId, stats);
  const sc = suitabilityScore(state, bodyId).score;
  return settlementEfficiencyOfScore(sc ?? 0);
}

function deposits(state: GameState, s: SettlementState): { resources: ResourceKind[]; worth: number; water: number } {
  const resources: ResourceKind[] = [];
  let worth = 0, water = 0;
  if (state.space.prospected[s.bodyId] !== undefined) {
    const body = getBody(state.seed, s.bodyId);
    for (const [k, v] of Object.entries(body.resources) as [ResourceKind, number][]) {
      if (!(v >= 0.3)) continue;
      resources.push(k);
      worth += v;
      if (k === 'water' || k === 'volatiles') water = Math.max(water, v * 0.5);
    }
  }
  for (const a of anomaliesOfSystem(state.seed, s.bodyId.split(':')[0])) {
    if (a.bodyId !== s.bodyId || !a.reward.deposit || !state.space.anomalies[a.id]?.investigatedAge) continue;
    const d = a.reward.deposit;
    if (!resources.includes(d.resource)) resources.push(d.resource);
    worth += d.richness;
    if (d.resource === 'water' || d.resource === 'volatiles') water = Math.max(water, d.richness);
  }
  return { resources, worth, water };
}

/**
 * What a settlement's formulas take from its body and the civilization's technologies (efficiency, habitat,
 * deposits, a technology outpost's effects): recomputed only when one of the inputs changes (adaptation shares
 * come from technologies only; deposits from assays and investigated anomalies).
 */
interface Fixed {
  stats: Stats; adapt: number[]; knowledge: number; techId: string | undefined; anomalies: number; prospected: number | undefined; kind: string;
  e: number; hab: { habitat: SettlementModel['habitat']; score: number | null }; dep: { resources: ResourceKind[]; worth: number; water: number };
  techEffects: EffectDef[] | null;
}
const FIXED = new WeakMap<SettlementState, Fixed>();
/** Discovered / investigated anomalies (their deposits count): a change marker, computed once per space state and age. */
const ANOMALY_MARK = new WeakMap<GameState['space'], { age: number; mark: number }>();
function anomalyMarkOf(state: GameState): number {
  const hit = ANOMALY_MARK.get(state.space);
  if (hit && hit.age === state.age) return hit.mark;
  let n = 0, inv = 0;
  for (const id in state.space.anomalies) { n++; const a = state.space.anomalies[id]; if (a.investigatedAge !== null) inv += 1 + (a.investigatedBy ?? 0); }
  const mark = n * 1e9 + inv;
  if (hit) { hit.age = state.age; hit.mark = mark; } else ANOMALY_MARK.set(state.space, { age: state.age, mark });
  return mark;
}
/** What efficiency and habitat depend on: the adaptation shares (compared by value) and the knowledge of the body. */
function sameAdapt(f: Fixed, st: Stats): boolean {
  for (let i = 0; i < ADAPT_STATS.length; i++) if (f.adapt[i] !== st[ADAPT_STATS[i]]) return false;
  return true;
}
function adaptKeyOf(st: Stats): string {
  let k = '';
  for (const id of ADAPT_STATS) k += `${st[id]},`;
  return k;
}
function fixedOf(state: GameState, civ: CivState, s: SettlementState, st: Stats): Fixed {
  let f = FIXED.get(s);
  const anomalies = anomalyMarkOf(state);
  const prospected = state.space.prospected[s.bodyId];
  const knowledge = state.bodies[s.bodyId]?.knowledge ?? 0;
  if (f && f.anomalies === anomalies && f.prospected === prospected && f.kind === s.kind && f.knowledge === knowledge && f.techId === s.origin.techId) {
    if (f.stats === st) return f;
    if (sameAdapt(f, st)) { f.stats = st; return f; }
  }
  const tech = s.origin.techId ? findTech(s.origin.techId) : undefined;
  f = {
    stats: st, adapt: ADAPT_STATS.map((id) => st[id]), knowledge, techId: s.origin.techId, anomalies, prospected, kind: s.kind,
    e: efficiencyOf(state, civ, s.bodyId, st), hab: habitatOf(state, civ, s.bodyId, st), dep: deposits(state, s),
    techEffects: tech ? tech.effects.filter((x) => !x.stat.startsWith('adapt') && !isSpaceStat(x.stat)) : null,
  };
  FIXED.set(s, f);
  return f;
}

export function settlementModel(state: GameState, civ: CivState, s: SettlementState, supply: SupplyPriority = s.supply): SettlementModel {
  const st = civStats(civ);
  const k = KIND[s.kind];
  const sp = SUPPLY[supply];
  const fx = fixedOf(state, civ, s, st);
  const e = fx.e;
  const L = st.lifeSupport;
  const hab = fx.hab;
  const dep = fx.dep;
  const capacity = Math.max(4, k.capacity * (0.15 + 0.85 * e) * (0.4 + L) * HABITAT_ROOM[hab.habitat] * (1 + 0.5 * dep.water));
  // Phase 7: a remote colony's charter (absent = directed: factors 1).
  const ch = s.charter ? findCharter(s.charter) : undefined;
  const share = ch ? ch.yieldShare : 1;
  const rate = (s.kind === 'colony' ? 0.01 + 0.04 * e : k.rate) * sp.growth * (ch ? ch.growthFactor : 1);
  const target = Math.min(0.97, (0.05 + 0.45 * e + 0.45 * L) * (s.kind === 'colony' ? 1 : 0.8) + 0.1 * dep.water);
  const upkeepShare = Math.sqrt(Math.max(0, st.launchCost)) * sp.upkeep * (1 + 2 * (1 - e))
    * (k.fixedUpkeep + k.perPerson * Math.sqrt(Math.max(0, s.population))) * (1 - s.selfSufficiency) * (ch ? ch.upkeepFactor : 1);
  const upkeep = upkeepShare * economyOf(civ);
  const unpaid = upkeep > 0 && civ.derived.income < 0 && civ.treasury < upkeep;
  const incident = k.incident * (1 + 1.5 * (1 - e)) * Math.max(0.1, 1 - 0.6 * L) * sp.incident * (unpaid ? 3 : 1);
  const loss = incident * (s.kind === 'outpost' ? 0.004 : 0.001) * (s.population < 30 ? 2 : 1) * (hab.habitat === 'sealed-habitats' ? 1.5 : 1);
  const size = Math.min(k.maxSize, Math.sqrt(Math.max(0, s.population) / k.popRef));
  const scale = e * size * share;
  let effects: EffectDef[];
  if (fx.techEffects) {
    effects = fx.techEffects.map((x) => ({ ...x, value: x.value * scale }));
  } else {
    effects = [{ stat: 'research', op: 'mul', value: k.research * scale }];
    if (s.kind === 'colony') effects.push({ stat: 'industry', op: 'mul', value: 0.03 * scale });
    if (dep.resources.includes('metals') || dep.resources.includes('rareElements')) effects.push({ stat: 'recycling', op: 'add', value: 0.01 * scale });
  }
  const income = dep.worth * k.deposit * e * Math.max(size, s.population > 0 ? 0.2 : 0) * share;
  return {
    efficiency: e, habitat: hab.habitat, score: hab.score, capacity, rate, selfSufficiencyTarget: target, upkeep, upkeepShare,
    incidentChancePerYear: incident, lossChancePerYear: loss, income, resources: dep.resources, effects, unpaid,
  };
}

/** GDP / era pace: what upkeep shares are of (as for development upkeep, systems/conditions.ts). */
export function economyOf(civ: CivState): number {
  return Math.max(0, civ.derived.gdp) / eraById(civ.era).paceYears;
}

const SPACE_STATS = new Set(['launchCost', 'missionRisk', 'probeSpeedC', 'lifeSupport', 'launchCapacity']);
const isSpaceStat = (id: string): boolean => SPACE_STATS.has(id);

/** Logistic growth over dt (closed form; r < 0 = decline). */
export function logistic(P: number, K: number, r: number, dt: number): number {
  if (P <= 0) return 0;
  if (r < 0) return P * Math.exp(r * dt);
  const x = Math.exp(-r * dt);
  return K / (1 + (K / P - 1) * x);
}

/** Growth rate (fraction per year) at the present population. */
export function growthRateOf(m: SettlementModel, s: SettlementState): number {
  if (m.unpaid) return -0.1;
  return m.rate * (1 - s.population / m.capacity);
}

export function growthDrivers(m: SettlementModel, s: SettlementState): DriverView[] {
  const out: DriverView[] = [
    { id: 'rate', label: s.kind === 'colony' ? 'Births and immigration' : 'Crew rotation', value: m.rate, good: true },
    { id: 'crowding', label: `Habitat capacity (${Math.round(m.capacity).toLocaleString('en-US')} people)`, value: -m.rate * (s.population / m.capacity), good: false },
  ];
  if (m.unpaid) out.push({ id: 'unpaid', label: 'Supplies unpaid: the budget is in deficit and the treasury cannot cover them (people return home)', value: -0.1 - growthRateOf({ ...m, unpaid: false }, s), good: false });
  return out;
}

function incident(state: GameState, s: SettlementState, m: SettlementModel, age: number, out: GameEvent[], civ: CivState): void {
  const rng = state.space.rng;
  const u = nextFloat(rng), v = nextFloat(rng), w = nextFloat(rng);
  let kind: SettlementIncident['kind'];
  if (m.unpaid) kind = 'supply-shortfall';
  else if (u < 0.5) kind = 'accident';
  else if (u < 0.8 && m.habitat === 'sealed-habitats') kind = 'life-support';
  else kind = 'hazard';
  const frac = { accident: 0.01 + 0.04 * v, 'life-support': 0.03 + 0.12 * v, hazard: 0.01 + 0.07 * v, 'supply-shortfall': 0.02 + 0.08 * v }[kind];
  const lost = w < m.lossChancePerYear / Math.max(1e-9, m.incidentChancePerYear);
  const deaths = lost ? Math.round(s.population) : Math.min(Math.round(s.population), Math.max(1, Math.round(s.population * frac)));
  const body = getBody(state.seed, s.bodyId).name;
  const what = {
    accident: `An accident at ${s.name}`, 'life-support': `A life-support failure at ${s.name}`,
    hazard: `The environment of ${body} strikes ${s.name}`, 'supply-shortfall': `Supplies run short at ${s.name}`,
  }[kind];
  const text = lost
    ? `${what} could not be contained: the settlement is lost with all ${formatInteger(deaths)} people.`
    : `${what}: ${formatInteger(deaths)} ${deaths === 1 ? 'person dies' : 'people die'}.`;
  s.population = Math.max(0, s.population - deaths);
  s.incidents.push({ age, kind, deaths, text });
  if (s.incidents.length > MAX_INCIDENTS) s.incidents.splice(0, s.incidents.length - MAX_INCIDENTS);
  if (lost || s.population < 1) {
    s.status = 'lost';
    s.endAge = age;
    s.population = 0;
  }
  emit(state, out, {
    kind: 'space', severity: lost ? 'major' : 'notable', icon: 'disaster', title: lost ? `${s.name} lost` : `Incident at ${s.name}`, text,
    consequences: [
      `Incident chance ${(m.incidentChancePerYear * 100).toFixed(1)} % per year (efficiency ${Math.round(m.efficiency * 100)} %, life support, supply ${s.supply})`,
      ...(lost ? ['Its yields and upkeep end'] : []),
    ],
    ref: { civId: civ.id, settlementId: s.id, bodyId: s.bodyId },
  });
}

/**
 * People beyond the capacity go home (population is conserved: they rejoin CivState.population). Returns how many.
 * Used when settlers land into a full habitat and when the capacity shrinks.
 */
export function sendHomeExcess(state: GameState, civ: CivState, s: SettlementState, capacity: number, age: number, out: GameEvent[] | null, why: string): number {
  const excess = Math.floor(s.population - capacity);
  if (!(excess >= 1)) return 0;
  s.population -= excess;
  civ.population += excess;
  if (out) {
    emit(state, out, {
      kind: 'space', severity: 'info', icon: 'home', title: `${formatInteger(excess)} people return from ${s.name}`,
      text: `${why} ${s.name} has room for ${formatInteger(capacity)} people; ${formatInteger(excess)} ${excess === 1 ? 'returns' : 'return'} home.`,
      ref: { civId: civ.id, settlementId: s.id, bodyId: s.bodyId },
    });
  }
  return excess;
}

/** One tick of a settlement. Draws exactly one number from the space stream (plus three on an incident). */
export function stepSettlement(state: GameState, civ: CivState, s: SettlementState, age: number, dt: number, out: GameEvent[]): SettlementModel {
  const m = settlementModel(state, civ, s);
  if (m.unpaid) {
    // Without supplies people leave on the return flights (never silently removed).
    const left = s.population * (1 - Math.exp(-0.1 * dt));
    s.population -= left;
    civ.population += left;
  } else if (s.population > m.capacity) {
    sendHomeExcess(state, civ, s, m.capacity, age, out, 'The habitats are over capacity.');
  } else s.population = logistic(s.population, m.capacity, m.rate, dt);
  const tau = 12 / SUPPLY[s.supply].selfSufficiency;
  s.selfSufficiency += (m.selfSufficiencyTarget - s.selfSufficiency) * (1 - Math.exp(-dt / tau));
  const p = 1 - Math.exp(-m.incidentChancePerYear * dt);
  if (nextFloat(state.space.rng) < p) incident(state, s, m, age, out, civ);
  return m;
}

export { RESOURCE_NAMES };
