/**
 * Mission planning (pure): target ranges, transfer times and launch windows from orbital mechanics,
 * costs, risks and feasibility. `missionPlan` (the query) and 'mission.launch' (the command) share it.
 */
import { CE_EPOCH_AGE } from '../types';
import type {
  AnomalyId, BodyDescriptor, BodyId, CivState, DriverView, GameState, InfrastructureId, KnowledgeLevel, MissionPlanOptions,
  MissionPlanView, MissionRange, MissionTarget, MissionTypeDef, MissionTypeId, SystemDescriptor, TechId,
} from '../types';
import { EARTH_MASS_SOLAR, hohmannPhaseRad, hohmannYears, orbitPosition, synodicYears } from '../../core/orbits';
import { formatDuration, formatMoney } from '../../core/format';
import * as spaceData from '../data/space';
import { findTech } from '../data/techs';
import * as modifiers from '../stats/modifiers';
import { getSystem } from '../universe';
import { knowledgeLevel, systemDistanceLy } from '../planetary/knowledge';
import { isGiant } from '../planetary/model';
import { suitability, suitabilityScore } from '../planetary/suitability';
import { anomaliesOfSystem } from './anomalies';
import { settlementModel } from './settlements';
import { shipLeg, type ShipLeg } from '../galaxy/drive';

const {
  ANOMALY_DEFS, FUSION_TRAVEL_SHARE, INFRASTRUCTURE_DEFS, SETTLER_COST, SETTLERS, findInfrastructure, findMissionType,
} = spaceData;

const { civStats } = modifiers;
const TAU = Math.PI * 2;
const RANGE_TEXT: Record<MissionRange, string> = { orbit: 'orbit', moon: 'the Moon', planets: 'other worlds of the system', interstellar: 'other stars' };

/** Sim time of the ephemeris (t = calendar year − 2000; see types.ts). */
export const ephemerisTime = (age: number): number => age - CE_EPOCH_AGE - 2000;

export function hasTech(civ: CivState, id: TechId): boolean {
  return civ.research.completed.includes(id);
}

/* ------------------------------------------------------------------ targets + transfers */

export interface Transfer {
  range: MissionRange;
  travelYears: number;
  /** null = launch any time. */
  synodicYears: number | null;
  /** Earliest launch at or after `age` (a window for Hohmann transfers). */
  windowAt(age: number): number;
  /** Cost multiplier from the distance (1 = orbit). */
  distanceFactor: number;
  /** Risk multiplier from the distance. */
  distanceRisk: number;
  /** Transfer ellipse for the renderer (null for ascent / interstellar). */
  arc: { centralId: BodyId; r1Km: number; r2Km: number } | null;
  /** Light-years (interstellar), else 0. */
  distanceLy: number;
  /** Beyond Mars (or another star): deep-space relays matter. */
  deep: boolean;
  /** Interstellar without propulsion. */
  unreachable: string | null;
  /** Phase 7: an interstellar ship leg (drive tier, base it leaves from); null for probes and inside the home system. */
  leg: ShipLeg | null;
}

export function rangeOf(state: GameState, civ: CivState, target: MissionTarget): MissionRange | null {
  const homeSys = civ.homeBodyId.split(':')[0];
  if (target.systemId !== homeSys) return 'interstellar';
  if (!target.bodyId) return null;
  if (target.bodyId === civ.homeBodyId) return 'orbit';
  const body = getSystem(state.seed, homeSys).bodies.find((b) => b.id === target.bodyId);
  if (!body) return null;
  return body.parentId === civ.homeBodyId ? 'moon' : 'planets';
}

function bodyIn(sys: SystemDescriptor, id: BodyId): BodyDescriptor | undefined {
  return sys.bodies.find((b) => b.id === id);
}

/** Heliocentric orbit of a body (a moon: its planet's). */
function helioOf(sys: SystemDescriptor, b: BodyDescriptor): BodyDescriptor {
  let x = b;
  for (let i = 0; i < 4 && x.kind === 'moon'; i++) {
    const p = bodyIn(sys, x.parentId);
    if (!p) break;
    x = p;
  }
  return x;
}

const lonOf = (b: BodyDescriptor, t: number): number => {
  const p = orbitPosition(b.orbit, t);
  return Math.atan2(-p[2], p[0]);
};
const wrap = (a: number): number => {
  let x = a % TAU;
  if (x > Math.PI) x -= TAU;
  if (x <= -Math.PI) x += TAU;
  return x;
};

const TRANSFERS = new Map<string, Transfer>();

export function transferOf(state: GameState, civ: CivState, target: MissionTarget, type: MissionTypeDef): Transfer | null {
  const range = rangeOf(state, civ, target);
  if (!range) return null;
  const fusion = hasTech(civ, 'fusion-drive');
  const speed = civStats(civ).probeSpeedC;
  // Crewed ships between the stars use the drive tier from the nearest base (Phase 7); probes keep their cruise speed.
  const leg = range === 'interstellar' && type.id !== 'interstellar-probe' ? shipLeg(state, civ, target.systemId) : null;
  const key = `${state.seed}|${civ.homeBodyId}|${target.systemId}|${target.bodyId}|${range}|${fusion}|${leg ? `${leg.tier.id}|${leg.fromSystemId}` : speed}`;
  const hit = TRANSFERS.get(key);
  if (hit) return hit;
  const homeSys = getSystem(state.seed, civ.homeBodyId.split(':')[0]);
  const home = bodyIn(homeSys, civ.homeBodyId)!;
  let t: Transfer;
  const any = (age: number): number => age;
  if (range === 'orbit') {
    t = { range, travelYears: 0.002, synodicYears: null, windowAt: any, distanceFactor: 1, distanceRisk: 1, arc: null, distanceLy: 0, deep: false, unreachable: null, leg: null };
  } else if (range === 'moon') {
    const moon = bodyIn(homeSys, target.bodyId!)!;
    const r1 = home.radiusKm + 400, r2 = moon.orbit.semiMajorAxisKm;
    const travel = hohmannYears(r1, r2, EARTH_MASS_SOLAR * home.massEarth);
    t = { range, travelYears: travel, synodicYears: null, windowAt: any, distanceFactor: 1, distanceRisk: 1.05, arc: { centralId: home.id, r1Km: r1, r2Km: r2 }, distanceLy: 0, deep: false, unreachable: null, leg: null };
  } else if (range === 'planets') {
    const body = bodyIn(homeSys, target.bodyId!)!;
    const from = helioOf(homeSys, home), to = helioOf(homeSys, body);
    const r1 = from.orbit.semiMajorAxisKm, r2 = to.orbit.semiMajorAxisKm;
    const mass = homeSys.star.massSolar;
    const hohmann = Math.abs(r2 - r1) < 1 ? 0.05 : hohmannYears(r1, r2, mass);
    const capture = to.id !== body.id ? 0.02 : 0;
    const ratio = Math.abs(Math.log2(Math.max(r1, r2) / Math.max(1, Math.min(r1, r2))));
    const syn = synodicYears(from.orbit.periodYears, to.orbit.periodYears);
    let windowAt = any;
    let synodic: number | null = null;
    if (!fusion && Number.isFinite(syn) && to.id !== from.id) {
      synodic = syn;
      const phi = hohmannPhaseRad(r1, r2);
      const wRel = TAU * (1 / to.orbit.periodYears - 1 / from.orbit.periodYears);
      windowAt = (age: number): number => {
        const tt = ephemerisTime(age);
        const theta = wrap(lonOf(to, tt) - lonOf(from, tt));
        let w = wrap(phi - theta) / wRel;
        w = ((w % syn) + syn) % syn;
        return age + w;
      };
    }
    const travel = (fusion ? Math.max(0.03, FUSION_TRAVEL_SHARE * hohmann) : hohmann) + capture;
    t = {
      range, travelYears: travel, synodicYears: synodic, windowAt, distanceFactor: 1 + (fusion ? 0.3 : 0.6) * ratio,
      distanceRisk: 1 + Math.min(1, 0.08 * travel), arc: to.id !== from.id ? { centralId: homeSys.star.id, r1Km: r1, r2Km: r2 } : null,
      distanceLy: 0, deep: r2 > 2.6 * r1, unreachable: null, leg: null,
    };
  } else if (leg) {
    const d = leg.distanceLy;
    t = {
      range, travelYears: leg.years, synodicYears: null, windowAt: any, distanceFactor: 1 + d / 10, distanceRisk: 1 + Math.min(1.5, d / 15),
      arc: null, distanceLy: d, deep: true, unreachable: leg.reason, leg,
    };
  } else {
    const d = systemDistanceLy(state.seed, homeSys.id, target.systemId);
    const travel = speed > 0 ? d / speed + 1 : Infinity;
    t = {
      range, travelYears: travel, synodicYears: null, windowAt: any, distanceFactor: 1 + d / 10, distanceRisk: 1 + Math.min(1.5, d / 15),
      arc: null, distanceLy: d, deep: true,
      unreachable: speed > 0 ? null : 'No propulsion can cross interstellar space yet (cruise speed 0 c).', leg: null,
    };
  }
  if (TRANSFERS.size > 4000) TRANSFERS.clear();
  TRANSFERS.set(key, t);
  return t;
}

/* ------------------------------------------------------------------ infrastructure + capacity */

/** Active units of an infrastructure kind (all civs' units belong to the player in practice). */
export function activeUnits(state: GameState, civId: string, id: InfrastructureId, age = state.age): number {
  let n = 0;
  for (const u of state.space.infrastructure) if (u.civId === civId && u.defId === id && (u.retiresAge === null || u.retiresAge > age)) n++;
  return n;
}

export function provides(state: GameState, civId: string, cap: 'assembly' | 'shipyard' | 'relay'): boolean {
  return INFRASTRUCTURE_DEFS.some((d) => d.provides.includes(cap) && activeUnits(state, civId, d.id) > 0);
}

/** Missions that occupy a launch slot: planned, launched, in transit. */
export function activeMissions(state: GameState, civId: string): number {
  let n = 0;
  for (const m of state.space.missions) if (m.civId === civId && (m.status === 'planned' || m.status === 'launched' || m.status === 'in-transit')) n++;
  return n;
}

export function launchCapacity(civ: CivState): number {
  return Math.floor(civStats(civ).launchCapacity + 1e-9);
}

/** Units of `id` deployed or on their way (payloads of running missions). */
function pendingUnits(state: GameState, civId: string, id: InfrastructureId): number {
  let n = 0;
  for (const m of state.space.missions) if (m.civId === civId && m.payload.infrastructure === id && (m.status === 'planned' || m.status === 'launched' || m.status === 'in-transit')) n++;
  return n;
}

export function infrastructureBlock(state: GameState, civ: CivState, id: InfrastructureId): string | null {
  const def = findInfrastructure(id);
  if (!def) return `Unknown infrastructure "${id}".`;
  const missing = def.requires.filter((t) => !hasTech(civ, t));
  if (missing.length) return `${def.name} needs ${missing.map((t) => findTech(t)?.name ?? t).join(', ')}.`;
  if (activeUnits(state, civ.id, id) + pendingUnits(state, civ.id, id) >= def.maxUnits) return `${def.name}: all ${def.maxUnits} units are built or on their way.`;
  return null;
}

/* ------------------------------------------------------------------ risk */

export interface Risk { p: number; factors: DriverView[] }

/**
 * Lifetime experience (SpaceState.experience, never trimmed): completed missions of the same type, and of all types weighted
 * by their stage — a mission of a lower stage counts half per stage below (cheap sounding rockets barely teach a lander).
 */
export function experience(state: GameState, type: MissionTypeId): { same: number; all: number; weighted: number } {
  const stage = findMissionType(type)?.stage ?? 1;
  let same = 0, all = 0, weighted = 0;
  for (const id in state.space.experience) {
    const n = state.space.experience[id as MissionTypeId]?.completed ?? 0;
    if (!n) continue;
    all += n;
    if (id === type) same += n;
    const st = findMissionType(id)?.stage ?? 1;
    weighted += n * Math.pow(0.5, Math.max(0, stage - st));
  }
  return { same, all, weighted };
}

export function riskOf(state: GameState, civ: CivState, def: MissionTypeDef, tr: Transfer, target: MissionTarget): Risk {
  const factors: DriverView[] = [];
  let p = def.baseRisk;
  const step = (id: string, label: string, next: number): void => {
    const v = (next - p) * 100;
    if (Math.abs(v) > 1e-6) factors.push({ id, label, value: v, good: v < 0 });
    p = next;
  };
  factors.push({ id: 'base', label: `${def.name}: base risk`, value: p * 100, good: false });
  step('technology', 'Spaceflight technology', p * civStats(civ).missionRisk);
  const ex = experience(state, def.id);
  step('experience', `Experience (${ex.same} such missions, ${ex.all} in all completed; earlier stages count less)`, p * Math.max(0.5, Math.pow(0.92, ex.same) * Math.pow(0.99, Math.min(30, ex.weighted))));
  step('distance', tr.range === 'interstellar' ? `Distance (${tr.distanceLy.toFixed(1)} ly)` : `Distance (${formatDuration(tr.travelYears)} in flight)`, p * tr.distanceRisk);
  if (tr.deep && !provides(state, civ.id, 'relay')) step('relay', 'No deep-space relay network', p * 1.3);
  if (target.bodyId && def.needsSurface && lethalSurface(state, civ, target.bodyId)) step('environment', 'Lethal surface (heat or crushing pressure)', p * 2.5);
  if (def.crew > 0) step('crew', 'Crew safety margins (abort systems)', p * 0.85);
  const clamped = Math.min(0.9, Math.max(0.005, p));
  if (clamped !== p) step('bounds', 'Bounds of the estimate', clamped);
  return { p: clamped, factors };
}

const LETHAL = new Map<string, boolean>();
/** Whether no settlement could survive on the body (Venus-like heat or pressure), for the civ's species now. */
export function lethalSurface(state: GameState, civ: CivState, bodyId: BodyId): boolean {
  const key = `${state.seed}|${civ.id}|${civ.research.completed.length}|${bodyId}|${knowledgeLevel(state, bodyId)}`;
  let v = LETHAL.get(key);
  if (v === undefined) {
    v = suitability(state, bodyId, { civId: civ.id }).settlement === 'impossible';
    if (LETHAL.size > 4000) LETHAL.clear();
    LETHAL.set(key, v);
  }
  return v;
}

/* ------------------------------------------------------------------ the plan */

export function knowledgeOfTarget(state: GameState, target: MissionTarget): KnowledgeLevel {
  if (target.bodyId) return knowledgeLevel(state, target.bodyId);
  let best: KnowledgeLevel = 0;
  for (const b of getSystem(state.seed, target.systemId).bodies) best = Math.max(best, knowledgeLevel(state, b.id)) as KnowledgeLevel;
  return best;
}

export function targetName(state: GameState, target: MissionTarget): string {
  try {
    const sys = getSystem(state.seed, target.systemId);
    if (!target.bodyId) return sys.name;
    return sys.bodies.find((b) => b.id === target.bodyId)?.name ?? target.bodyId;
  } catch {
    return target.bodyId ?? target.systemId;
  }
}

/** Active settlement of the civ on a body, if any. */
export function settlementOn(state: GameState, civId: string, bodyId: BodyId) {
  return state.space.settlements.find((s) => s.civId === civId && s.bodyId === bodyId && s.status === 'active') ?? null;
}

/** Investigable anomalies known at the target (never undiscovered ones). */
export function investigableAt(state: GameState, def: MissionTypeDef, target: MissionTarget): AnomalyId[] {
  if (!def.investigates) return [];
  const out: AnomalyId[] = [];
  for (const a of anomaliesOfSystem(state.seed, target.systemId)) {
    const st = state.space.anomalies[a.id];
    if (!st || st.investigatedAge !== null) continue;
    if (target.bodyId !== null && a.bodyId !== target.bodyId) continue;
    const kind = ANOMALY_DEFS.find((k) => k.kind === a.kind);
    if (kind?.investigateBy.includes(def.id)) out.push(a.id);
  }
  return out;
}

export interface PlanCore extends MissionPlanView { transfer: Transfer | null }

export function plan(state: GameState, civId: string, type: MissionTypeId, target: MissionTarget, opts?: MissionPlanOptions): PlanCore {
  const def = findMissionType(type);
  const civ = state.civs[civId];
  const reasons: string[] = [];
  const name = targetName(state, target);
  const blank: PlanCore = {
    type, target, targetName: name, range: null, feasible: false, reasons, cost: { treasury: 0, affordable: false, drivers: [] },
    buildYears: def?.buildYears ?? 0, launchWindow: { launchAge: state.age, waitYears: 0, synodicYears: null }, travelYears: 0, arriveAge: state.age,
    operationsYears: def?.operationsYears ?? 0, successChance: 0, factors: [], crew: def?.crew ?? 0, settlers: 0, payload: null,
    expected: { knowledge: null, prospects: false, searchesLife: false, canInvestigate: [], settlement: null, infrastructure: null, contact: false, text: [] },
    transfer: null,
  };
  if (!def) { reasons.push(`Unknown mission type "${type}".`); return blank; }
  if (!civ) { reasons.push('Unknown civilization.'); return blank; }
  let sys: SystemDescriptor;
  try { sys = getSystem(state.seed, target.systemId); } catch { reasons.push(`Unknown star system "${target.systemId}".`); return blank; }
  const body = target.bodyId ? sys.bodies.find((b) => b.id === target.bodyId) : undefined;
  if (target.bodyId && !body) { reasons.push(`Unknown body "${target.bodyId}".`); return blank; }
  const range = rangeOf(state, civ, target);
  if (!range) { reasons.push('Choose a body of the home system as the target.'); return blank; }
  blank.range = range;

  const missingTech = [...def.requires, ...(def.requiresByRange[range] ?? [])].filter((t) => !hasTech(civ, t));
  if (!(range in def.requiresByRange)) reasons.push(`${def.name} missions cannot go to ${RANGE_TEXT[range]}.`);
  else if (missingTech.length) reasons.push(`Needs ${missingTech.map((t) => findTech(t)?.name ?? t).join(', ')}.`);
  if (target.bodyId === null && !def.systemTarget) reasons.push('Choose a body as the target.');
  const known = knowledgeOfTarget(state, target);
  if (known < 1) reasons.push(`${name} has not been detected yet.`);
  if (body && def.needsSurface && isGiant(body)) reasons.push(`${body.name} has no solid surface.`);
  if (body && def.founds) {
    // Settlers go to another star only to a world surveyed well enough to know it can hold them.
    if (range === 'interstellar' && (known < 2 || suitabilityScore(state, body.id).score === null)) reasons.push(`${body.name} must be surveyed before settlers can be sent.`);
    if (!isGiant(body) && known >= 2 && lethalSurface(state, civ, body.id)) reasons.push(`No settlement can survive on ${body.name}.`);
    const there = settlementOn(state, civId, body.id);
    if (there && def.founds === 'outpost' && there.kind === 'colony') reasons.push(`${there.name} is already a colony.`);
    if (body.id === civ.homeBodyId) reasons.push('Settlers cannot be sent to the home world.');
  }
  const needInfra = def.infrastructureByRange?.[range] ?? [];
  for (const id of needInfra) {
    if (activeUnits(state, civId, id) === 0) reasons.push(`Needs an active ${findInfrastructure(id)?.name ?? id} in orbit.`);
  }
  // Payload
  let payload: InfrastructureId | null = null;
  if (def.builds?.length) {
    payload = opts?.payload ?? def.builds.find((id) => infrastructureBlock(state, civ, id) === null) ?? def.builds[0];
    if (!def.builds.includes(payload)) reasons.push(`A ${def.name.toLowerCase()} cannot deploy ${findInfrastructure(payload)?.name ?? payload}.`);
    else {
      const why = infrastructureBlock(state, civ, payload);
      if (why) reasons.push(why);
    }
  }
  let settlers = 0;
  if (def.founds) {
    const lim = SETTLERS[def.founds];
    settlers = Math.round(opts?.settlers ?? lim.default);
    if (!(settlers >= 1 && settlers <= lim.max)) reasons.push(`Settlers must be between 1 and ${lim.max}.`);
    if (settlers > civ.population * 0.001) reasons.push('Too many settlers for the population.');
  }
  const tr = transferOf(state, civ, target, def);
  if (tr?.unreachable) reasons.push(tr.unreachable);
  const cap = launchCapacity(civ), active = activeMissions(state, civId);
  if (active >= cap) reasons.push(cap === 0 ? 'No launch capacity.' : `All ${cap} launch slots are in use.`);

  // Cost
  const s = civStats(civ);
  const drivers: DriverView[] = [{ id: 'base', label: `${def.name} (at the first rockets' prices)`, value: def.baseCost, good: false }];
  let cost = def.baseCost;
  const term = (id: string, label: string, next: number): void => {
    const v = next - cost;
    if (Math.abs(v) > 1e-3) drivers.push({ id, label, value: v, good: v < 0 });
    cost = next;
  };
  term('launch', 'Launch costs (technology, shipyards)', cost * s.launchCost);
  if (tr) term('distance', 'Distance', cost * tr.distanceFactor);
  if (def.founds && settlers > 0) term('settlers', `${settlers.toLocaleString('en-US')} settlers and their supplies`, cost + settlers * SETTLER_COST[def.founds] * s.launchCost * (tr?.distanceFactor ?? 1));
  const affordable = civ.treasury >= cost;
  if (!affordable) reasons.push(`Costs ${formatMoney(cost)}; the treasury holds ${formatMoney(civ.treasury)}.`);

  const risk = tr ? riskOf(state, civ, def, tr, target) : { p: def.baseRisk, factors: [] };
  const ready = state.age + def.buildYears;
  const launchAge = tr ? tr.windowAt(ready) : ready;
  const travel = tr ? tr.travelYears : 0;
  const ops = operationsYearsOf(def, travel);

  // Expected outcomes (only what the player already knows of)
  const text: string[] = [];
  let knowledge: MissionPlanView['expected']['knowledge'] = null;
  if (def.knowledgeTo !== null) {
    if (body) {
      const from = knowledgeLevel(state, body.id);
      if (from < def.knowledgeTo) { knowledge = { bodyId: body.id, from, to: def.knowledgeTo }; text.push(`${body.name} becomes ${def.knowledgeTo === 3 ? 'explored' : 'surveyed'}.`); }
    } else text.push(`Every world of ${sys.name} becomes explored.`);
  }
  const solid = !!body && !isGiant(body);
  const prospects = !!def.prospects && solid && state.space.prospected[body!.id] === undefined;
  if (prospects) text.push(`Assays the resources of ${body!.name} on the spot.`);
  const searchesLife = (!!def.prospects && solid) || def.id === 'probe-lander' || def.id === 'sample-return' || def.id === 'interstellar-probe';
  if (searchesLife) text.push(def.id === 'interstellar-probe' ? `Searches every world of ${sys.name} for life in place.` : `Searches for life in place.`);
  const canInvestigate = investigableAt(state, def, target);
  if (canInvestigate.length) text.push(`Investigates ${canInvestigate.length} known anomal${canInvestigate.length === 1 ? 'y' : 'ies'}.`);
  if (def.knowledgeTo !== null || def.investigates) text.push('Scans for anomalies.');
  if (def.founds && body) {
    const there = settlementOn(state, civId, body.id);
    text.push(there ? (def.founds === 'colony' && there.kind === 'outpost' ? `Turns ${there.name} into a colony.` : `Reinforces ${there.name}.`) : `Founds a${def.founds === 'outpost' ? 'n outpost' : ' colony'} on ${body.name}.`);
    // Room at the settlement now (as a colony, if this ship makes it one): settlers beyond it fly home again.
    if (there && settlers > 0) {
      const kind = def.founds === 'colony' ? 'colony' : there.kind;
      const room = Math.max(0, Math.floor(settlementModel(state, civ, kind === there.kind ? there : { ...there, kind }).capacity - there.population));
      if (settlers > room) text.push(`${there.name} has room for ${room.toLocaleString('en-US')} more people now: the other ${(settlers - room).toLocaleString('en-US')} settlers would fly home.`);
    }
  }
  if (payload) text.push(`Deploys ${findInfrastructure(payload)?.name ?? payload}.`);
  const contact = !!def.contacts && Object.values(state.life.civs).some((c) => c.systemId === target.systemId && state.life.discoveries.some((d) => d.civId === c.id));
  if (contact) {
    const met = Object.values(state.life.civs).some((c) => c.systemId === target.systemId && state.galaxy?.relations[c.id]?.via === 'border');
    text.push(met ? 'Reaches a civilization our colonists have already met: it will see their home world as it is now.' : 'Reaches a known civilization: first contact.');
  }

  return {
    type, target, targetName: name, range, feasible: reasons.length === 0, reasons,
    cost: { treasury: cost, affordable, drivers }, buildYears: def.buildYears,
    launchWindow: { launchAge, waitYears: launchAge - ready, synodicYears: tr?.synodicYears ?? null },
    travelYears: travel, arriveAge: launchAge + travel, operationsYears: ops,
    successChance: 1 - risk.p, factors: risk.factors, crew: def.crew, settlers, payload,
    expected: { knowledge, prospects, searchesLife, canInvestigate, settlement: def.founds ?? null, infrastructure: payload, contact, text },
    drive: tr?.leg ? { tierId: tr.leg.tier.id, speedC: tr.leg.tier.speedC, accelYears: tr.leg.tier.accelYears, cruiseYears: tr.leg.distanceLy / Math.max(1e-9, tr.leg.tier.speedC) } : null,
    transfer: tr,
  };
}

/** Sample return: the operations phase is the flight home. */
export function operationsYearsOf(def: MissionTypeDef, travelYears: number): number {
  return def.id === 'sample-return' ? travelYears + 0.1 : def.operationsYears;
}
