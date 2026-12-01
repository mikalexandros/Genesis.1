/**
 * Phase 7 views (pure queries): drive, galaxy map + system, worlds, alien diplomacy, large-scale events.
 * Everything shown comes from the model's rules (diplomacy.ts / colonies.ts / territory.ts / events.ts): acceptance
 * chances, expected gains and risks are the numbers the step uses.
 */
import type {
  AlienActionView, AlienCivId, AlienDiplomacyView, CivId, CivState, DiplomaticMessageView, DriveView, DriverView, GalacticEventState,
  GalacticEventView, GalaxyCommand, GalaxyKnowledge, GalaxyMapView, GalaxyQuery, GalaxyRouteView, GalaxySystemView, GameState, MissionTarget,
  MissionTypeId, SystemId, TerritorySphereView, WorldEntryView, WorldsView, AlienCivState,
} from '../types';
import {
  GALAXY_FLAG_ACCESSIBLE, GALAXY_FLAG_ALIEN_TERRITORY, GALAXY_FLAG_CATALOG, GALAXY_FLAG_CIV, GALAXY_FLAG_EVENT, GALAXY_FLAG_HOME, GALAXY_FLAG_LIFE,
  GALAXY_FLAG_MISSION_TARGET, GALAXY_FLAG_PLANETS_KNOWN, GALAXY_FLAG_PLAYER_COLONY, GALAXY_FLAG_RUINS, GALAXY_FLAG_VISITED,
} from '../types';
import { hashString } from '../../core/rng';
import { formatMoney, formatNumber } from '../../core/format';
import { DRIVE_TIERS, TREATY_DEFS, findCharter, findGalacticEvent, findTreaty } from '../data/galaxy';
import { findMissionType, MISSION_TYPES } from '../data/space';
import { findTech } from '../data/techs';
import { findCondition } from '../data/conditions';
import { conditionYears } from '../systems/ext';
import { effectTexts, effectViews } from '../stats/effects';
import { getSystem } from '../universe';
import { knowledgeRevision, observationReach } from '../planetary/knowledge';
import { systemView } from '../planetary/views';
import { isGiant } from '../planetary/model';
import { civDiscovered } from '../life/detect';
import { alienCivView } from '../life/views';
import { settlementModel } from '../space/settlements';
import { plan } from '../space/plan';
import { galaxyDescriptor, galaxyInfo, galaxySystems } from './catalog';
import { distanceBetween, driveTierOf, playerBases, shipLeg } from './drive';
import {
  alienDistance, attitudeParts, baselineAttitude, deliberationYears, dispositionOf, fmtLy, fmtYears, isAlive, knownToPlayer, playerOf, techLeadOf, temperamentOf, wellKnown,
} from './common';
import {
  acceptChance, actionBlocks, attitudeTarget, demandReturn, DEMANDS, GOODS, ignoreChance, replyEta, scienceYears, sendingCost, sendingResearch, shockChance, tradeReturn,
} from './diplomacy';
import { designation, expanding, incidentRate, planOf } from './territory';
import { charterOf, commsDelay, independenceOf, loyaltyModel, reportAt, researchYield } from './colonies';
import { consequencesOf, isNews, scaledEffects, titleOf } from './events';
import { growthRateOf } from '../space/settlements';

/* ------------------------------------------------------------------ drive */

export function driveView(state: GameState, civ: CivState | undefined): DriveView {
  const done = new Set(civ?.research.completed ?? []);
  const tier = driveTierOf(civ);
  const i = DRIVE_TIERS.indexOf(tier);
  const nt = DRIVE_TIERS[i + 1];
  let accessible = 0;
  for (const id in state.galaxy.systems) if (state.galaxy.systems[id].accessibleAge !== null) accessible++;
  const drivers: DriverView[] = [];
  if (tier.speedC > 0) {
    drivers.push({ id: 'speed', label: `${tier.name}: cruise speed (fraction of light speed)`, value: tier.speedC, good: true });
    drivers.push({ id: 'accel', label: 'Years to accelerate and to brake (each)', value: tier.accelYears, good: false });
    drivers.push({ id: 'range', label: 'Range from a base, ly', value: tier.rangeLy, good: true });
    if (civ) drivers.push({ id: 'bases', label: 'Bases (home and colonies in other systems)', value: playerBases(state, civ.id).length, good: true });
  }
  return { tier, next: nt ? { tier: nt, missingTechIds: nt.requires.filter((id) => !done.has(id)) } : null, accessibleSystems: accessible, drivers };
}

/** SpaceProgressView.galaxy (player's galactic footprint). */
export function galaxyFootprint(state: GameState): { accessibleSystems: number; colonisedSystems: number; contactedCivs: number; treaties: number } {
  const home = state.player.homeSystemId;
  let accessibleSystems = 0, treaties = 0;
  for (const id in state.galaxy.systems) if (state.galaxy.systems[id].accessibleAge !== null) accessibleSystems++;
  for (const id in state.galaxy.relations) treaties += state.galaxy.relations[id].treaties.length;
  const colonised = new Set<string>();
  for (const s of state.space.settlements) if (s.status === 'active' && s.civId === state.player.civId && s.bodyId.split(':')[0] !== home) colonised.add(s.bodyId.split(':')[0]);
  return { accessibleSystems, colonisedSystems: colonised.size, contactedCivs: Object.keys(state.galaxy.relations).length, treaties };
}

/* ------------------------------------------------------------------ knowledge of systems */

/** Best stored body knowledge per system (missions, contact, star maps). */
function storedBySystem(state: GameState): Map<SystemId, number> {
  const out = new Map<SystemId, number>();
  for (const id in state.bodies) {
    const sys = id.slice(0, id.indexOf(':') < 0 ? id.length : id.indexOf(':'));
    const k = state.bodies[id].knowledge ?? 0;
    if (k > (out.get(sys) ?? 0)) out.set(sys, k);
  }
  return out;
}

function reachLevel(reach: { detectLy: number; surveyLy: number; exploreLy: number }, d: number): GalaxyKnowledge {
  return d <= reach.exploreLy ? 3 : d <= reach.surveyLy ? 2 : d <= reach.detectLy ? 1 : 0;
}

export function systemKnowledge(state: GameState, id: SystemId, d: number, stored = storedBySystem(state), reach = observationReach(state)): GalaxyKnowledge {
  if (id === state.player.homeSystemId) return 3;
  const r = state.galaxy.systems[id]?.knowledge ?? 0;
  return Math.max(r, reachLevel(reach, d), stored.get(id) ?? 0) as GalaxyKnowledge;
}

/* ------------------------------------------------------------------ the map */

const civColor = (id: string): [number, number, number] => {
  const h = (hashString(id) % 360) / 360;
  const f = (n: number) => { const k = (n + h * 12) % 12; return 0.55 - 0.45 * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0), f(8), f(4)];
};

/** Known alien civilizations: their homes (alive, ruins) and their territory spheres. */
function knownCivs(state: GameState): AlienCivState[] {
  return Object.keys(state.life.civs).sort().map((id) => state.life.civs[id]).filter((c) => knownToPlayer(state, c));
}

function territories(state: GameState): TerritorySphereView[] {
  const out: TerritorySphereView[] = [];
  for (const c of knownCivs(state)) {
    const t = state.galaxy.territories[c.id];
    const home = galaxyDescriptor(state.seed, c.systemId);
    if (!t || !home || !isAlive(c) || !t.systems.length) continue;
    const exact = wellKnown(state, c);
    out.push({
      owner: 'alien', alienCivId: c.id, name: alienCivView(state, c.id)?.name ?? designation(state, c), centerLy: [...home.offsetLy] as [number, number, number],
      radiusLy: Math.max(1, t.radiusLy), systemIds: exact ? [c.systemId, ...t.systems] : [c.systemId], color: civColor(c.id),
      tension: state.galaxy.relations[c.id]?.tension ?? 0, estimated: !exact,
    });
  }
  const civ = playerOf(state);
  if (civ) {
    const bases = playerBases(state, civ.id).slice(1);
    if (bases.length) {
      out.push({
        owner: 'player', alienCivId: null, name: civ.name, centerLy: [0, 0, 0],
        radiusLy: Math.max(...bases.map((b) => distanceBetween(state.seed, state.player.homeSystemId, b))), systemIds: [state.player.homeSystemId, ...bases],
        color: [0.35, 0.75, 1], tension: 0, estimated: false,
      });
    }
  }
  return out;
}

function routes(state: GameState): GalaxyRouteView[] {
  const out: GalaxyRouteView[] = [];
  const home = state.player.homeSystemId;
  for (const m of state.space.missions) {
    if (m.target.systemId === home || (m.status !== 'launched' && m.status !== 'in-transit')) continue;
    const span = m.arriveAge - m.launchAge;
    const kind: GalaxyRouteView['kind'] = m.type === 'interstellar-probe' ? 'probe' : m.type === 'survey-ship' ? 'survey' : m.type === 'colony-ship' ? 'colony' : 'other';
    out.push({
      missionId: m.id, owner: 'player', alienCivId: null, fromSystemId: m.fromSystemId ?? home, toSystemId: m.target.systemId,
      progress: span > 0 ? Math.min(1, Math.max(0, (state.age - m.launchAge) / span)) : 1, kind, arriveAge: m.arriveAge,
    });
  }
  return out;
}

function eventStatus(state: GameState, ev: GalacticEventState): GalacticEventView['status'] {
  if (ev.observedAge > state.age + 1e-9) return 'incoming';
  return ev.effectUntil !== null && state.age < ev.effectUntil ? 'active' : 'past';
}

/** Events the player has heard of (observed, news). */
const heardOf = (state: GameState): GalacticEventState[] => state.galaxy.events.filter((e) => e.applied && isNews(e) && e.observedAge <= state.age + 1e-9);

/** Cheap key of everything the map's arrays and lists depend on (except route progress). */
function mapKey(state: GameState, query?: GalaxyQuery): string {
  const civ = playerOf(state);
  const reach = observationReach(state);
  let k = `${query?.radiusLy ?? ''}|${query?.minKnowledge ?? ''}|${driveTierOf(civ).id}|${reach.detectLy},${reach.surveyLy},${reach.exploreLy}|${knowledgeRevision(state)}`;
  k += `|${state.life.discoveries.length}|${Object.keys(state.space.contacted).length}|${Object.keys(state.galaxy.systems).length}`;
  for (const id in state.galaxy.systems) { const r = state.galaxy.systems[id]; k += r.knowledge + r.visits * 4 + (r.accessibleAge === null ? 0 : 2); }
  for (const s of state.space.settlements) k += `|s${s.id}${s.status[0]}${s.kind[0]}`;
  for (const m of state.space.missions) if (m.status !== 'completed' && m.status !== 'failed') k += `|m${m.id}${m.status[0]}`;
  for (const id in state.galaxy.territories) { const t = state.galaxy.territories[id]; k += `|t${t.systems.length},${t.radiusLy.toFixed(2)}`; }
  for (const id in state.galaxy.relations) { const r = state.galaxy.relations[id]; k += `|r${id}${r.tension.toFixed(2)}${r.closedAge === null ? 'o' : 'c'}`; }
  for (const e of state.galaxy.events) k += `|e${e.id}${e.applied ? 1 : 0}${e.effectUntil !== null && state.age >= e.effectUntil ? 1 : 0}${state.age - e.observedAge < 1000 ? 1 : 0}`;
  for (const id in state.life.civs) { const c = state.life.civs[id]; k += isAlive(c) ? 'a' : 'd'; }
  return k;
}
const MAP_CACHE = new WeakMap<GameState, { key: string; map: GalaxyMapView }>();

/**
 * The galaxy map. The typed arrays are rebuilt only when something they show changed (a cheap key over the inputs);
 * otherwise the same arrays come back (never mutated after being returned) with fresh route progress and the same revision.
 */
export function galaxyMap(state: GameState, query?: GalaxyQuery): GalaxyMapView {
  const key = mapKey(state, query);
  const hit = MAP_CACHE.get(state);
  if (hit && hit.key === key) return { ...hit.map, routes: routes(state) };
  const map = buildMap(state, query);
  MAP_CACHE.set(state, { key, map });
  return map;
}

function buildMap(state: GameState, query?: GalaxyQuery): GalaxyMapView {
  const radius = query?.radiusLy ?? Infinity;
  const minK = query?.minKnowledge ?? 0;
  const stored = storedBySystem(state);
  const reach = observationReach(state);
  const all = galaxySystems(state.seed);
  const list: typeof all[number][] = [];
  const know: number[] = [];
  for (const d of all) {
    if (d.distanceLy > radius) continue;
    const k = systemKnowledge(state, d.id, d.distanceLy, stored, reach);
    if (k < minK) continue;
    list.push(d);
    know.push(k);
  }
  const n = list.length;
  const positions = new Float32Array(n * 3), colors = new Float32Array(n * 3), absMag = new Float32Array(n);
  const knowledge = new Uint8Array(n), flags = new Uint16Array(n);
  // Per-system facts.
  const life = new Set<SystemId>(), civs = new Set<SystemId>(), ruins = new Set<SystemId>(), colonies = new Set<SystemId>(), terr = new Set<SystemId>();
  for (const d of state.life.discoveries) {
    if (d.kind === 'ruins') ruins.add(d.systemId); else life.add(d.systemId);
  }
  for (const c of knownCivs(state)) {
    if (isAlive(c)) civs.add(c.systemId); else ruins.add(c.systemId);
    const t = state.galaxy.territories[c.id];
    if (t && isAlive(c) && wellKnown(state, c)) for (const s of t.systems) terr.add(s);
  }
  for (const s of state.space.settlements) if (s.status === 'active' && s.civId === state.player.civId) colonies.add(s.bodyId.split(':')[0]);
  const events = heardOf(state);
  const eventSys = new Set(events.map((e) => e.systemId).filter((x): x is string => !!x));
  const targets = new Set(state.space.missions.filter((m) => m.status !== 'completed' && m.status !== 'failed').map((m) => m.target.systemId));
  list.forEach((d, i) => {
    positions[3 * i] = d.offsetLy[0]; positions[3 * i + 1] = d.offsetLy[1]; positions[3 * i + 2] = d.offsetLy[2];
    colors[3 * i] = d.color[0]; colors[3 * i + 1] = d.color[1]; colors[3 * i + 2] = d.color[2];
    absMag[i] = d.absMag;
    knowledge[i] = know[i];
    const r = state.galaxy.systems[d.id];
    flags[i] = (d.origin === 'home' ? GALAXY_FLAG_HOME : 0) | (d.origin === 'catalog' ? GALAXY_FLAG_CATALOG : 0)
      | (know[i] >= 1 ? GALAXY_FLAG_PLANETS_KNOWN : 0) | (life.has(d.id) ? GALAXY_FLAG_LIFE : 0) | (civs.has(d.id) ? GALAXY_FLAG_CIV : 0)
      | (ruins.has(d.id) ? GALAXY_FLAG_RUINS : 0) | (colonies.has(d.id) ? GALAXY_FLAG_PLAYER_COLONY : 0) | (r && r.visits > 0 ? GALAXY_FLAG_VISITED : 0)
      | (r && r.accessibleAge !== null ? GALAXY_FLAG_ACCESSIBLE : 0) | (terr.has(d.id) ? GALAXY_FLAG_ALIEN_TERRITORY : 0)
      | (eventSys.has(d.id) ? GALAXY_FLAG_EVENT : 0) | (targets.has(d.id) ? GALAXY_FLAG_MISSION_TARGET : 0);
  });
  const civ = playerOf(state);
  const tier = driveTierOf(civ);
  const bases = civ ? playerBases(state, civ.id) : [state.player.homeSystemId];
  let accessibleCount = 0;
  for (const id in state.galaxy.systems) if (state.galaxy.systems[id].accessibleAge !== null) accessibleCount++;
  const terrs = territories(state);
  const rts = routes(state);
  const evs = events.filter((e) => e.kind !== 'interstellar-object' && state.age - e.observedAge < 1000).map((e) => ({
    eventId: e.id, kind: e.kind, centerLy: e.centerLy, radiusLy: e.kind === 'supernova' ? 50 : e.kind === 'gamma-ray-burst' ? 300 : 1, status: eventStatus(state, e),
  }));
  // Revision: a hash of everything the arrays and lists hold except continuous route progress.
  let sig = `${n}|${tier.id}|${bases.join(',')}|${accessibleCount}`;
  for (let i = 0; i < n; i++) sig += `${knowledge[i]}${flags[i].toString(36)},`;
  for (const t of terrs) sig += `|${t.alienCivId}:${t.systemIds.length}:${t.radiusLy.toFixed(2)}:${t.tension.toFixed(2)}:${t.estimated}`;
  for (const r of rts) sig += `|r${r.missionId}`;
  for (const e of evs) sig += `|e${e.eventId}${e.status}`;
  return {
    info: galaxyInfo(state.seed), revision: hashString(sig), count: n, ids: list.map((d) => d.id), names: list.map((d) => d.name),
    positions, colors, absMag, knowledge, flags, territories: terrs,
    playerRange: {
      tierId: tier.id, speedC: tier.speedC, rangeLy: tier.rangeLy,
      bases: bases.map((b) => ({ systemId: b, centerLy: [...(galaxyDescriptor(state.seed, b)?.offsetLy ?? [0, 0, 0])] as [number, number, number] })), accessibleCount,
    },
    routes: rts, events: evs,
  };
}

/* ------------------------------------------------------------------ one system */

const INTERSTELLAR_TYPES = MISSION_TYPES.filter((t) => 'interstellar' in t.requiresByRange).map((t) => t.id);

/** A mission target in a system for a type: the whole system, or its first known solid world. */
function targetFor(state: GameState, id: SystemId, type: MissionTypeId): MissionTarget | null {
  const def = findMissionType(type)!;
  if (def.systemTarget) return { systemId: id, bodyId: null };
  const civ = playerOf(state);
  if (!civ) return null;
  const sys = getSystem(state.seed, id);
  const stored = state.bodies;
  const body = sys.bodies.find((b) => !isGiant(b) && (stored[b.id]?.knowledge ?? 0) >= 2) ?? sys.bodies.find((b) => !isGiant(b));
  return body ? { systemId: id, bodyId: body.id } : null;
}

export function galaxySystem(state: GameState, id: SystemId): GalaxySystemView | null {
  const d = galaxyDescriptor(state.seed, id);
  if (!d) return null;
  const knowledge = systemKnowledge(state, id, d.distanceLy);
  const record = state.galaxy.systems[id] ?? null;
  const civ = playerOf(state);
  const home = id === state.player.homeSystemId;
  const leg = civ && !home ? shipLeg(state, civ, id) : null;
  const accessible = home || (record?.accessibleAge ?? null) !== null;
  const alienCivIds = knownCivs(state).filter((c) => c.systemId === id).map((c) => c.id);
  let territoryOf: AlienCivId | null = null;
  for (const c of knownCivs(state)) if (wellKnown(state, c) && state.galaxy.territories[c.id]?.systems.includes(id)) territoryOf = c.id;
  const missionTypes: MissionTypeId[] = [];
  if (civ && !home) {
    const opts: { type: MissionTypeId; ok: boolean }[] = [];
    for (const type of INTERSTELLAR_TYPES) {
      const t = targetFor(state, id, type);
      if (!t) continue;
      const p = plan(state, civ.id, type, t);
      if (p.range === 'interstellar') opts.push({ type, ok: p.feasible });
    }
    opts.sort((a, b) => Number(b.ok) - Number(a.ok));
    missionTypes.push(...opts.map((o) => o.type));
  }
  return {
    descriptor: d, knowledge, record, system: knowledge >= 1 ? systemView(state, id) : null,
    accessible, travel: leg && leg.tier.speedC > 0 ? { fromSystemId: leg.fromSystemId, distanceLy: leg.distanceLy, years: leg.years } : null,
    accessReason: accessible ? null : leg?.reason ?? 'No interstellar drive.', lightDelayYears: d.distanceLy,
    alienCivIds, territoryOf,
    settlementIds: state.space.settlements.filter((s) => s.bodyId.split(':')[0] === id).map((s) => s.id),
    galacticEventIds: heardOf(state).filter((e) => e.systemId === id).map((e) => e.id), missionTypes,
  };
}

/* ------------------------------------------------------------------ worlds */

export function worldsView(state: GameState, civId: CivId): WorldsView {
  const civ = state.civs[civId];
  const worlds: WorldEntryView[] = [];
  if (!civ) return { worlds, totals: { worlds: 0, systems: 0, population: 0, offWorld: 0, research: 0, treasury: 0, upkeep: 0 } };
  const homeSys = civ.homeBodyId.split(':')[0];
  const homeBody = getSystem(state.seed, homeSys).bodies.find((b) => b.id === civ.homeBodyId);
  worlds.push({
    settlementId: null, bodyId: civ.homeBodyId, bodyName: homeBody?.name ?? civ.homeBodyId, systemId: homeSys, systemName: getSystem(state.seed, homeSys).name,
    kind: 'home', status: 'home', population: civ.population, capacity: civ.derived.carryingCapacity, growthRate: civ.derived.growthRate, selfSufficiency: 1,
    yields: { research: civ.derived.researchRate, treasury: civ.derived.income }, upkeep: 0, risk: { incidentChancePerYear: 0, lossChancePerYear: 0, top: null },
    distanceLy: 0, commsDelayYears: 0, reportAge: state.age, charter: 'directed', loyalty: null, independence: null, pendingOrders: [],
  });
  const active: WorldEntryView[] = [], rest: WorldEntryView[] = [];
  for (const s of state.space.settlements) {
    if (s.civId !== civId) continue;
    const sys = s.bodyId.split(':')[0];
    const delay = commsDelay(state, s);
    const body = getSystem(state.seed, sys).bodies.find((b) => b.id === s.bodyId);
    const base = {
      settlementId: s.id, bodyId: s.bodyId, bodyName: body?.name ?? s.bodyId, systemId: sys, systemName: getSystem(state.seed, sys).name,
      kind: s.kind, status: s.status, distanceLy: delay, commsDelayYears: delay, charter: charterOf(s), pendingOrders: s.pendingOrders ?? [],
    } as const;
    if (s.status !== 'active') {
      rest.push({ ...base, population: s.status === 'independent' ? s.population : 0, capacity: null, growthRate: 0, selfSufficiency: s.selfSufficiency,
        yields: { research: 0, treasury: 0 }, upkeep: 0, risk: { incidentChancePerYear: 0, lossChancePerYear: 0, top: null }, reportAge: s.endAge ?? state.age,
        loyalty: s.loyalty ?? null, independence: null, pendingOrders: [] });
      continue;
    }
    const m = settlementModel(state, civ, s);
    const ind = independenceOf(state, s);
    const rep = delay > 0 ? reportAt(state, s) ?? (s.reports?.[0] ?? null) : null;
    const top = ind && ind.chancePerYear > 0 ? 'Declaration of independence' : m.lossChancePerYear > 0.002 ? 'Loss of the settlement' : m.unpaid ? 'Supplies unpaid' : m.incidentChancePerYear > 0.05 ? 'Incidents' : null;
    active.push({
      ...base,
      population: rep ? rep.population : s.population, capacity: rep ? rep.capacity : m.capacity, growthRate: rep ? rep.growthRate : growthRateOf(m, s),
      selfSufficiency: rep ? rep.selfSufficiency : s.selfSufficiency,
      yields: { research: rep ? rep.research : researchYield(civ, m), treasury: rep ? rep.treasury : m.income }, upkeep: rep ? rep.upkeep : m.upkeep,
      risk: { incidentChancePerYear: rep ? rep.incidentChancePerYear : m.incidentChancePerYear, lossChancePerYear: rep ? rep.lossChancePerYear : m.lossChancePerYear, top },
      reportAge: rep ? rep.age : state.age, loyalty: rep ? rep.loyalty : (s.loyalty ?? 1), independence: ind,
    });
  }
  active.sort((a, b) => b.population - a.population);
  worlds.push(...active, ...rest);
  const systems = new Set(worlds.filter((w) => w.status === 'home' || w.status === 'active').map((w) => w.systemId));
  const live = worlds.filter((w) => w.status === 'active');
  const offWorld = live.reduce((x, w) => x + w.population, 0);
  return {
    worlds,
    totals: {
      worlds: 1 + live.length, systems: systems.size, population: civ.population + offWorld, offWorld,
      research: live.reduce((x, w) => x + w.yields.research, 0), treasury: live.reduce((x, w) => x + w.yields.treasury, 0), upkeep: live.reduce((x, w) => x + w.upkeep, 0),
    },
  };
}

/** Loyalty drivers of a remote colony (for the UI's explanation; the same model the step uses). */
export function colonyLoyaltyDrivers(state: GameState, settlementId: number): DriverView[] {
  const s = state.space.settlements.find((x) => x.id === settlementId);
  const civ = playerOf(state);
  if (!s || !civ || s.charter === undefined) return [];
  return loyaltyModel(state, s, settlementModel(state, civ, s)).drivers;
}

/* ------------------------------------------------------------------ alien diplomacy */

export function alienDiplomacyViews(state: GameState): AlienDiplomacyView[] {
  return knownCivs(state).map((c) => alienDiplomacyView(state, c.id)).filter((v): v is AlienDiplomacyView => v !== null).sort((a, b) => a.distanceLy - b.distanceLy);
}

export function alienDiplomacyView(state: GameState, id: AlienCivId): AlienDiplomacyView | null {
  const c = state.life.civs[id];
  if (!c || !knownToPlayer(state, c)) return null;
  const civ = playerOf(state);
  const rel = state.galaxy.relations[id] ?? null;
  const d = alienDistance(state, c);
  const t = temperamentOf(state, c);
  const lead = techLeadOf(state, c);
  const known = wellKnown(state, c);
  const alive = isAlive(c);
  const standing: AlienDiplomacyView['standing'] = !alive ? 'gone' : rel ? (rel.closedAge !== null ? 'closed' : 'open') : 'none';
  const attitude = rel?.attitude ?? baselineAttitude(t, lead);
  const drivers: DriverView[] = [];
  if (known) {
    for (const p of attitudeParts(t, lead)) drivers.push({ ...p, good: p.value >= 0 });
    if (rel) {
      if (rel.treaties.length) drivers.push({ id: 'treaties', label: `${rel.treaties.length} treat${rel.treaties.length === 1 ? 'y' : 'ies'} in force`, value: 0.12 * rel.treaties.length, good: true });
      drivers.push({ id: 'trust', label: `Trust ${Math.round(rel.trust * 100)} %`, value: 0.3 * (rel.trust - 0.3), good: rel.trust >= 0.3 });
      if (rel.tension > 0.01) drivers.push({ id: 'tension', label: `Border tension ${Math.round(rel.tension * 100)} %`, value: -0.4 * rel.tension, good: false });
      drivers.push({ id: 'target', label: 'Where their attitude is heading', value: attitudeTarget(state, c, rel), good: attitudeTarget(state, c, rel) >= 0 });
    }
  }
  const messages: DiplomaticMessageView[] = (rel?.messages ?? []).slice().reverse().map((m) => ({
    ...m, etaYears: Math.max(0, m.arriveAge - state.age),
    replyEtaAge: m.from === 'player' && (m.status === 'in-transit' || m.status === 'delivered') && m.kind !== 'close' && m.kind !== 'revoke' ? replyEta(state, c, m) : null,
  }));
  const terr = state.galaxy.territories[id];
  const inc = incidentRate(state, c);
  const conflictDrivers: DriverView[] = [];
  if (inc.rate > 0) {
    conflictDrivers.push({ id: 'pressure', label: `Their frontier presses on our colonies (${Math.round(inc.pressure * 100)} %)`, value: inc.pressure, good: false });
    conflictDrivers.push({ id: 'tension', label: `Tension ${Math.round((rel?.tension ?? 0) * 100)} %`, value: rel?.tension ?? 0, good: false });
    conflictDrivers.push({ id: 'aggression', label: 'Their aggression', value: inc.aggression, good: false });
    if (inc.factor < 1) conflictDrivers.push({ id: 'treaties', label: 'Treaties in force', value: inc.factor - 1, good: true });
    conflictDrivers.push({ id: 'lead', label: inc.lead > 0 ? `They are ${inc.lead.toFixed(1)} stages ahead` : 'We are ahead of them', value: inc.lead, good: inc.lead <= 0 });
  }
  return {
    civId: id, designation: designation(state, c), name: alienCivView(state, id)?.name ?? null, systemId: c.systemId, distanceLy: d, lightDelayYears: d,
    roundTripYears: 2 * d + deliberationYears(t),
    standing, contactRequirement: standing === 'none' ? contactRequirement(state, c) : null, relation: rel,
    disposition: known ? dispositionOf(attitude, t, lead) : null, attitudeDrivers: drivers, techLead: known ? Math.round(lead * 10) / 10 : null,
    treaties: (rel?.treaties ?? []).map((x) => ({ def: findTreaty(x.id)!, signedAge: x.signedAge, effects: effectViews(findTreaty(x.id)!.effects) })),
    messages, actions: civ && alive ? actionsOf(state, civ, c) : [],
    territory: terr && known ? { systems: terr.systems.length, radiusLy: terr.radiusLy, expanding: expanding(c) && planRemaining(state, c, terr) } : null,
    conflict: inc.rate > 0 ? { incidentChancePerYear: inc.rate, drivers: conflictDrivers } : null,
  };
}

/** Whether systems remain within the civilization's reach that it has not settled. */
function planRemaining(state: GameState, c: AlienCivState, t: { systems: SystemId[]; lost: SystemId[] }): boolean {
  return planOf(state, c).cands.some((x) => !t.systems.includes(x.id) && !t.lost.includes(x.id));
}

function contactRequirement(state: GameState, c: AlienCivState): string {
  if (state.life.decoded[c.id] !== undefined) return 'Their signals are decoded: a greeting opens contact.';
  return 'Decode their signals (targeted listening with SETI) or reach them with a probe; a greeting then opens contact.';
}

function actionsOf(state: GameState, civ: CivState, c: AlienCivState): AlienActionView[] {
  const base = { civId: civ.id, alienCivId: c.id };
  const rel = state.galaxy.relations[c.id] ?? null;
  const cmds: { kind: AlienActionView['kind']; label: string; cmd: GalaxyCommand }[] = [
    { kind: 'message', label: rel?.closedAge !== null && rel ? 'Reopen contact with a greeting' : 'Send a greeting', cmd: { type: 'alien.message', ...base } },
  ];
  if (rel) {
    for (const def of TREATY_DEFS) {
      if (rel.treaties.some((x) => x.id === def.id)) cmds.push({ kind: 'revoke', label: `Withdraw from the ${def.name.toLowerCase()}`, cmd: { type: 'alien.revoke', ...base, treaty: def.id } });
      else cmds.push({ kind: 'propose', label: `Propose ${/^[aeiou]/i.test(def.name) ? 'an' : 'a'} ${def.name.toLowerCase()}`, cmd: { type: 'alien.propose', ...base, treaty: def.id } });
    }
    cmds.push(
      { kind: 'exchange', label: 'Exchange scientific knowledge', cmd: { type: 'alien.exchange', ...base, kind: 'science' } },
      { kind: 'exchange', label: 'Share our culture', cmd: { type: 'alien.exchange', ...base, kind: 'culture' } },
      { kind: 'exchange', label: 'Exchange star maps', cmd: { type: 'alien.exchange', ...base, kind: 'star-maps' } },
    );
    const amount = Math.max(0, Math.round(0.01 * civ.derived.gdp));
    const science = Math.max(0, Math.round(0.03 * civ.derived.gdp));
    cmds.push(
      { kind: 'trade', label: `Offer goods worth ${formatMoney(amount)} for their science`, cmd: { type: 'alien.trade', ...base, give: 'treasury', get: 'research', amount } },
      { kind: 'trade', label: `Offer our science (worth ${formatMoney(science)}) for their materials`, cmd: { type: 'alien.trade', ...base, give: 'research', get: 'materials', amount: science } },
      { kind: 'demand', label: 'Demand tribute', cmd: { type: 'alien.demand', ...base, demand: 'tribute', threaten: false } },
      { kind: 'demand', label: 'Demand that they withdraw from systems near ours — or face the consequences (threat)', cmd: { type: 'alien.demand', ...base, demand: 'withdraw', threaten: true } },
      { kind: 'demand', label: 'Demand their science', cmd: { type: 'alien.demand', ...base, demand: 'knowledge', threaten: false } },
      { kind: 'close', label: 'Close contact', cmd: { type: 'alien.close', ...base } },
    );
  }
  return cmds.map(({ kind, label, cmd }) => actionView(state, civ, c, kind, label, cmd));
}

function actionView(state: GameState, civ: CivState, c: AlienCivState, kind: AlienActionView['kind'], label: string, cmd: GalaxyCommand): AlienActionView {
  const reasons = actionBlocks(state, civ, c, cmd);
  const d = alienDistance(state, c);
  const t = temperamentOf(state, c);
  const lead = techLeadOf(state, c);
  const rel = state.galaxy.relations[c.id] ?? null;
  const noAnswer = cmd.type === 'alien.close' || cmd.type === 'alien.revoke';
  const p = noAnswer ? null : acceptChance(state, c, rel, cmd);
  const expected: string[] = [], risks: string[] = [];
  const arrive = `arrives in ${fmtYears(d)}`;
  switch (cmd.type) {
    case 'alien.message':
      expected.push(`The greeting ${arrive}; their attitude warms a little`, rel ? 'Reopens contact if it was closed' : 'Opens diplomatic contact');
      break;
    case 'alien.propose': {
      const def = findTreaty(cmd.treaty)!;
      expected.push(`On acceptance: ${def.name} in force when their answer arrives`, ...effectTexts(def.effects), `Border tension × ${def.tensionFactor}`);
      risks.push('A refusal costs a little goodwill');
      break;
    }
    case 'alien.revoke': {
      const def = findTreaty(cmd.treaty)!;
      expected.push(`${def.name} ends now: ${effectTexts(def.effects).join(', ')} lost`);
      risks.push(`When the news ${arrive}: trust −30 points, attitude −0.15`);
      break;
    }
    case 'alien.exchange': {
      const n = rel?.exchanges[cmd.kind] ?? 0;
      if (cmd.kind === 'science') {
        expected.push(`Research worth ${fmtYears(scienceYears(lead, n))} of our output (less with every exchange)`);
        if (lead < 0) risks.push('We are ahead: they gain more than we do');
      } else if (cmd.kind === 'culture') {
        const shock = findCondition('cultural-shock')!, ex = findCondition('cultural-exchange')!;
        expected.push(`${ex.name}: ${effectTexts(ex.effects).join(', ')}`);
        risks.push(`${Math.round(shockChance(state, c) * 100)} % chance of ${shock.name.toLowerCase()} instead: ${effectTexts(shock.effects).join(', ')}`);
      } else expected.push('Up to 12 star systems around theirs become surveyed');
      break;
    }
    case 'alien.trade': {
      const r = tradeReturn(civ, { lead }, cmd.get, cmd.amount);
      const mat = findCondition('alien-materials')!;
      expected.push(r.research > 0 ? `${formatNumber(r.research, 'long')} research points` : r.paces > 0 ? `${mat.name} for ${fmtYears(conditionYears(civ, mat, r.paces))}: ${effectTexts(mat.effects).join(', ')}` : 'Nothing they can deliver');
      if (cmd.give !== 'research') expected.push(`Pays ${formatMoney(cmd.amount)} now (${GOODS[cmd.give]}); refunded if they refuse`);
      else {
        const pts = sendingResearch(civ, cmd);
        expected.push(`Costs ${formatNumber(Math.round(pts), 'long')} research points from the current project now; returned if they refuse`);
        if (lead < 0) risks.push('We are ahead: their technology advances with what we send');
      }
      risks.push('Trades build trust only up to 50 %');
      break;
    }
    case 'alien.demand': {
      const r = demandReturn(state, civ, c, cmd.demand, cmd.threaten);
      expected.push(`If they give in: ${cmd.demand === 'withdraw' ? 'their frontier pulls back 15 ly from our systems' : r.research > 0 ? `${formatNumber(r.research, 'long')} research points` : `${formatMoney(r.treasury)} tribute (from their economy)`}`);
      risks.push(`If they refuse: tension +${cmd.threaten ? 35 : 15} points, trust −${cmd.threaten ? 20 : 10} points`, `Either way they resent it: resentment +${cmd.threaten ? 40 : 25} points makes every later demand less likely to succeed`);
      if ((rel?.resentment ?? 0) > 0.05) risks.push(`Resentment now ${Math.round((rel?.resentment ?? 0) * 100)} %: a resentful civilization sends warnings (stability falls)`);
      if (cmd.threaten && lead > 0.5 && t.aggression > 0.5) risks.push('They are stronger and aggressive: a refused threat brings maximum tension and border incidents');
      break;
    }
    case 'alien.close':
      expected.push('No messages either way until we send a greeting; their attitude stays as it is', 'Tension relaxes more slowly');
      break;
    default: break;
  }
  const ign = ignoreChance(rel, cmd.type);
  if (ign > 0) risks.push(`They are hostile: ${Math.round(ign * 100)} % chance they ignore it (included in the acceptance chance)`);
  const delib = deliberationYears(t);
  return {
    kind, label, command: cmd, feasible: reasons.length === 0, reasons, cost: sendingCost(cmd),
    replyEtaAge: state.age + 2 * d + delib, acceptChance: p, expected, risks,
  };
}

/* ------------------------------------------------------------------ large-scale events */

function eventView(state: GameState, ev: GalacticEventState): GalacticEventView {
  const def = findGalacticEvent(ev.kind)!;
  const v = titleOf(state, ev);
  const c = ev.civIds[0] ? state.life.civs[ev.civIds[0]] : undefined;
  return {
    id: ev.id, kind: ev.kind, name: def.name, icon: def.icon, title: v.title, explanation: v.explanation, status: eventStatus(state, ev),
    age: ev.age, observedAge: ev.observedAge, distanceLy: ev.distanceLy, effects: effectViews(scaledEffects(ev) as never), effectUntil: ev.effectUntil,
    consequences: consequencesOf(state, ev),
    link: { ...(ev.systemId ? { systemId: ev.systemId } : {}), ...(ev.civIds[0] ? { alienCivId: ev.civIds[0] } : {}), ...(c && ev.kind === 'new-intelligence' ? { bodyId: c.homeBodyId } : {}) },
  };
}

export function galacticEventViews(state: GameState): GalacticEventView[] {
  return heardOf(state).slice().reverse().map((e) => eventView(state, e));
}

export function galacticEventView(state: GameState, id: number): GalacticEventView | null {
  const ev = heardOf(state).find((e) => e.id === id);
  return ev ? eventView(state, ev) : null;
}

