/**
 * Empire mode rules: creation, the daily step, player actions and the views the UI shows.
 * Pure and deterministic (randomness only through `state.rng`), stepped one whole day at a time so the
 * result does not depend on the frame rate.
 */
import { hashString, nextFloat, nextRange } from '../../core/rng';
import { KM_PER_AU } from '../../core/orbits';
import { formatUsdBillions } from '../../core/format';
import { emit, boundLog, type EventInit } from '../systems/events';
import type { BodyDescriptor, BodyId, ClockView, GameEvent, GameState, SpeedLevel } from '../types';
import { CE_EPOCH_AGE } from '../types';
import { getSystem, HOME_SYSTEM_ID } from '../universe';
import { NEARBY_STARS } from '../universe/stars';
import { PLANET_CLASSES } from '../planetary/catalogs';
import { TERRITORY_ROWS } from '../data/nations';
import {
  ALIEN_FACTION_NAMES, BUILDING_IDS, CARGO_PER_TRIP, DAYS_PER_YEAR, buildingResources, miningCost, surveyCost, ECON, EMPIRE_DAYS_PER_SECOND, EMP_BUILDINGS, EMP_RESEARCH, EMP_ROCKETS,
  EMP_STAR_LIMIT_LY, EMP_SUITS, EMP_TELESCOPES, ENV, RESOURCE_IDS, SOL_FACTIONS, SOL_SPECS, START, emptyResources, findResearch,
  researchForRocket, researchForSuits, researchForTelescope, resourceName, starTier,
} from './data';
import type {
  EmpBuildingId, EmpBuildingView, EmpCommandResult, EmpPeopleView, EmpWorldPeople, EmpEconomyView, EmpEnvironment, EmpGoal, EmpHazard, EmpMining, EmpMiningView, EmpMission, EmpPlanetInfo, EmpPlanetState,
  EmpPlanetView, EmpResearchView, EmpResourceId, EmpResources, EmpStat, EmpireState,
} from './types';
import {
  EMP_SITE_BUILDINGS, bodyUse, bodyUseNote, hasResources, siteDef, siteDefense, siteHousing, siteIncome, siteLevel, siteMineMult, siteMoneyCost,
  siteResourceCost, siteXp, SITE, validateSites, type EmpSiteBuildingId,
} from './sites';
import type { EmpSiteView } from './types';

export const EARTH: BodyId = 'sol:earth';

/* ================================================================== static planet catalogue */

interface Catalogue {
  list: EmpPlanetInfo[];
  byId: Map<BodyId, EmpPlanetInfo>;
  factions: { id: string; name: string; systemId: string; raidShare: number }[];
}

const CATALOGUES = new Map<string, Catalogue>();

function h01(text: string): number {
  return hashString(text) / 4294967296;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function className(cls: string): { name: string; description: string } {
  const c = PLANET_CLASSES.find((p) => p.id === cls);
  return c ? { name: c.name, description: c.description } : { name: 'World', description: '' };
}

const GAS_NAMES: Record<string, string> = {
  N2: 'nitrogen', O2: 'oxygen', CO2: 'carbon dioxide', H2: 'hydrogen', He: 'helium', CH4: 'methane', Ar: 'argon',
  SO2: 'sulfur dioxide', H2S: 'hydrogen sulfide', NH3: 'ammonia', H2O: 'water vapour', CO: 'carbon monoxide',
};

/**
 * What a world is like for people: temperature, air, gravity, radiation, a 0–100 habitability score and the
 * survival gear (EMP_SUITS level) colonists and soldiers need there. Giants are settled as orbital stations,
 * so only their radiation counts (and a station always needs at least level 2).
 */
export function planetEnvironment(b: BodyDescriptor): EmpEnvironment {
  const giant = b.class === 'gasGiant' || b.class === 'iceGiant';
  const t = b.surface.meanTempC;
  const g = b.gravityG;
  const air = b.atmosphere;
  const p = air?.pressureBar ?? 0;
  const comp = air?.composition ?? {};
  const rad = b.surface.radiationMSvYr;
  const o2 = comp.O2 ?? 0;
  const toxic = (comp.SO2 ?? 0) + (comp.H2S ?? 0) + (comp.NH3 ?? 0) + (comp.CO ?? 0) > 1e-5 || (comp.CO2 ?? 0) > 0.05;
  const gases = Object.entries(comp).filter(([, v]) => (v ?? 0) >= 0.01).sort((a, c) => (c[1] ?? 0) - (a[1] ?? 0)).slice(0, 3).map(([k]) => GAS_NAMES[k] ?? k);
  const atmosphere = p < 0.001 || !gases.length ? 'None' : `${p < ENV.thinAirBar ? 'Thin ' : ''}${gases.join(', ')}`.replace(/^./, (c) => c.toUpperCase());

  const hz: EmpHazard[] = [];
  const add = (id: EmpHazard['id'], text: string, level: number): void => { hz.push({ id, text, level }); };
  if (giant) {
    add('noSurface', 'No solid ground: only an orbital station', 2);
  } else {
    if (p < ENV.thinAirBar) add('noAir', p < 0.001 ? 'No air to breathe' : 'Air far too thin to breathe', 1);
    else if (o2 < 0.15 || toxic) add('toxicAir', 'Air you cannot breathe', 1);
    if (p > ENV.crushBar) add('pressure', `Crushing air pressure (${Math.round(p)}× Earth)`, 4);
    if (t > ENV.extremeHotC) add('lava', `Molten surface (${Math.round(t)} °C)`, 5);
    else if (t > ENV.veryHotC) add('greatHeat', `Scorching heat (${Math.round(t)} °C)`, 4);
    else if (t > ENV.hotC) add('heat', `Very hot (${Math.round(t)} °C)`, 3);
    if (t < ENV.deepColdC) add('deepCold', `Deep cold (${Math.round(t)} °C)`, 4);
    else if (t < ENV.coldC) add('cold', `Freezing cold (${Math.round(t)} °C)`, 2);
    if (g > ENV.heavyG) add('heavyGravity', `Heavy gravity (${g.toFixed(1)} g)`, 5);
  }
  if (rad > ENV.radDeadly) add('deadlyRadiation', 'Deadly radiation', 4);
  else if (rad > ENV.radStrong) add('radiation', 'Strong radiation', 3);

  let score = 100;
  score -= Math.min(60, Math.abs(t - 15) * 0.35);
  if (giant) score -= 50;
  else {
    if (p < ENV.thinAirBar) score -= 30;
    else if (o2 < 0.15 || toxic) score -= 15;
    if (p > ENV.crushBar) score -= 30;
    score -= Math.min(30, Math.abs(g - 1) * 20);
  }
  if (rad > ENV.radDeadly) score -= 40;
  else if (rad > ENV.radStrong) score -= 20;
  else if (rad > 50) score -= 5;
  const habitability = Math.max(0, Math.min(100, Math.round(score)));
  return {
    tempC: Math.round(t), gravityG: Math.round(g * 100) / 100, pressureBar: Math.round(p * 1000) / 1000, atmosphere,
    radiationMSvYr: Math.round(rad),
    radiationText: rad > ENV.radDeadly ? 'Deadly' : rad > ENV.radStrong ? 'Strong' : rad > 50 ? 'Moderate' : 'Low',
    habitability,
    habitabilityText: habitability >= 85 ? 'Like Earth' : habitability >= 60 ? 'Livable with help' : habitability >= 25 ? 'Hostile' : 'Deadly',
    hazards: hz,
    suitLevel: hz.reduce((m, h) => Math.max(m, h.level), 0),
  };
}

/** Every planet Empire mode knows about (discovered or not) for a seed. Cached. */
export function catalogue(seed: string): Catalogue {
  const hit = CATALOGUES.get(seed);
  if (hit) return hit;
  const list: EmpPlanetInfo[] = [];
  const factions: Catalogue['factions'] = SOL_FACTIONS.map((f) => ({ ...f }));

  // Sol: authored.
  const sol = getSystem(seed, HOME_SYSTEM_ID);
  const aOf = (id: BodyId): number => {
    const b = sol.bodies.find((x) => x.id === id);
    if (!b) return 1;
    if (b.kind === 'moon' && b.parentId) return aOf(b.parentId);
    return b.orbit.semiMajorAxisKm / KM_PER_AU;
  };
  for (const b of sol.bodies) {
    const spec = SOL_SPECS[b.id];
    if (!spec) continue;
    const cls = className(b.class);
    const au = Math.abs(aOf(b.id) - 1);
    list.push({
      id: b.id, name: b.name, systemId: sol.id, systemName: 'Solar system', kind: b.kind, className: cls.name,
      description: spec.note, scanTier: spec.scan, rocketTier: spec.rocket,
      distanceText: b.id === EARTH ? 'Home' : b.kind === 'moon' && b.parentId === EARTH ? '384,400 km' : `${au < 1 ? au.toFixed(2) : au.toFixed(1)} AU`,
      baseTravelDays: spec.days, yields: Object.fromEntries(Object.entries(spec.yields).map(([k, v]) => [k, round1((v as number) * 0.5)])), faction: spec.faction ?? null, startDefense: spec.defense ?? 0,
      giant: b.class === 'gasGiant' || b.class === 'iceGiant', habitable: b.id === EARTH,
      env: b.id === EARTH ? { ...planetEnvironment(b), hazards: [], suitLevel: 0 } : planetEnvironment(b),
    });
  }

  // Nearby stars: procedural planets.
  const stars = NEARBY_STARS.filter((s) => s.distanceLy <= EMP_STAR_LIMIT_LY);
  // Alien names: a seed-shuffled list, each used once (a star suffix only if the list ever runs out).
  const names = [...ALIEN_FACTION_NAMES].sort((a, b) => hashString(`${seed}|n|${a}`) - hashString(`${seed}|n|${b}`));
  let named = 0;
  stars.forEach((star) => {
    let sys;
    try { sys = getSystem(seed, star.id); } catch { return; }
    // At most three worlds per star (solid ones first) keep the list readable.
    const all = sys.bodies.filter((b) => b.kind === 'planet');
    const isGiant = (c: string): boolean => c === 'gasGiant' || c === 'iceGiant';
    const keep = new Set([...all.filter((b) => !isGiant(b.class)), ...all.filter((b) => isGiant(b.class))].slice(0, 3).map((b) => b.id));
    const planets = all.filter((b) => keep.has(b.id));
    if (!planets.length) return;
    const tier = starTier(star.distanceLy);
    // About two systems in three hold an alien faction.
    const hasFaction = h01(`${seed}|fac|${star.id}`) < 0.66;
    const factionId = `alien:${star.id}`;
    if (hasFaction) {
      const name = named < names.length ? names[named] : `${names[named % names.length]} of ${star.name}`;
      named++;
      factions.push({ id: factionId, name, systemId: sys.id, raidShare: 0.35 });
    }
    let held = 0;
    planets.forEach((b, k) => {
      const giant = b.class === 'gasGiant' || b.class === 'iceGiant';
      const r = b.resources ?? {};
      const yields: Partial<EmpResources> = {};
      const put = (id: EmpResourceId, v: number | undefined, scale = 2): void => {
        if (v !== undefined && v >= 0.3) yields[id] = round1(v * scale);
      };
      put('metals', r.metals);
      put('rare', r.rareElements, 1.5);
      put('water', r.water);
      put('helium3', r.helium3);
      put('fuel', r.hydrocarbons);
      // Exotic matter is what makes other stars worth the trip: every solid world there has some.
      if (!giant) yields.exotics = round1((tier.rocket === 5 ? 0.3 : 0.5) + h01(`${seed}|exo|${b.id}`) * 0.6);
      const ownedByFaction = hasFaction && !giant && (held === 0 || h01(`${seed}|own|${b.id}`) < 0.5);
      if (ownedByFaction) held++;
      const base = tier.rocket === 5 ? 350 : 1100;
      const cls = className(b.class);
      list.push({
        id: b.id, name: b.name, systemId: sys.id, systemName: star.name, kind: b.kind, className: cls.name,
        description: cls.description, scanTier: tier.scan, rocketTier: tier.rocket,
        distanceText: `${star.distanceLy.toFixed(1)} light years`,
        // Antimatter (Mk V) flies at about a quarter of light speed; the warp ship (Mk VI) at about 5 × light speed.
        baseTravelDays: Math.round(star.distanceLy * (tier.rocket === 5 ? 1461 : 73) + k * 3), yields,
        faction: ownedByFaction ? factionId : null,
        startDefense: ownedByFaction ? Math.round(base * (1 + h01(`${seed}|def|${b.id}`) * 1.4)) : 0,
        giant, habitable: false, env: planetEnvironment(b),
      });
    });
    // A faction with no solid world to hold has nothing to defend.
    if (hasFaction && held === 0) { factions.pop(); named--; }
  });

  const cat: Catalogue = { list, byId: new Map(list.map((p) => [p.id, p])), factions };
  if (CATALOGUES.size > 4) CATALOGUES.delete(CATALOGUES.keys().next().value as string);
  CATALOGUES.set(seed, cat);
  return cat;
}

export function planetInfo(seed: string, id: BodyId): EmpPlanetInfo | undefined {
  return catalogue(seed).byId.get(id);
}

/* ================================================================== creation */

export function createEmpire(state: GameState): EmpireState {
  const cat = catalogue(state.seed);
  const emp: EmpireState = {
    version: 1,
    startAge: state.age,
    day: 0,
    elapsedDays: 0,
    money: START.money,
    xp: START.xp,
    population: START.population,
    resources: { ...START.resources },
    buildings: Object.fromEntries(BUILDING_IDS.map((id) => [id, 0])) as Record<EmpBuildingId, number>,
    research: { done: [], active: null },
    soldiers: START.soldiers,
    warships: 0,
    carry: { soldiers: 0, warships: 0 },
    planets: {},
    sites: {},
    colonists: {},
    scan: 0,
    factions: {},
    missions: [],
    nextMissionId: 1,
    stats: { conquered: 0, colonized: 0, raidsRepelled: 0, raidsLost: 0, battlesLost: 0 },
  };
  emp.factions = createFactions(state.seed);
  for (const p of cat.list) {
    if (p.scanTier > 0) continue;
    emp.planets[p.id] = newPlanetState(p, 0);
  }
  emp.planets[EARTH].owner = 'player';
  emp.planets[EARTH].ownedDay = 0;
  emp.planets[EARTH].surveyed = true;
  return emp;
}

function createFactions(seed: string): EmpireState['factions'] {
  const cat = catalogue(seed);
  const out: EmpireState['factions'] = {};
  for (const f of cat.factions) {
    const power = Math.max(0, ...cat.list.filter((p) => p.faction === f.id).map((p) => p.startDefense));
    out[f.id] = { id: f.id, name: f.name, systemId: f.systemId, raidPower: Math.max(5, power * f.raidShare), nextRaidDay: -1, alive: true };
  }
  return out;
}

function newPlanetState(p: EmpPlanetInfo, day: number): EmpPlanetState {
  return { discoveredDay: day, owner: p.faction ?? 'none', defense: p.startDefense };
}

/* ================================================================== stats */

export function stat(emp: EmpireState, id: EmpStat): number {
  let v = 0;
  for (const rid of emp.research.done) {
    const e = findResearch(rid)?.effects[id];
    if (e === undefined) continue;
    v = id === 'telescope' || id === 'rocket' || id === 'shipyard' || id === 'suits' ? Math.max(v, e) : v + e;
  }
  // Chemical rockets and simple space suits are known from the start.
  if (id === 'rocket' || id === 'suits') return Math.max(1, v);
  return v;
}

function ownedIds(emp: EmpireState): BodyId[] {
  return Object.keys(emp.planets).filter((id) => emp.planets[id].owner === 'player');
}

function colonyCount(emp: EmpireState): number {
  return ownedIds(emp).filter((id) => id !== EARTH).length;
}

function totalSoldiers(emp: EmpireState): number {
  return emp.soldiers + emp.missions.reduce((s, m) => s + m.soldiers, 0);
}
function totalWarships(emp: EmpireState): number {
  return emp.warships + emp.missions.reduce((s, m) => s + m.warships, 0);
}
export function soldierCap(emp: EmpireState): number {
  return emp.buildings.barracks * ECON.soldierCapPerBarracks;
}
export function warshipCap(emp: EmpireState): number {
  return emp.buildings.shipyard * ECON.warshipCapPerShipyard;
}

function soldierPower(emp: EmpireState): number {
  return ECON.soldierPower * (1 + stat(emp, 'soldierMult'));
}
function warshipPower(emp: EmpireState): number {
  return ECON.warshipPower * (1 + stat(emp, 'shipMult'));
}

/** Fighting strength of a force (attacks get the attack bonus). */
export function forcePower(emp: EmpireState, soldiers: number, warships: number, attack = false): number {
  const base = (soldiers / 1000) * soldierPower(emp) + warships * warshipPower(emp);
  return base * (attack ? 1 + stat(emp, 'attackMult') : 1);
}

function defensePower(emp: EmpireState): number {
  return emp.buildings.defense * ECON.defensePerLevel * (1 + stat(emp, 'defenseMult')) + forcePower(emp, emp.soldiers, emp.warships);
}

function populationCap(emp: EmpireState): number {
  return ECON.baseCapacity + emp.buildings.houses * ECON.houseCapacity * (1 + stat(emp, 'housingMult'));
}

function income(emp: EmpireState): { taxes: number; factories: number; colonies: number; upkeep: number; total: number } {
  const mult = 1 + stat(emp, 'incomeMult');
  const taxes = (emp.population + colonistTotal(emp)) * ECON.taxPerMillion * mult;
  const factories = emp.buildings.factory * ECON.factoryIncome * (1 + stat(emp, 'factoryMult')) * mult;
  const colonies = (colonyCount(emp) * ECON.colonyIncome * (1 + stat(emp, 'colonyIncomeMult')) + siteIncome(emp)) * mult;
  const upkeep = (emp.soldiers / 1000) * ECON.soldierUpkeepPer1000 + emp.warships * ECON.warshipUpkeep
    + emp.missions.reduce((s, m) => s + (m.soldiers / 1000) * ECON.soldierUpkeepPer1000 + m.warships * ECON.warshipUpkeep, 0);
  return { taxes, factories, colonies, upkeep, total: taxes + factories + colonies - upkeep };
}

function xpPerDay(emp: EmpireState): number {
  return (ECON.baseXp + emp.buildings.lab * ECON.labXp + siteXp(emp)) * (1 + stat(emp, 'xpMult'));
}

/** Mines (upgrade) and Deep mining (research) multiply what every colony and mining outpost digs up. */
function mineMult(emp: EmpireState): number {
  return (1 + emp.buildings.mine * ECON.mineBonus) * (1 + stat(emp, 'mineMult'));
}

function resourcesPerDay(seed: string, emp: EmpireState): EmpResources {
  const out = emptyResources();
  const mult = mineMult(emp);
  for (const id of ownedIds(emp)) {
    const info = planetInfo(seed, id);
    if (!info) continue;
    const local = siteMineMult(emp, id);
    for (const r of RESOURCE_IDS) out[r] += (info.yields[r] ?? 0) * mult * local;
  }
  return out;
}

function travelDays(emp: EmpireState, info: EmpPlanetInfo): number {
  const need = EMP_ROCKETS.find((r) => r.tier === info.rocketTier) ?? EMP_ROCKETS[0];
  const have = EMP_ROCKETS.find((r) => r.tier === stat(emp, 'rocket')) ?? EMP_ROCKETS[0];
  return Math.max(1, Math.round(info.baseTravelDays * (need.speed / Math.max(need.speed, have.speed))));
}

/* ================================================================== mining outposts */

/** Units one cargo ship carries per trip with our best rocket. */
export function cargoCapacity(emp: EmpireState): number {
  return CARGO_PER_TRIP[Math.min(stat(emp, 'rocket'), CARGO_PER_TRIP.length - 1)] ?? CARGO_PER_TRIP[1];
}

function sumRes(r: Partial<EmpResources>): number {
  return RESOURCE_IDS.reduce((n, id) => n + (r[id] ?? 0), 0);
}

/** Mined per day at an outpost. */
function outpostPerDay(emp: EmpireState, info: EmpPlanetInfo): Partial<EmpResources> {
  const mult = mineMult(emp) * ECON.outpostYield;
  const out: Partial<EmpResources> = {};
  for (const r of RESOURCE_IDS) if ((info.yields[r] ?? 0) > 0) out[r] = (info.yields[r] ?? 0) * mult;
  return out;
}

/** Average share of an outpost's output the cargo ship can bring home (0..1). */
function shipShare(emp: EmpireState, info: EmpPlanetInfo): { share: number; roundTrip: number; perDay: number } {
  const perDay = sumRes(outpostPerDay(emp, info));
  const roundTrip = 2 * travelDays(emp, info);
  const canCarry = cargoCapacity(emp) / Math.max(1, roundTrip);
  return { share: perDay > 0 ? Math.min(1, canCarry / perDay) : 0, roundTrip, perDay };
}

function miningPerDay(seed: string, emp: EmpireState): EmpResources {
  const out = emptyResources();
  for (const [id, p] of Object.entries(emp.planets)) {
    if (!p.mining) continue;
    const info = planetInfo(seed, id);
    if (!info) continue;
    const { share } = shipShare(emp, info);
    const y = outpostPerDay(emp, info);
    for (const r of RESOURCE_IDS) out[r] += (y[r] ?? 0) * share;
  }
  return out;
}

/** One day of every mining outpost: dig, and move the cargo ship along. */
function stepMining(state: GameState, emp: EmpireState, out: GameEvent[]): void {
  const cap = cargoCapacity(emp);
  for (const [id, p] of Object.entries(emp.planets)) {
    const m = p.mining;
    if (!m) continue;
    const info = planetInfo(state.seed, id);
    if (!info) { delete p.mining; continue; }
    if (p.owner !== 'none') {
      // It became a colony (which mines by itself) or was taken: bring home what is left.
      for (const r of RESOURCE_IDS) emp.resources[r] += m.stock[r] + m.cargo[r];
      delete p.mining;
      continue;
    }
    const y = outpostPerDay(emp, info);
    for (const r of RESOURCE_IDS) m.stock[r] += y[r] ?? 0;
    if (emp.day < m.legEnd) continue;
    if (m.leg === 'out') {
      // Arrived at the outpost: load as much as fits, every resource in proportion.
      const total = sumRes(m.stock);
      const k = total <= cap ? 1 : cap / total;
      for (const r of RESOURCE_IDS) {
        const take = m.stock[r] * k;
        m.cargo[r] += take;
        m.stock[r] -= take;
      }
      m.leg = 'back';
    } else {
      // Home: unload.
      const brought = { ...m.cargo };
      for (const r of RESOURCE_IDS) emp.resources[r] += m.cargo[r];
      m.cargo = emptyResources();
      m.trips++;
      m.leg = 'out';
      if (m.trips === 1) {
        ev(state, out, {
          kind: 'economy', severity: 'notable', icon: 'mining', title: `First cargo from ${info.name}`,
          text: `The cargo ship brought home ${yieldTotal(brought) || 'nothing yet'}.`,
          consequences: [`It carries at most ${Math.round(cap)} units per trip. Better rockets carry more and fly faster.`], ref: { bodyId: id },
        });
      }
    }
    m.legStart = emp.day;
    m.legEnd = emp.day + travelDays(emp, info);
  }
}

function yieldTotal(r: Partial<EmpResources>): string {
  return RESOURCE_IDS.filter((id) => (r[id] ?? 0) >= 0.5).map((id) => `${Math.round(r[id] ?? 0)} ${resourceName(id)}`).join(', ');
}

/** A trip length in words: "3 days", "7 months", "2.5 years". */
export function formatTravel(days: number): string {
  const d = Math.max(0, Math.round(days));
  if (d < 60) return `${d} day${d === 1 ? '' : 's'}`;
  if (d < 730) return `${Math.round(d / 30.44)} months`;
  const y = d / DAYS_PER_YEAR;
  return `${y < 10 ? (Math.round(y * 10) / 10).toString() : Math.round(y).toString()} years`;
}

/* ================================================================== time */

export function empireTimeRate(speed: SpeedLevel): number {
  return (EMPIRE_DAYS_PER_SECOND[speed] ?? 0) / DAYS_PER_YEAR;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** "14 Mar 2027" for a universe age (the year starts at its integer part). */
export function formatEmpireDate(age: number): string {
  const yearFloat = age - CE_EPOCH_AGE;
  const year = Math.floor(yearFloat);
  let d = Math.floor((yearFloat - year) * 365);
  let m = 0;
  while (m < 11 && d >= MONTH_DAYS[m]) { d -= MONTH_DAYS[m]; m++; }
  return `${d + 1} ${MONTHS[m]} ${year}`;
}

export function empireClock(state: GameState, speed: SpeedLevel): ClockView {
  const days = EMPIRE_DAYS_PER_SECOND[speed] ?? 0;
  const emp = state.empire;
  return {
    primary: formatEmpireDate(state.age),
    secondary: emp ? `Day ${emp.day.toLocaleString('en-US')}` : '',
    eraName: 'Empire',
    rateText: days <= 0 ? 'Paused' : days < 1 ? `1 s = ${Math.round(days * 24)} hours` : `1 s = ${days} day${days === 1 ? '' : 's'}`,
  };
}

/** Advance an Empire-mode game by dtYears: the clock moves, the empire steps whole days. */
export function advanceEmpire(state: GameState, dtYears: number): GameEvent[] {
  const out: GameEvent[] = [];
  const emp = state.empire;
  if (!emp || !(dtYears > 0) || !Number.isFinite(dtYears)) return out;
  state.age += dtYears;
  emp.elapsedDays += dtYears * DAYS_PER_YEAR;
  const target = Math.floor(emp.elapsedDays + 1e-7);
  let guard = 0;
  while (emp.day < target && guard++ < 5000) stepDay(state, emp, out);
  if (out.length) boundLog(state);
  return out;
}

function ev(state: GameState, out: GameEvent[], init: EventInit): void {
  emit(state, out, init);
}

/** One game day. */
export function stepDay(state: GameState, emp: EmpireState, out: GameEvent[]): void {
  emp.day++;
  const seed = state.seed;

  // Money.
  const inc = income(emp);
  emp.money += inc.total;
  if (emp.money < 0) {
    // Unpaid soldiers leave.
    emp.money = 0;
    emp.soldiers = Math.floor(emp.soldiers * 0.98);
    if (emp.day % 30 === 0) ev(state, out, { kind: 'economy', severity: 'notable', icon: 'trade', title: 'Out of money', text: 'The army costs more than you earn. Unpaid soldiers are leaving: build factories or houses.' });
  }

  // People.
  const cap = populationCap(emp);
  emp.population += (cap - emp.population) * ECON.growthPerDay;

  // Colonies grow slowly by themselves; a lost colony loses its people.
  for (const [id, n] of Object.entries(emp.colonists)) {
    const info = planetInfo(seed, id);
    if (!info || emp.planets[id]?.owner !== 'player') { delete emp.colonists[id]; continue; }
    const cap = colonyRoom(emp, info);
    emp.colonists[id] = Math.min(cap, n + n * ECON.colonyGrowth * Math.max(0, 1 - n / cap));
  }

  // XP and resources.
  emp.xp += xpPerDay(emp);
  const res = resourcesPerDay(seed, emp);
  for (const r of RESOURCE_IDS) emp.resources[r] += res[r];

  // Military production (only while there is money to pay for it).
  if (emp.money > 0) {
    const room = soldierCap(emp) - totalSoldiers(emp);
    if (room > 0) emp.soldiers += Math.min(room, emp.buildings.barracks * ECON.soldiersPerBarracks);
    if (stat(emp, 'shipyard') > 0 && emp.buildings.shipyard > 0) {
      emp.carry.warships += emp.buildings.shipyard * ECON.warshipsPerShipyard;
      while (emp.carry.warships >= 1 && emp.resources.metals >= ECON.warshipMetals && totalWarships(emp) < warshipCap(emp)) {
        emp.carry.warships -= 1;
        emp.resources.metals -= ECON.warshipMetals;
        emp.warships++;
      }
      emp.carry.warships = Math.min(emp.carry.warships, 1);
    }
  }

  // Research.
  const act = emp.research.active;
  if (act && emp.day >= act.doneDay) {
    emp.research.active = null;
    emp.research.done.push(act.id);
    const def = findResearch(act.id);
    if (def) {
      const big = def.effects.rocket !== undefined || def.effects.telescope !== undefined || def.effects.suits !== undefined;
      const cons: string[] = [];
      if (def.effects.rocket !== undefined) {
        const rk = EMP_ROCKETS.find((r) => r.tier === def.effects.rocket);
        cons.push(`You can now reach ${rk?.reach ?? 'further'}.`);
        const mars = planetInfo(state.seed, 'sol:mars');
        if (mars && rk && rk.tier >= mars.rocketTier) cons.push(`A trip to Mars now takes ${formatTravel(travelDays(emp, mars))}.`);
      }
      if (def.effects.telescope !== undefined) cons.push(`Your telescopes will now find ${EMP_TELESCOPES.find((t) => t.level === def.effects.telescope)?.sees ?? 'more'}.`);
      if (def.effects.suits !== undefined) cons.push(`Our people can now survive ${EMP_SUITS.find((t) => t.level === def.effects.suits)?.protects ?? 'harsher worlds'}.`);
      if (def.effects.shipyard) cons.push('The Shipyard can now be built (Upgrades → Military).');
      ev(state, out, { kind: 'tech', severity: big ? 'major' : 'notable', icon: def.icon, title: `Research complete: ${def.name}`, text: def.description, consequences: cons });
    }
  }

  // Telescopes: one new planet every few days.
  const telescope = stat(emp, 'telescope');
  const next = catalogue(seed).list.find((p) => p.scanTier <= telescope && !emp.planets[p.id]);
  if (next) {
    emp.scan++;
    if (emp.scan >= ECON.scanDays) {
      emp.scan = 0;
      discover(state, emp, next, out);
    }
  } else emp.scan = 0;

  // Missions arrive.
  for (const m of [...emp.missions]) {
    if (emp.day < m.arriveDay) continue;
    emp.missions = emp.missions.filter((x) => x.id !== m.id);
    if (m.kind === 'colonize') arriveColony(state, emp, m, out);
    else if (m.kind === 'survey') arriveSurvey(state, emp, m, out);
    else if (m.kind === 'emigrate') arriveEmigrants(state, emp, m, out);
    else battle(state, emp, m, out);
  }

  // Mining outposts and their cargo ships.
  stepMining(state, emp, out);

  // Enemies grow and raid.
  for (const p of Object.values(emp.planets)) if (p.owner !== 'player' && p.owner !== 'none') p.defense *= 1 + ECON.enemyGrowth;
  for (const f of Object.values(emp.factions)) {
    if (!f.alive) continue;
    f.raidPower *= 1 + ECON.enemyGrowth;
    if (f.nextRaidDay < 0) {
      if (inContact(state, emp, f.id)) {
        f.nextRaidDay = emp.day + ECON.firstRaidMin + Math.round(nextRange(state.rng, 0, 60));
        ev(state, out, { kind: 'disaster', severity: 'major', icon: 'military', title: `The ${f.name} have noticed us`, text: `Now that our rockets can reach them, they can reach us too. Expect raids on Earth and your colonies (strength about ${Math.round(f.raidPower)}).`, consequences: ['Build Planetary defence or keep an army at home.', `Our defence now: ${Math.round(defensePower(emp))}.`] });
      }
    } else if (emp.day >= f.nextRaidDay) raid(state, emp, f.id, out);
  }
}

/** A faction is in contact once one of its discovered planets is within reach of our rockets. */
function inContact(state: GameState, emp: EmpireState, factionId: string): boolean {
  const rocket = stat(emp, 'rocket');
  for (const [id, p] of Object.entries(emp.planets)) {
    if (p.owner !== factionId) continue;
    const info = planetInfo(state.seed, id);
    if (info && info.rocketTier <= rocket) return true;
  }
  return false;
}

function discover(state: GameState, emp: EmpireState, p: EmpPlanetInfo, out: GameEvent[]): void {
  emp.planets[p.id] = newPlanetState(p, emp.day);
  emp.xp += ECON.discoveryXp;
  const f = p.faction ? emp.factions[p.faction] : undefined;
  const firstOfSystem = !Object.keys(emp.planets).some((id) => id !== p.id && planetInfo(state.seed, id)?.systemId === p.systemId);
  const cons = ['Resources: unknown. Send a survey ship to find out what can be mined there.'];
  const rocket = stat(emp, 'rocket');
  cons.unshift(`${p.env.tempC} °C · ${p.env.gravityG} g · air: ${p.env.atmosphere.toLowerCase()} · habitability ${p.env.habitability}/100 (${p.env.habitabilityText.toLowerCase()}).`);
  if (p.rocketTier > rocket) cons.push(`Too far for our rockets: needs the ${EMP_ROCKETS.find((r) => r.tier === p.rocketTier)?.name}.`);
  if (p.env.suitLevel > stat(emp, 'suits')) cons.push(`Too dangerous for our people: needs ${EMP_SUITS.find((x) => x.level === p.env.suitLevel)?.name}.`);
  if (f) cons.push(`Held by the ${f.name} (strength ${Math.round(p.startDefense)}).`);
  ev(state, out, {
    kind: 'discovery', severity: f && !Object.keys(emp.planets).some((id) => id !== p.id && planetInfo(state.seed, id)?.faction === f.id) ? 'major' : firstOfSystem && p.systemId !== HOME_SYSTEM_ID ? 'major' : 'notable', icon: 'planet',
    title: `Discovered: ${p.name}`,
    text: `${p.className}, ${p.distanceText}${p.systemId === HOME_SYSTEM_ID ? '' : ` (${p.systemName})`}. ${p.description}`,
    consequences: cons, ref: { bodyId: p.id },
  });
}

export function yieldText(y: Partial<EmpResources>): string {
  return RESOURCE_IDS.filter((r) => (y[r] ?? 0) > 0).map((r) => `${resourceName(r)} ${round1(y[r] ?? 0)}/day`).join(', ');
}

function arriveColony(state: GameState, emp: EmpireState, m: EmpMission, out: GameEvent[]): void {
  const p = emp.planets[m.target];
  const info = planetInfo(state.seed, m.target);
  if (!p || !info) return;
  if (p.owner !== 'none') {
    ev(state, out, { kind: 'space', severity: 'notable', icon: 'rocket', title: `Colony ship turned back from ${info.name}`, text: 'Someone else holds the planet now.', ref: { bodyId: m.target } });
    return;
  }
  p.owner = 'player';
  p.ownedDay = emp.day;
  p.surveyed = true;
  emp.stats.colonized++;
  emp.xp += ECON.colonyXp;
  ev(state, out, {
    kind: 'milestone', severity: emp.stats.colonized === 1 ? 'major' : 'notable', icon: 'home', title: `New ${info.giant ? 'station' : 'colony'}: ${info.name}`,
    text: `${info.giant ? 'An orbital station' : 'A colony'} on ${info.name} is up and running.`,
    consequences: [`+${formatUsdBillions(ECON.colonyIncome)}/day income.`, `Mines: ${yieldText(info.yields) || 'nothing'}.`, `+${ECON.colonyXp} XP.`],
    ref: { bodyId: m.target },
  });
}

function arriveSurvey(state: GameState, emp: EmpireState, m: EmpMission, out: GameEvent[]): void {
  const p = emp.planets[m.target];
  const info = planetInfo(state.seed, m.target);
  if (!p || !info) return;
  p.surveyed = true;
  emp.xp += ECON.discoveryXp;
  const has = Object.values(info.yields).some((n) => (n ?? 0) > 0);
  const cons = [`Resources: ${yieldText(info.yields) || 'none worth mining'}.`];
  if (has && p.owner === 'none') cons.push(`Start a mining outpost there: Planets → ${info.name} → Start mining.`);
  ev(state, out, {
    kind: 'discovery', severity: 'notable', icon: 'mining', title: `Survey of ${info.name} complete`,
    text: has ? `Our survey ship mapped what ${info.name} holds.` : `${info.name} holds nothing worth mining.`,
    consequences: cons, ref: { bodyId: m.target },
  });
}

/** Chance that `ours` beats `theirs`. */
export function winChance(ours: number, theirs: number): number {
  if (theirs <= 0) return 1;
  if (ours <= 0) return 0;
  const r = Math.pow(ours / theirs, 3);
  return r / (1 + r);
}

function battle(state: GameState, emp: EmpireState, m: EmpMission, out: GameEvent[]): void {
  const p = emp.planets[m.target];
  const info = planetInfo(state.seed, m.target);
  if (!p || !info) { emp.soldiers += m.soldiers; emp.warships += m.warships; return; }
  if (p.owner === 'player' || p.owner === 'none') {
    // Nobody to fight: the force comes home.
    emp.soldiers += m.soldiers; emp.warships += m.warships;
    return;
  }
  const ours = forcePower(emp, m.soldiers, m.warships, true);
  const theirs = p.defense;
  const chance = winChance(ours, theirs);
  const won = nextFloat(state.rng) < chance;
  const faction = emp.factions[p.owner];
  const fname = faction?.name ?? 'the enemy';
  if (won) {
    const lossShare = Math.min(0.6, 0.35 * (theirs / Math.max(ours, 1e-9)));
    const soldiers = Math.round(m.soldiers * (1 - lossShare));
    const warships = Math.round(m.warships * (1 - lossShare));
    emp.soldiers += soldiers; emp.warships += warships;
    p.owner = 'player'; p.ownedDay = emp.day; p.defense = 0; p.surveyed = true;
    emp.stats.conquered++;
    const loot = Math.round(theirs * 0.4);
    const xp = Math.round(20 + theirs / 4);
    emp.money += loot; emp.xp += xp;
    const cons = [`Lost ${Math.round(lossShare * 100)} % of the force.`, `Loot: ${formatUsdBillions(loot)} and ${xp} XP.`, `Mines: ${yieldText(info.yields) || 'nothing'}.`];
    if (faction && !Object.values(emp.planets).some((x) => x.owner === faction.id)) {
      faction.alive = false;
      cons.push(`The ${faction.name} are defeated for good.`);
    }
    ev(state, out, { kind: 'milestone', severity: 'major', icon: 'military', title: `Victory at ${info.name}!`, text: `Our forces defeated the ${fname} and took ${info.name}.`, consequences: cons, ref: { bodyId: m.target } });
  } else {
    const soldiers = Math.round(m.soldiers * 0.3);
    const warships = Math.round(m.warships * 0.3);
    emp.soldiers += soldiers; emp.warships += warships;
    p.defense = Math.max(theirs * 0.5, theirs - ours * 0.4);
    emp.stats.battlesLost++;
    ev(state, out, {
      kind: 'disaster', severity: 'major', icon: 'military', title: `Defeat at ${info.name}`,
      text: `The ${fname} beat back our attack. 70 % of the force was lost, but the enemy is weakened.`,
      consequences: [`Their strength is now ${Math.round(p.defense)}.`, 'Train more soldiers or build warships, then try again.'],
      ref: { bodyId: m.target },
    });
  }
}

function raid(state: GameState, emp: EmpireState, factionId: string, out: GameEvent[]): void {
  const f = emp.factions[factionId];
  f.nextRaidDay = emp.day + Math.round(nextRange(state.rng, ECON.raidEveryMin, ECON.raidEveryMax));
  const targets = ownedIds(emp);
  const colonies = targets.filter((id) => id !== EARTH);
  // Raiders prefer colonies, and colonies in their own star system most.
  const local = colonies.filter((id) => planetInfo(state.seed, id)?.systemId === f.systemId);
  // Aliens only raid colonies in their own star system; the factions of the solar system also hit Earth.
  const pool = f.systemId !== HOME_SYSTEM_ID ? local : local.length && nextFloat(state.rng) < 0.7 ? local : [EARTH];
  if (!pool.length) return;
  const target = pool[Math.floor(nextFloat(state.rng) * pool.length)] ?? EARTH;
  const info = planetInfo(state.seed, target);
  const power = f.raidPower * nextRange(state.rng, 0.75, 1.25);
  const defense = defensePower(emp) + (target === EARTH ? 0 : siteDefense(emp, target));
  const where = info?.name ?? 'Earth';
  if (defense >= power) {
    emp.stats.raidsRepelled++;
    emp.xp += ECON.raidXp;
    ev(state, out, { kind: 'milestone', severity: 'notable', icon: 'shield', title: `Raid on ${where} repelled`, text: `The ${f.name} attacked ${where} with strength ${Math.round(power)}. Our defence (${Math.round(defense)}) held.`, consequences: [`+${ECON.raidXp} XP.`], ref: { bodyId: target } });
    return;
  }
  emp.stats.raidsLost++;
  emp.soldiers = Math.round(emp.soldiers * 0.85);
  if (target === EARTH) {
    const lost = emp.money * 0.25;
    emp.money -= lost;
    ev(state, out, { kind: 'disaster', severity: 'major', icon: 'disaster', title: `${f.name} raided Earth`, text: `A raid of strength ${Math.round(power)} broke through our defence (${Math.round(defense)}).`, consequences: [`Lost ${formatUsdBillions(lost)} and 15 % of our soldiers.`, 'Build Planetary defence or keep a bigger army at home.'], ref: { bodyId: target } });
  } else {
    const p = emp.planets[target];
    if (power < defense * 1.5) {
      // Not strong enough to hold it: they plunder and leave.
      for (const r of RESOURCE_IDS) emp.resources[r] *= 0.8;
      ev(state, out, { kind: 'disaster', severity: 'notable', icon: 'disaster', title: `${f.name} plundered ${where}`, text: `A raid of strength ${Math.round(power)} broke through our defence (${Math.round(defense)}) and stole 20 % of our resources.`, consequences: ['Build Planetary defence to protect your colonies.'], ref: { bodyId: target } });
      return;
    }
    p.owner = f.id;
    p.defense = power * 0.6;
    delete p.ownedDay;
    ev(state, out, { kind: 'disaster', severity: 'major', icon: 'disaster', title: `${where} was captured`, text: `The ${f.name} took ${where} with strength ${Math.round(power)}. Our defence was only ${Math.round(defense)}.`, consequences: ['Win it back with an attack (Planets → Attack).', 'Build Planetary defence to protect your colonies.'], ref: { bodyId: target } });
  }
}

/* ================================================================== actions */

function costOf(emp: EmpireState, id: EmpBuildingId): number {
  const def = EMP_BUILDINGS.find((b) => b.id === id);
  if (!def) return Infinity;
  return Math.round(def.baseCost * Math.pow(def.costGrowth, emp.buildings[id]));
}

function buildingBlock(emp: EmpireState, id: EmpBuildingId): string | null {
  const def = EMP_BUILDINGS.find((b) => b.id === id);
  if (!def) return 'Unknown upgrade.';
  if (def.requires && !emp.research.done.includes(def.requires)) return `Research “${findResearch(def.requires)?.name}” first.`;
  if (emp.buildings[id] >= def.maxLevel) return 'Maximum level reached.';
  if (emp.money < costOf(emp, id)) return 'Not enough money.';
  const res = missingResources(emp, buildingResources(emp.buildings[id] + 1));
  if (res.length) return `Missing resources: ${res.join(', ')}.`;
  return null;
}

export function build(state: GameState, id: EmpBuildingId): EmpCommandResult {
  const emp = state.empire;
  if (!emp) return { ok: false, error: 'Not an Empire game.' };
  const block = buildingBlock(emp, id);
  if (block) return { ok: false, error: block };
  const def = EMP_BUILDINGS.find((b) => b.id === id)!;
  emp.money -= costOf(emp, id);
  const need = buildingResources(emp.buildings[id] + 1);
  for (const r of RESOURCE_IDS) emp.resources[r] -= need[r] ?? 0;
  emp.buildings[id]++;
  emit(state, [], { kind: 'upgrade', severity: 'info', icon: def.icon, title: `${def.name} → level ${emp.buildings[id]}`, text: def.effect });
  return { ok: true, message: `${def.name} upgraded to level ${emp.buildings[id]}.` };
}

/* ------------------------------------------------------------------ buildings on other worlds (see sites.ts) */

function siteBlock(state: GameState, emp: EmpireState, body: BodyId, id: EmpSiteBuildingId): string | null {
  const def = siteDef(id);
  const info = planetInfo(state.seed, body);
  if (!def || !info) return 'Unknown building.';
  const use = bodyUse(info);
  const note = bodyUseNote(use);
  if (note) return note;
  if (emp.planets[body]?.owner !== 'player') return `${info.name} is not ours yet. Colonize or conquer it first.`;
  if (def.livableOnly && use !== 'livable') return `People cannot live on ${info.name}. It is only good for resources.`;
  const lv = siteLevel(emp, body, id);
  if (lv >= def.maxLevel) return 'Maximum level reached.';
  if (emp.money < siteMoneyCost(def, lv)) return 'Not enough money.';
  const miss = missingResources(emp, siteResourceCost(def, lv));
  if (miss.length) return `Not enough resources: ${miss.join(', ')}.`;
  return null;
}

/** Build (or upgrade) a building on another world we hold. */
export function buildSite(state: GameState, body: BodyId, id: EmpSiteBuildingId): EmpCommandResult {
  const emp = state.empire;
  if (!emp) return { ok: false, error: 'Not an Empire game.' };
  const block = siteBlock(state, emp, body, id);
  if (block) return { ok: false, error: block };
  const def = siteDef(id)!;
  const info = planetInfo(state.seed, body)!;
  const lv = siteLevel(emp, body, id);
  const need = siteResourceCost(def, lv);
  if (!hasResources(emp, need)) return { ok: false, error: 'Not enough resources.' };
  emp.money -= siteMoneyCost(def, lv);
  for (const r of RESOURCE_IDS) emp.resources[r] -= need[r] ?? 0;
  if (!emp.sites) emp.sites = {};
  const site = (emp.sites[body] ??= {});
  site[id] = lv + 1;
  emit(state, [], { kind: 'upgrade', severity: 'info', icon: def.icon, title: `${def.name} on ${info.name} → level ${lv + 1}`, text: def.effect, ref: { bodyId: body } });
  return { ok: true, message: `${def.name} on ${info.name} upgraded to level ${lv + 1}.` };
}

function siteCurrent(state: GameState, emp: EmpireState, body: BodyId, id: EmpSiteBuildingId): string {
  const lv = siteLevel(emp, body, id);
  const info = planetInfo(state.seed, body);
  switch (id) {
    case 'habitat': return `Room for ${lv * SITE.habitatRoom} million people · +${formatUsdBillions(lv * SITE.habitatIncome)}/day`;
    case 'mine': return `+${Math.round(lv * SITE.mineBonus * 100)} % of ${info?.name ?? 'this world'}'s resources`;
    case 'lab': return `+${(lv * SITE.labXp).toFixed(1)} XP/day`;
    case 'defense': return `Defence +${siteDefense(emp, body)}`;
  }
  return '';
}

/** The buildings of one world, for the Planets panel. */
export function siteView(state: GameState, body: BodyId): EmpSiteView | null {
  const emp = state.empire;
  const info = planetInfo(state.seed, body);
  if (!emp || !info) return null;
  const use = bodyUse(info);
  const ours = emp.planets[body]?.owner === 'player';
  const note = bodyUseNote(use) ?? (ours ? null : 'Colonize or conquer this world to build here.');
  const defs = EMP_SITE_BUILDINGS.filter((d) => !d.livableOnly || use === 'livable');
  return {
    body, use, note,
    buildings: use === 'none' || use === 'home' ? [] : defs.map((def) => {
      const lv = siteLevel(emp, body, def.id);
      return {
        def, level: lv, money: siteMoneyCost(def, lv), resources: siteResourceCost(def, lv),
        blocked: siteBlock(state, emp, body, def.id), current: siteCurrent(state, emp, body, def.id),
      };
    }),
  };
}

function missingResources(emp: EmpireState, need: Partial<EmpResources> | undefined): string[] {
  const out: string[] = [];
  for (const r of RESOURCE_IDS) {
    const n = need?.[r] ?? 0;
    if (n > 0 && emp.resources[r] < n) out.push(`${Math.ceil(n - emp.resources[r])} ${resourceName(r)}`);
  }
  return out;
}

function researchBlock(emp: EmpireState, id: string): string | null {
  const def = findResearch(id);
  if (!def) return 'Unknown research.';
  if (emp.research.done.includes(id)) return 'Already researched.';
  if (emp.research.active) return emp.research.active.id === id ? 'Already being researched.' : 'Another research is running. Wait for it to finish.';
  const missing = def.requires.filter((r) => !emp.research.done.includes(r));
  if (missing.length) return `Research ${missing.map((r) => `“${findResearch(r)?.name}”`).join(' and ')} first.`;
  if (emp.xp < def.xp) return `Needs ${def.xp} XP (you have ${Math.floor(emp.xp)}).`;
  const res = missingResources(emp, def.resources);
  if (res.length) return `Missing resources: ${res.join(', ')}.`;
  return null;
}

export function startResearch(state: GameState, id: string): EmpCommandResult {
  const emp = state.empire;
  if (!emp) return { ok: false, error: 'Not an Empire game.' };
  const block = researchBlock(emp, id);
  if (block) return { ok: false, error: block };
  const def = findResearch(id)!;
  emp.xp -= def.xp;
  for (const r of RESOURCE_IDS) emp.resources[r] -= def.resources?.[r] ?? 0;
  emp.research.active = { id, startDay: emp.day, doneDay: emp.day + def.days };
  return { ok: true, message: `Researching ${def.name}: ready in ${def.days} days.` };
}

/**
 * Money ($ billions) for a colony ship / station by rocket tier. Real anchors: NASA's Artemis Moon programme
 * costs about $100 billion; serious Mars settlement plans run to hundreds of billions; the outer planets and
 * other stars cost more.
 */
const COLONY_COST = [100, 100, 250, 400, 600, 1500, 2500];

/** Cost of sending a colony ship / building a station. */
export function colonyCost(info: EmpPlanetInfo): { money: number; resources: Partial<EmpResources> } {
  const t = Math.max(1, info.rocketTier);
  const resources: Partial<EmpResources> = { metals: 25 * t, fuel: 15 * t };
  if (t >= 3) resources.water = 20 * (t - 2);
  return { money: COLONY_COST[Math.min(t, COLONY_COST.length - 1)], resources };
}

function reachNote(emp: EmpireState, info: EmpPlanetInfo): string | null {
  const have = stat(emp, 'rocket');
  if (info.rocketTier <= have) return null;
  const rocket = EMP_ROCKETS.find((r) => r.tier === info.rocketTier);
  const research = researchForRocket(info.rocketTier);
  return `Needs the ${rocket?.name ?? 'a better rocket'}${research ? ` (research “${research.name}”)` : ''}. We have the ${EMP_ROCKETS.find((r) => r.tier === have)?.name}.`;
}

/** Why people cannot survive on a world yet (null = our survival gear is good enough). */
function suitNote(emp: EmpireState, info: EmpPlanetInfo): string | null {
  const have = stat(emp, 'suits');
  const need = info.env.suitLevel;
  if (need <= have) return null;
  const gear = EMP_SUITS.find((x) => x.level === need);
  const research = researchForSuits(need);
  const why = info.env.hazards.filter((h) => h.level > have).map((h) => h.text.charAt(0).toLowerCase() + h.text.slice(1)).join(', ');
  return `Too dangerous: ${why}. Needs ${gear?.name ?? 'better survival gear'}${research ? ` (research “${research.name}”)` : ''}.`;
}

function colonizeBlock(emp: EmpireState, info: EmpPlanetInfo): string | null {
  const p = emp.planets[info.id];
  if (!p) return 'Not discovered yet.';
  if (p.owner === 'player') return 'Already yours.';
  if (p.owner !== 'none') return 'Held by an enemy: attack it instead.';
  if (emp.missions.some((m) => m.target === info.id && m.kind === 'colonize')) return 'A ship is already on its way.';
  const reach = reachNote(emp, info);
  if (reach) return reach;
  const suits = suitNote(emp, info);
  if (suits) return suits;
  const cost = colonyCost(info);
  if (emp.money < cost.money) return 'Not enough money.';
  const res = missingResources(emp, cost.resources);
  if (res.length) return `Missing: ${res.join(', ')}.`;
  return null;
}

export function colonize(state: GameState, id: BodyId): EmpCommandResult {
  const emp = state.empire;
  if (!emp) return { ok: false, error: 'Not an Empire game.' };
  const info = planetInfo(state.seed, id);
  if (!info) return { ok: false, error: 'Unknown planet.' };
  const block = colonizeBlock(emp, info);
  if (block) return { ok: false, error: block };
  const cost = colonyCost(info);
  emp.money -= cost.money;
  for (const r of RESOURCE_IDS) emp.resources[r] -= cost.resources[r] ?? 0;
  const days = travelDays(emp, info);
  emp.missions.push({ id: emp.nextMissionId++, kind: 'colonize', target: id, departDay: emp.day, arriveDay: emp.day + days, soldiers: 0, warships: 0 });
  emit(state, [], { kind: 'space', severity: 'info', icon: 'rocket', title: `Colony ship launched to ${info.name}`, text: `Arrives in ${formatTravel(days)}.`, ref: { bodyId: id } });
  return { ok: true, message: `Colony ship launched to ${info.name}. It arrives in ${formatTravel(days)}.` };
}

function surveyBlock(emp: EmpireState, info: EmpPlanetInfo): string | null {
  const p = emp.planets[info.id];
  if (!p) return 'Not discovered yet.';
  if (p.surveyed) return 'Already surveyed.';
  if (emp.missions.some((m) => m.target === info.id && m.kind === 'survey')) return 'A survey ship is already on its way.';
  const reach = reachNote(emp, info);
  if (reach) return reach;
  const cost = surveyCost(info.rocketTier);
  if (emp.money < cost.money) return 'Not enough money.';
  const res = missingResources(emp, cost.resources);
  if (res.length) return `Missing: ${res.join(', ')}.`;
  return null;
}

/** Send a robot survey ship: on arrival the planet's resources become known. */
export function survey(state: GameState, id: BodyId): EmpCommandResult {
  const emp = state.empire;
  if (!emp) return { ok: false, error: 'Not an Empire game.' };
  const info = planetInfo(state.seed, id);
  if (!info) return { ok: false, error: 'Unknown planet.' };
  const block = surveyBlock(emp, info);
  if (block) return { ok: false, error: block };
  const cost = surveyCost(info.rocketTier);
  emp.money -= cost.money;
  for (const r of RESOURCE_IDS) emp.resources[r] -= cost.resources[r] ?? 0;
  const days = travelDays(emp, info);
  emp.missions.push({ id: emp.nextMissionId++, kind: 'survey', target: id, departDay: emp.day, arriveDay: emp.day + days, soldiers: 0, warships: 0 });
  emit(state, [], { kind: 'space', severity: 'info', icon: 'satellite', title: `Survey ship launched to ${info.name}`, text: `Arrives in ${formatTravel(days)}.`, ref: { bodyId: id } });
  return { ok: true, message: `Survey ship launched to ${info.name}. It arrives in ${formatTravel(days)}.` };
}

function miningBlock(emp: EmpireState, info: EmpPlanetInfo): string | null {
  const p = emp.planets[info.id];
  if (!p) return 'Not discovered yet.';
  if (!p.surveyed) return 'Send a survey ship first to see what is there.';
  if (p.owner === 'player') return 'Our colony already mines it.';
  if (p.owner !== 'none') return 'Held by an enemy: attack it instead.';
  if (p.mining) return 'Already mining here.';
  if (!Object.values(info.yields).some((n) => (n ?? 0) > 0)) return 'Nothing worth mining here.';
  const reach = reachNote(emp, info);
  if (reach) return reach;
  const cost = miningCost(info.rocketTier);
  if (emp.money < cost.money) return 'Not enough money.';
  const res = missingResources(emp, cost.resources);
  if (res.length) return `Missing: ${res.join(', ')}.`;
  return null;
}

/** Build a robot mining outpost (no colonists needed) with one cargo ship that flies the resources home. */
export function startMining(state: GameState, id: BodyId): EmpCommandResult {
  const emp = state.empire;
  if (!emp) return { ok: false, error: 'Not an Empire game.' };
  const info = planetInfo(state.seed, id);
  if (!info) return { ok: false, error: 'Unknown planet.' };
  const block = miningBlock(emp, info);
  if (block) return { ok: false, error: block };
  const cost = miningCost(info.rocketTier);
  emp.money -= cost.money;
  for (const r of RESOURCE_IDS) emp.resources[r] -= cost.resources[r] ?? 0;
  const days = travelDays(emp, info);
  const m: EmpMining = { startedDay: emp.day, stock: emptyResources(), cargo: emptyResources(), leg: 'out', legStart: emp.day, legEnd: emp.day + days, trips: 0 };
  emp.planets[id].mining = m;
  emit(state, [], { kind: 'economy', severity: 'info', icon: 'mining', title: `Mining started on ${info.name}`, text: `The cargo ship flies back and forth: ${formatTravel(days)} each way, at most ${Math.round(cargoCapacity(emp))} units per trip.`, ref: { bodyId: id } });
  return { ok: true, message: `Mining started on ${info.name}. The first cargo arrives in ${formatTravel(days * 2)}.` };
}

/** Close a mining outpost (what is still there is lost). */
export function stopMining(state: GameState, id: BodyId): EmpCommandResult {
  const emp = state.empire;
  if (!emp) return { ok: false, error: 'Not an Empire game.' };
  const p = emp.planets[id];
  if (!p?.mining) return { ok: false, error: 'No mining here.' };
  delete p.mining;
  return { ok: true, message: 'Mining stopped.' };
}

function attackBlock(emp: EmpireState, info: EmpPlanetInfo): string | null {
  const p = emp.planets[info.id];
  if (!p) return 'Not discovered yet.';
  if (p.owner === 'player') return 'Already yours.';
  if (p.owner === 'none') return 'Nobody lives there: send a colony ship instead.';
  if (emp.missions.some((m) => m.target === info.id && m.kind === 'attack')) return 'An attack is already on its way.';
  const reach = reachNote(emp, info);
  if (reach) return reach;
  const suits = suitNote(emp, info);
  if (suits) return suits.replace('Too dangerous:', 'Too dangerous for our soldiers:');
  if (emp.soldiers < 1000 && emp.warships < 1) return 'No army at home: build Barracks first.';
  return null;
}

export function attack(state: GameState, id: BodyId): EmpCommandResult {
  const emp = state.empire;
  if (!emp) return { ok: false, error: 'Not an Empire game.' };
  const info = planetInfo(state.seed, id);
  if (!info) return { ok: false, error: 'Unknown planet.' };
  const block = attackBlock(emp, info);
  if (block) return { ok: false, error: block };
  const days = travelDays(emp, info);
  const m: EmpMission = { id: emp.nextMissionId++, kind: 'attack', target: id, departDay: emp.day, arriveDay: emp.day + days, soldiers: emp.soldiers, warships: emp.warships };
  emp.soldiers = 0;
  emp.warships = 0;
  emp.missions.push(m);
  emit(state, [], { kind: 'space', severity: 'info', icon: 'military', title: `Army sent to ${info.name}`, text: `The battle starts in ${formatTravel(days)}.`, ref: { bodyId: id } });
  return { ok: true, message: `The whole army is on its way to ${info.name}. Battle in ${formatTravel(days)}.` };
}

/* ================================================================== views */

export function economyView(state: GameState): EmpEconomyView | null {
  const emp = state.empire;
  if (!emp) return null;
  const inc = income(emp);
  const tel = stat(emp, 'telescope');
  const rk = stat(emp, 'rocket');
  const su = stat(emp, 'suits');
  return {
    incomePerDay: inc.total, taxes: inc.taxes, factories: inc.factories, colonies: inc.colonies, upkeep: inc.upkeep,
    xpPerDay: xpPerDay(emp), populationCap: populationCap(emp), resourcesPerDay: resourcesPerDay(state.seed, emp),
    miningPerDay: miningPerDay(state.seed, emp), mines: Object.values(emp.planets).filter((p) => p.mining).length, cargoPerTrip: cargoCapacity(emp),
    soldiersPerDay: emp.money > 0 ? Math.max(0, Math.min(emp.buildings.barracks * ECON.soldiersPerBarracks, soldierCap(emp) - totalSoldiers(emp))) : 0,
    warshipsPerDay: stat(emp, 'shipyard') > 0 && emp.money > 0 && totalWarships(emp) < warshipCap(emp) && emp.resources.metals >= ECON.warshipMetals ? emp.buildings.shipyard * ECON.warshipsPerShipyard : 0,
    soldierCap: soldierCap(emp),
    warshipCap: warshipCap(emp),
    armyPower: forcePower(emp, emp.soldiers, emp.warships, true),
    defensePower: defensePower(emp),
    soldierPower: soldierPower(emp), warshipPower: warshipPower(emp),
    telescope: EMP_TELESCOPES.find((t) => t.level === tel) ?? EMP_TELESCOPES[0],
    nextTelescope: EMP_TELESCOPES.find((t) => t.level === tel + 1) ?? null,
    rocket: EMP_ROCKETS.find((r) => r.tier === rk) ?? EMP_ROCKETS[0],
    nextRocket: EMP_ROCKETS.find((r) => r.tier === rk + 1) ?? null,
    suits: EMP_SUITS.find((x) => x.level === su) ?? EMP_SUITS[1],
    nextSuits: EMP_SUITS.find((x) => x.level === su + 1) ?? null,
    owned: ownedIds(emp).length,
    discovered: Object.keys(emp.planets).length,
  };
}

export function buildingViews(state: GameState): EmpBuildingView[] {
  const emp = state.empire;
  if (!emp) return [];
  return EMP_BUILDINGS.map((def) => {
    const level = emp.buildings[def.id];
    const cost = costOf(emp, def.id);
    const block = buildingBlock(emp, def.id);
    const resources = level < def.maxLevel ? buildingResources(level + 1) : {};
    return { def, level, cost, resources, affordable: emp.money >= cost && !missingResources(emp, resources).length, blocked: block, current: currentText(state, emp, def.id) };
  });
}

function currentText(state: GameState, emp: EmpireState, id: EmpBuildingId): string {
  const lv = emp.buildings[id];
  switch (id) {
    case 'houses': return `Room for ${(populationCap(emp) / 1000).toFixed(2)} billion people`;
    case 'factory': return `+${formatUsdBillions(income(emp).factories)}/day`;
    case 'lab': return `${xpPerDay(emp).toFixed(1)} XP/day in total`;
    case 'mine': return `+${Math.round(lv * ECON.mineBonus * 100)} % resources`;
    case 'spaceport': return `${shipSlots(emp)} passenger ships at once · ${Math.round(shipSeats(emp) * 1e6).toLocaleString('en-US')} people each`;
    case 'barracks': return `+${(lv * ECON.soldiersPerBarracks).toLocaleString('en-US')} soldiers/day · room for ${soldierCap(emp).toLocaleString('en-US')}`;
    case 'shipyard': return stat(emp, 'shipyard') > 0 ? `1 warship per ${lv ? Math.round(1 / (lv * ECON.warshipsPerShipyard)) : '—'} days · room for ${warshipCap(emp)}` : 'Needs research';
    case 'defense': return `Defence ${Math.round(lv * ECON.defensePerLevel * (1 + stat(emp, 'defenseMult')))}`;
  }
  void state;
  return '';
}

export function researchViews(state: GameState): EmpResearchView[] {
  const emp = state.empire;
  if (!emp) return [];
  return EMP_RESEARCH.map((def) => {
    const done = emp.research.done.includes(def.id);
    const active = emp.research.active?.id === def.id;
    const missing = def.requires.filter((r) => !emp.research.done.includes(r)).map((r) => findResearch(r)?.name ?? r);
    const block = researchBlock(emp, def.id);
    const act = emp.research.active;
    const progress = active && act ? Math.min(1, (emp.day - act.startDay) / Math.max(1, act.doneDay - act.startDay)) : done ? 1 : 0;
    return {
      def, state: done ? 'done' : active ? 'active' : missing.length ? 'locked' : 'available', missing,
      missingResources: missingResources(emp, def.resources), canStart: block === null, reason: block, progress,
      daysLeft: active && act ? Math.max(0, act.doneDay - emp.day) : def.days,
    };
  });
}

export function planetView(state: GameState, id: BodyId): EmpPlanetView | null {
  const emp = state.empire;
  if (!emp) return null;
  const info = planetInfo(state.seed, id);
  const p = emp.planets[id];
  if (!info || !p) return null;
  // A colony ship or army matters more than a survey probe.
  const mission = emp.missions.find((m) => m.target === id && m.kind !== 'survey' && m.kind !== 'emigrate') ?? emp.missions.find((m) => m.target === id && m.kind !== 'emigrate') ?? null;
  const status = id === EARTH ? 'home' : p.owner === 'player' ? 'owned' : p.owner !== 'none' ? 'enemy' : mission?.kind === 'colonize' ? 'enroute' : 'free';
  const faction = p.owner !== 'player' && p.owner !== 'none' ? emp.factions[p.owner] : undefined;
  const reach = reachNote(emp, info);
  let colonizeV: EmpPlanetView['colonize'] = null;
  let attackV: EmpPlanetView['attack'] = null;
  if (p.owner === 'none') {
    const cost = colonyCost(info);
    const block = colonizeBlock(emp, info);
    colonizeV = { money: cost.money, resources: cost.resources, ok: block === null, reason: block };
  } else if (faction) {
    const ours = forcePower(emp, emp.soldiers, emp.warships, true);
    const block = attackBlock(emp, info);
    attackV = { ourPower: ours, theirPower: p.defense, chance: winChance(ours, p.defense), ok: block === null, reason: block };
  }
  let surveyV: EmpPlanetView['survey'] = null;
  if (!p.surveyed) {
    const cost = surveyCost(info.rocketTier);
    const block = surveyBlock(emp, info);
    surveyV = { money: cost.money, resources: cost.resources, ok: block === null, reason: block };
  }
  let miningStart: EmpPlanetView['startMining'] = null;
  if (p.surveyed && p.owner === 'none' && !p.mining && Object.values(info.yields).some((n) => (n ?? 0) > 0)) {
    const cost = miningCost(info.rocketTier);
    const block = miningBlock(emp, info);
    miningStart = { money: cost.money, resources: cost.resources, ok: block === null, reason: block };
  }
  let miningV: EmpMiningView | null = null;
  if (p.mining) {
    const m = p.mining;
    const sh = shipShare(emp, info);
    miningV = {
      perDay: outpostPerDay(emp, info), stock: m.stock, cargo: m.cargo, capacity: cargoCapacity(emp), leg: m.leg,
      progress: Math.max(0, Math.min(1, (emp.day - m.legStart) / Math.max(1, m.legEnd - m.legStart))),
      daysLeft: Math.max(0, m.legEnd - emp.day), roundTripDays: sh.roundTrip, deliveredPerDay: sh.perDay * sh.share, trips: m.trips,
    };
  }
  return {
    info, state: p, status,
    surveyed: !!p.surveyed, survey: surveyV, startMining: miningStart, mining: miningV,
    ownerName: id === EARTH ? 'Home world' : p.owner === 'player' ? 'Yours' : faction ? faction.name : 'Nobody',
    reachable: reach === null, reachNote: reach, travelDays: travelDays(emp, info),
    survivable: suitNote(emp, info) === null, suitNote: suitNote(emp, info),
    colonize: colonizeV, attack: attackV, mission,
  };
}

/** Discovered planets: home system first, then by distance. */
export function planetViews(state: GameState): EmpPlanetView[] {
  const emp = state.empire;
  if (!emp) return [];
  return catalogue(state.seed).list.filter((p) => emp.planets[p.id]).map((p) => planetView(state, p.id)!).filter(Boolean);
}

/** Knowledge level for the renderer: undiscovered planets are not drawn. Bodies Empire mode does not track (stars) are. */
export function empireKnowledge(state: GameState, id: BodyId): 0 | 3 {
  const emp = state.empire;
  if (!emp) return 3;
  if (catalogue(state.seed).byId.has(id)) return emp.planets[id] ? 3 : 0;
  // Not tracked: stars are always drawn; a moon follows its planet; any other body stays hidden.
  let sys;
  try { sys = getSystem(state.seed, id.split(':')[0]); } catch { return 0; }
  if (sys.star.id === id) return 3;
  const body = sys.bodies.find((b) => b.id === id);
  if (body?.kind === 'moon' && body.parentId && body.parentId !== id) return empireKnowledge(state, body.parentId);
  return 0;
}

/** Star systems the player may look at in 3D: the home system and every system with a discovered planet. */
export function viewableSystems(state: GameState): string[] {
  const emp = state.empire;
  if (!emp) return [];
  const out = new Set<string>([HOME_SYSTEM_ID]);
  for (const id of Object.keys(emp.planets)) {
    const info = planetInfo(state.seed, id);
    if (info) out.add(info.systemId);
  }
  return [...out];
}

/** The one thing the player should do next. */
export function goal(state: GameState): EmpGoal | null {
  const emp = state.empire;
  if (!emp) return null;
  const done = (id: string): boolean => emp.research.done.includes(id) || emp.research.active?.id === id;
  if (emp.buildings.factory === 0) return { title: 'Build a factory', text: 'Factories earn money every day. Open Upgrades and buy one.', panel: 'upgrades' };
  if (!emp.research.done.length && !emp.research.active) return { title: 'Build a telescope', text: 'Only the Moon can be seen with the naked eye. Research the Observatory telescope to find Mars and Venus.', panel: 'research' };
  const moon = emp.planets['sol:earth:moon'];
  const moonBusy = emp.missions.some((m) => m.target === 'sol:earth:moon');
  if (moon && !moon.surveyed && !moonBusy) return { title: 'Survey the Moon', text: 'Send a survey ship to see which resources the Moon holds. Open Planets → Moon → Send survey ship.', panel: 'planets', planet: 'sol:earth:moon' };
  if (moon && moon.surveyed && moon.owner === 'none' && !moon.mining && !moonBusy) return { title: 'Mine the Moon', text: 'The Moon holds Helium-3, needed for the nuclear rocket. Open Planets → Moon → Start mining.', panel: 'planets', planet: 'sol:earth:moon' };
  if (emp.buildings.lab === 0) return { title: 'Build a research lab', text: 'Labs give more XP, so research goes faster.', panel: 'upgrades' };
  if (!done('s-tel0')) return { title: 'Build a telescope', text: 'Research the Observatory telescope to find Mars and Venus. Research → Space.', panel: 'research' };
  if (!done('s-rkt2')) return { title: 'Research the Mk II rocket', text: 'It reaches Mars and Venus. Research → Space.', panel: 'research' };
  if (emp.buildings.barracks === 0) return { title: 'Build barracks', text: 'Soldiers protect your colonies and conquer planets. Upgrades → Military.', panel: 'upgrades' };
  const mars = emp.planets['sol:mars'];
  if (mars && mars.owner === 'none' && stat(emp, 'rocket') >= 2 && stat(emp, 'suits') < 2 && !done('l-suit2')) return { title: 'Research heated suits', text: 'Mars is freezing and has almost no air. Research Heated suits and habitats first.', panel: 'research' };
  if (mars && mars.owner === 'none' && stat(emp, 'rocket') >= 2 && stat(emp, 'suits') >= 2 && !emp.missions.some((m) => m.target === 'sol:mars')) return { title: 'Colonize Mars', text: 'Mars gives metals and water.', panel: 'planets', planet: 'sol:mars' };
  if (!done('s-tel1')) return { title: 'Look further', text: 'Research Improved telescopes to find new planets.', panel: 'research' };
  if (!done('s-rkt3')) return { title: 'Build a nuclear rocket', text: 'Research the Mk III rocket (needs Helium-3 from the Moon) to reach Jupiter.', panel: 'research' };
  const blocked = planetViews(state).find((v) => (v.status === 'enemy' || v.status === 'free') && v.reachable && !v.survivable);
  const nextSuits = researchForSuits(stat(emp, 'suits') + 1);
  const enemy = planetViews(state).find((v) => v.status === 'enemy' && v.reachable && v.survivable);
  if (enemy) return { title: `Conquer ${enemy.info.name}`, text: `Held by ${enemy.ownerName} (strength ${Math.round(enemy.state.defense)}). Build up your army, then attack.`, panel: 'planets', planet: enemy.info.id };
  const free = planetViews(state).find((v) => v.status === 'free' && v.reachable && v.survivable);
  if (!enemy && !free && blocked && nextSuits && !done(nextSuits.id)) return { title: `Research ${nextSuits.name}`, text: `${blocked.info.name} is in reach, but too dangerous for our people. ${nextSuits.description}`, panel: 'research' };
  const unknown = planetViews(state).find((v) => v.survey?.ok && !v.mission);
  if (unknown) return { title: `Survey ${unknown.info.name}`, text: 'Send a survey ship to see which resources it holds. Then decide if you want to mine there.', panel: 'planets', planet: unknown.info.id };
  if (free) return { title: `Colonize ${free.info.name}`, text: 'More colonies mean more money and resources.', panel: 'planets', planet: free.info.id };
  const nextRocket = researchForRocket(stat(emp, 'rocket') + 1);
  if (nextRocket && !done(nextRocket.id)) return { title: `Research ${nextRocket.name}`, text: nextRocket.description, panel: 'research' };
  const nextTel = researchForTelescope(stat(emp, 'telescope') + 1);
  if (nextTel && !done(nextTel.id)) return { title: `Research ${nextTel.name}`, text: nextTel.description, panel: 'research' };
  return { title: 'Grow your empire', text: 'Keep upgrading, researching and conquering.', panel: 'upgrades' };
}

/* ================================================================== save validation */

export function validateEmpire(emp: unknown, seed: string): void {
  const bad = (what: string): never => { throw new Error(`Invalid save: empire ${what}.`); };
  const e = emp as EmpireState;
  if (!e || typeof e !== 'object') bad('data is not an object');
  const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  for (const k of ['day', 'money', 'xp', 'population', 'soldiers', 'warships', 'startAge'] as const) if (!fin(e[k])) bad(`field "${k}" is missing or not a number`);
  if (!fin(e.elapsedDays)) e.elapsedDays = e.day;
  if (!fin(e.scan)) e.scan = 0;
  if (!e.buildings || typeof e.buildings !== 'object') bad('upgrades are missing');
  for (const id of BUILDING_IDS) if (!fin(e.buildings[id])) e.buildings[id] = 0;
  if (!e.resources || typeof e.resources !== 'object') bad('resources are missing');
  for (const r of RESOURCE_IDS) if (!fin(e.resources[r])) e.resources[r] = 0;
  if (!e.research || !Array.isArray(e.research.done)) bad('research is missing');
  const a = e.research.active;
  if (a !== null && (typeof a !== 'object' || typeof a.id !== 'string' || !fin(a.startDay) || !fin(a.doneDay))) bad('active research is malformed');
  if (!e.planets || typeof e.planets !== 'object') bad('planets are missing');
  for (const [id, p] of Object.entries(e.planets)) {
    if (!p || typeof p.owner !== 'string' || !fin(p.defense) || !fin(p.discoveredDay)) bad(`planet "${id}" is malformed`);
  }
  if (!e.planets[EARTH]) bad('home world is missing');
  validateSites(e);
  e.planets[EARTH].surveyed = true;
  for (const p of Object.values(e.planets)) {
    // Older saves: worlds we hold were surveyed by being there.
    if (p.owner === 'player') p.surveyed = true;
    const m = p.mining;
    if (m && (typeof m !== 'object' || (m.leg !== 'out' && m.leg !== 'back') || !fin(m.legStart) || !fin(m.legEnd) || !fin(m.startedDay) || !m.stock || !m.cargo)) delete p.mining;
    else if (m) {
      for (const r of RESOURCE_IDS) { if (!fin(m.stock[r])) m.stock[r] = 0; if (!fin(m.cargo[r])) m.cargo[r] = 0; }
      if (!fin(m.trips)) m.trips = 0;
    }
  }
  if (!Array.isArray(e.missions)) bad('missions are missing');
  for (const m of e.missions) {
    if (!m || (m.kind !== 'colonize' && m.kind !== 'attack' && m.kind !== 'survey' && m.kind !== 'emigrate') || typeof m.target !== 'string' || !fin(m.arriveDay) || !fin(m.departDay) || !fin(m.soldiers) || !fin(m.warships)) bad('a mission is malformed');
  }
  if (!e.colonists || typeof e.colonists !== 'object') e.colonists = {};
  for (const [id, n] of Object.entries(e.colonists)) if (!fin(n) || n < 0) delete e.colonists[id];
  for (const m of e.missions) if (m.kind === 'emigrate' && !fin(m.passengers)) m.passengers = 0;
  if (!fin(e.nextMissionId)) e.nextMissionId = e.missions.reduce((n, m) => Math.max(n, m.id + 1), 1);
  if (!e.carry || !fin(e.carry.soldiers) || !fin(e.carry.warships)) e.carry = { soldiers: 0, warships: 0 };
  const st = e.stats && typeof e.stats === 'object' ? e.stats : ({} as EmpireState['stats']);
  e.stats = { conquered: st.conquered | 0, colonized: st.colonized | 0, raidsRepelled: st.raidsRepelled | 0, raidsLost: st.raidsLost | 0, battlesLost: st.battlesLost | 0 };
  if (!e.factions || typeof e.factions !== 'object') e.factions = {};
  // Rebuild any faction the save lacks from the catalogue (as at creation).
  const fresh = createFactions(seed);
  for (const [id, f] of Object.entries(fresh)) {
    const cur = e.factions[id];
    if (!cur || typeof cur.name !== 'string' || !fin(cur.raidPower) || !fin(cur.nextRaidDay) || typeof cur.alive !== 'boolean') e.factions[id] = f;
  }
}

/* ================================================================== people: countries, colonies, emigration */

function colonistTotal(emp: EmpireState): number {
  let n = 0;
  for (const v of Object.values(emp.colonists ?? {})) n += v;
  return n;
}

/** Can people live there? Earth, the Moon, Mars, the big ice moons (see sites.ts). Most worlds are only for mining. */
export function livable(info: EmpPlanetInfo): boolean {
  const use = bodyUse(info);
  return use === 'home' || use === 'livable';
}

/** Room for people on a colony (millions): the first base, plus every level of Living domes. */
export function colonyRoom(emp: EmpireState, info: EmpPlanetInfo): number {
  return ECON.colonyBaseRoom + siteHousing(emp, info.id);
}

export function shipSlots(emp: EmpireState): number {
  return 1 + emp.buildings.spaceport;
}

export function shipSeats(emp: EmpireState): number {
  return ECON.shipSeats + emp.buildings.spaceport * ECON.seatsPerSpaceport;
}

function emigrateTrip(emp: EmpireState, info: EmpPlanetInfo): NonNullable<EmpWorldPeople['trip']> {
  const tier = Math.max(1, info.rocketTier);
  const room = colonyRoom(emp, info) - (emp.colonists[info.id] ?? 0) - emp.missions.filter((m) => m.kind === 'emigrate' && m.target === info.id).reduce((s, m) => s + (m.passengers ?? 0), 0);
  const passengers = Math.max(0, Math.min(shipSeats(emp), room));
  const trip = {
    passengers, tickets: passengers * ECON.ticketPerMillion * tier, money: ECON.flightMoney * tier, fuel: ECON.flightFuel * tier, days: travelDays(emp, info), ok: false, reason: null as string | null,
  };
  const busy = emp.missions.filter((m) => m.kind === 'emigrate').length;
  if (emp.planets[info.id]?.owner !== 'player') trip.reason = 'Colonize it first.';
  else if (!livable(info)) trip.reason = 'Nobody can live there: only for mining.';
  else if (busy >= shipSlots(emp)) trip.reason = busy === 1 ? 'Your passenger ship is already flying. Build a Spaceport for more ships.' : 'All passenger ships are flying. Build a Spaceport for more ships.';
  else if (passengers < 0.001) trip.reason = 'The colony is full: build Living domes there for more room.';
  else if (emp.money < trip.money) trip.reason = 'Not enough money.';
  else if (emp.resources.fuel < trip.fuel) trip.reason = `Missing: ${resourceName('fuel')} ${Math.ceil(trip.fuel - emp.resources.fuel)}.`;
  else if (emp.population < passengers + 1) trip.reason = 'Not enough people on Earth.';
  trip.ok = trip.reason === null;
  return trip;
}

/** Send a passenger ship from Earth to a colony people can live on. The passengers pay for their ticket. */
export function emigrate(state: GameState, id: BodyId): EmpCommandResult {
  const emp = state.empire;
  if (!emp) return { ok: false, error: 'Not an Empire game.' };
  const info = planetInfo(state.seed, id);
  if (!info || id === EARTH) return { ok: false, error: 'Unknown planet.' };
  const trip = emigrateTrip(emp, info);
  if (!trip.ok) return { ok: false, error: trip.reason ?? 'Not possible.' };
  emp.money += trip.tickets - trip.money;
  emp.resources.fuel -= trip.fuel;
  emp.population -= trip.passengers;
  emp.missions.push({ id: emp.nextMissionId++, kind: 'emigrate', target: id, departDay: emp.day, arriveDay: emp.day + trip.days, soldiers: 0, warships: 0, passengers: trip.passengers });
  const who = Math.round(trip.passengers * 1e6).toLocaleString('en-US');
  emit(state, [], { kind: 'space', severity: 'info', icon: 'population', title: `Passenger ship launched to ${info.name}`, text: `${who} people on board. Arrives in ${formatTravel(trip.days)}.`, ref: { bodyId: id } });
  return { ok: true, message: `${who} people are flying to ${info.name}. They paid ${formatUsdBillions(trip.tickets)} for their tickets.` };
}

function arriveEmigrants(state: GameState, emp: EmpireState, m: EmpMission, out: GameEvent[]): void {
  const info = planetInfo(state.seed, m.target);
  const n = m.passengers ?? 0;
  if (!info) return;
  if (emp.planets[m.target]?.owner !== 'player') {
    emp.population += n;
    ev(state, out, { kind: 'space', severity: 'notable', icon: 'rocket', title: `Passenger ship turned back from ${info.name}`, text: 'The colony is no longer ours. The passengers flew home.', ref: { bodyId: m.target } });
    return;
  }
  emp.colonists[m.target] = (emp.colonists[m.target] ?? 0) + n;
  ev(state, out, {
    kind: 'space', severity: 'info', icon: 'population', title: `Passenger ship arrived on ${info.name}`,
    text: `${Math.round(n * 1e6).toLocaleString('en-US')} new people live there now.`, ref: { bodyId: m.target },
  });
}

const COUNTRY_SHARES: { iso3: string; name: string; share: number }[] = (() => {
  const rows = TERRITORY_ROWS.filter((r) => r[10] > 0);
  const total = rows.reduce((s, r) => s + r[10], 0);
  return rows.map((r) => ({ iso3: r[0], name: r[2], share: r[10] / total })).sort((a, b) => b.share - a.share);
})();

/** Where everyone lives. */
export function peopleView(state: GameState): EmpPeopleView | null {
  const emp = state.empire;
  if (!emp) return null;
  const earth = emp.population;
  const worlds: EmpWorldPeople[] = [];
  for (const id of Object.keys(emp.planets)) {
    if (id === EARTH) continue;
    const info = planetInfo(state.seed, id);
    if (!info || !livable(info)) continue;
    const owned = emp.planets[id].owner === 'player';
    const note = owned ? suitNote(emp, info) : 'Colonize it first.';
    worlds.push({ info, owned, people: emp.colonists[id] ?? 0, capacity: colonyRoom(emp, info), trip: owned ? emigrateTrip(emp, info) : null, note });
  }
  worlds.sort((a, b) => Number(b.owned) - Number(a.owned) || b.people - a.people || a.info.baseTravelDays - b.info.baseTravelDays);
  const flights = emp.missions.filter((m) => m.kind === 'emigrate').map((m) => {
    const len = Math.max(1, m.arriveDay - m.departDay);
    return { mission: m, name: planetInfo(state.seed, m.target)?.name ?? m.target, progress: Math.max(0, Math.min(1, (emp.day - m.departDay) / len)), daysLeft: Math.max(0, m.arriveDay - emp.day) };
  });
  const onBoard = flights.reduce((s, f) => s + (f.mission.passengers ?? 0), 0);
  return {
    total: earth + colonistTotal(emp) + onBoard,
    earth,
    countries: COUNTRY_SHARES.map((c) => ({ iso3: c.iso3, name: c.name, people: earth * c.share })),
    worlds, flights,
    shipSlots: shipSlots(emp), shipsBusy: flights.length, seats: shipSeats(emp),
  };
}
