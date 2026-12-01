/**
 * Phase 6 views (SimApi: missions, infrastructure, settlements, anomalies, progress, exploration, renderer
 * input). Pure queries; nothing undiscovered (anomalies, life) is ever revealed.
 */
import { driveView, galaxyFootprint } from '../galaxy/views';
import type {
  AnomalyId, AnomalyView, CivId, CivState, CraftVisual, DriverView, ExplorationBodyEntry, ExplorationView, GameState, InfrastructureView,
  MissionPlanOptions, MissionTypeDef, MissionPlanView, MissionState, MissionSuggestionView, MissionTarget, MissionTargetOption, MissionTypeId, MissionView,
  PopulationSplitView, SettlementState, SettlementView, SpaceProgressView, SpaceStageView, SpaceVisualState, SupplyPriority, SystemId,
} from '../types';
import { formatCalendar } from '../../core/format';
import * as spaceData from '../data/space';
import { findTech } from '../data/techs';
import { PLANET_CLASSES } from '../planetary/catalogs';
import { effectViews } from '../stats/effects';
import { civStats } from '../stats/modifiers';
import { getBody, getSystem } from '../universe';
import { systemView, systemViews } from '../planetary/views';
import { distanceBetween } from '../galaxy/drive';

/** Systems of the wider neighbourhood offered as targets (nearest first). */
const MAX_EXTRA_SYSTEMS = 40;
import { anomalyDescriptor } from './anomalies';
import { CHARTER_MIN_STAGE, COLONY_CHARTERS, GALACTIC_STAGE, TREATY_DEFS, TREATY_MIN_STAGE } from '../data/galaxy';
import { rewardTexts, stageAgesOf, stageReached } from './model';
import {
  activeMissions, activeUnits, hasTech, infrastructureBlock, launchCapacity, operationsYearsOf, plan, rangeOf, targetName, transferOf,
} from './plan';
import { RESOURCE_NAMES, SUPPLY, growthDrivers, growthRateOf, settlementModel } from './settlements';

const { ANOMALY_DEFS, ASCENT_YEARS, CANCEL_REFUND, INFRASTRUCTURE_DEFS, MISSION_TYPES, SPACE_STAGES, findInfrastructure, findMissionType } = spaceData;

const RUNNING = new Set(['planned', 'launched', 'in-transit', 'arrived']);
const isRunning = (m: MissionState): boolean => RUNNING.has(m.status);

/* ------------------------------------------------------------------ population */

export function populationSplit(state: GameState, civId: CivId): PopulationSplitView {
  const home = state.civs[civId]?.population ?? 0;
  let offWorld = 0, settlements = 0;
  for (const s of state.space.settlements) {
    if (s.civId !== civId || s.status !== 'active') continue;
    offWorld += s.population;
    settlements++;
  }
  return { home, offWorld, total: home + offWorld, settlements };
}

/* ------------------------------------------------------------------ planning */

export function missionPlan(state: GameState, civId: CivId, type: MissionTypeId, target: MissionTarget, opts?: MissionPlanOptions): MissionPlanView {
  const { transfer: _t, ...view } = plan(state, civId, type, target, opts);
  return view;
}

export function missionTargets(state: GameState, civId: CivId, type: MissionTypeId): MissionTargetOption[] {
  const def = findMissionType(type);
  const civ = state.civs[civId];
  if (!def || !civ) return [];
  const out: MissionTargetOption[] = [];
  const homeSys = civ.homeBodyId.split(':')[0];
  // Phase 7: also the systems of the wider neighbourhood the player has a record of (accessible, surveyed, visited).
  const listed = systemViews(state);
  if ('interstellar' in def.requiresByRange) {
    const extra = Object.entries(state.galaxy.systems)
      .filter(([id, r]) => id.startsWith('gx-') && (r.accessibleAge !== null || r.knowledge > 0))
      .map(([id]) => ({ id, d: distanceBetween(state.seed, homeSys, id) }))
      .sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : 1)).slice(0, MAX_EXTRA_SYSTEMS);
    for (const x of extra) listed.push(systemView(state, x.id));
  }
  for (const sv of listed) {
    const interstellar = sv.id !== homeSys;
    if (interstellar && !('interstellar' in def.requiresByRange)) continue;
    if (!interstellar && !Object.keys(def.requiresByRange).some((r) => r !== 'interstellar')) continue;
    const targets: MissionTarget[] = [];
    if (interstellar && def.systemTarget && sv.bodies.length) targets.push({ systemId: sv.id, bodyId: null });
    for (const b of sv.bodies) if (b.knowledge >= 1) targets.push({ systemId: sv.id, bodyId: b.id });
    for (const t of targets) {
      const p = plan(state, civId, type, t);
      if (!p.range || !(p.range in def.requiresByRange)) continue;
      out.push({
        target: t, name: p.targetName, range: p.range, knowledge: t.bodyId ? (sv.bodies.find((b) => b.id === t.bodyId)?.knowledge ?? 0) : sv.knowledge.level,
        feasible: p.feasible, reason: p.reasons[0] ?? null, travelYears: p.travelYears,
      });
    }
  }
  const order = { orbit: 0, moon: 1, planets: 2, interstellar: 3 } as const;
  return out.sort((a, b) => order[a.range] - order[b.range] || a.travelYears - b.travelYears);
}

/* ------------------------------------------------------------------ missions */

function statusText(m: MissionState): string {
  const y = (age: number): string => formatCalendar(age);
  switch (m.status) {
    case 'planned': return `Preparing — launch ${y(m.launchAge)}`;
    case 'launched': return 'Launching';
    case 'in-transit': return `In transit — arrives ${y(m.arriveAge)}`;
    case 'arrived': return 'At the target — operating';
    case 'completed': return `Completed ${y(m.endAge ?? m.arriveAge)}`;
    case 'failed': return `Failed (${m.failure?.phase ?? 'unknown'}): ${m.failure?.cause ?? ''}`;
  }
}

function progressOf(state: GameState, m: MissionState): number {
  const f = (a: number, b: number): number => (b > a ? Math.min(1, Math.max(0, (state.age - a) / (b - a))) : 1);
  const def = findMissionType(m.type);
  switch (m.status) {
    case 'planned': return f(m.createdAge, m.launchAge);
    case 'launched': return f(m.launchAge, Math.min(m.arriveAge, m.launchAge + ASCENT_YEARS));
    case 'in-transit': return f(m.launchAge, m.arriveAge);
    case 'arrived': return def ? f(m.arriveAge, m.arriveAge + operationsYearsOf(def, m.arriveAge - m.launchAge)) : 1;
    default: return 1;
  }
}

function missionViewOf(state: GameState, m: MissionState): MissionView {
  const def = findMissionType(m.type);
  return {
    id: m.id, type: m.type, typeName: def?.name ?? m.type, icon: def?.icon ?? 'rocket', target: m.target, targetName: targetName(state, m.target),
    status: m.status, statusText: statusText(m), createdAge: m.createdAge, launchAge: m.launchAge, arriveAge: m.arriveAge, endAge: m.endAge,
    progress: progressOf(state, m), costPaid: m.costPaid, crew: m.crew, settlers: m.payload.settlers, payload: m.payload.infrastructure,
    successChance: m.successChance, outcome: m.outcome, failure: m.failure,
    canCancel: m.status === 'planned', cancelRefund: m.status === 'planned' ? m.costPaid * CANCEL_REFUND : 0,
  };
}

const nextEventAge = (m: MissionState): number => (m.status === 'planned' ? m.launchAge : m.status === 'arrived' ? Infinity : m.arriveAge);

export function missionViews(state: GameState, civId?: CivId): MissionView[] {
  const list = state.space.missions.filter((m) => !civId || m.civId === civId);
  const running = list.filter(isRunning).sort((a, b) => nextEventAge(a) - nextEventAge(b) || a.id - b.id);
  const done = list.filter((m) => !isRunning(m)).sort((a, b) => (b.endAge ?? 0) - (a.endAge ?? 0) || b.id - a.id);
  return [...running, ...done].map((m) => missionViewOf(state, m));
}

export function missionView(state: GameState, id: number): MissionView | null {
  const m = state.space.missions.find((x) => x.id === id);
  return m ? missionViewOf(state, m) : null;
}

/* ------------------------------------------------------------------ infrastructure */

export function infrastructureViews(state: GameState, civId: CivId): InfrastructureView[] {
  const civ = state.civs[civId];
  return INFRASTRUCTURE_DEFS.map((def) => {
    const units = civ ? activeUnits(state, civId, def.id) : 0;
    let next: number | null = null;
    for (const u of state.space.infrastructure) if (u.civId === civId && u.defId === def.id && u.retiresAge !== null) next = next === null ? u.retiresAge : Math.min(next, u.retiresAge);
    let locked: string | null = civ ? infrastructureBlock(state, civ, def.id) : 'Unknown civilization.';
    if (!locked && civ) {
      const builder = findMissionType(def.builtBy)!;
      const p = plan(state, civId, builder.id, { systemId: civ.homeBodyId.split(':')[0], bodyId: civ.homeBodyId }, { payload: def.id });
      if (!p.feasible) locked = p.reasons[0] ?? null;
    }
    return {
      def, units, effects: units ? effectViews(def.effects, units) : [], perUnit: effectViews(def.effects, 1), upkeep: units * def.upkeep, nextRetireAge: next,
      canBuild: locked === null, lockedReason: locked,
    };
  });
}

/* ------------------------------------------------------------------ settlements */

function settlementViewOf(state: GameState, s: SettlementState): SettlementView {
  const civ = state.civs[s.civId];
  const body = getBody(state.seed, s.bodyId);
  const systemId = s.bodyId.split(':')[0];
  const active = s.status === 'active' && !!civ;
  const m = civ ? settlementModel(state, civ, s) : null;
  const originText = s.origin.techId
    ? `Founded with ${findTech(s.origin.techId)?.name ?? s.origin.techId}`
    : `Founded by ${findMissionType(state.space.missions.find((x) => x.id === s.origin.missionId)?.type ?? '')?.name.toLowerCase() ?? 'a mission'}`;
  const supplyOptions = (['minimal', 'normal', 'high'] as SupplyPriority[]).map((priority) => {
    const o = civ ? settlementModel(state, civ, s, priority) : null;
    return { priority, upkeep: o && active ? o.upkeep : 0, growthRate: o && active ? growthRateOf(o, s) : 0, incidentChancePerYear: o && active ? o.incidentChancePerYear : 0 };
  });
  const st = civ ? civStats(civ) : null;
  const upkeepDrivers: DriverView[] = m && st ? [
    { id: 'people', label: `${Math.round(s.population).toLocaleString('en-US')} people to supply`, value: m.upkeep / Math.max(1e-9, 1 - s.selfSufficiency), good: false },
    { id: 'self', label: `Self-sufficiency ${Math.round(s.selfSufficiency * 100)} %`, value: -m.upkeep * s.selfSufficiency / Math.max(1e-9, 1 - s.selfSufficiency), good: true },
    { id: 'launch', label: `Launch costs (×${st.launchCost.toFixed(2)})`, value: 0, good: st.launchCost < 1 },
    { id: 'supply', label: `Supply priority ${s.supply} (×${SUPPLY[s.supply].upkeep})`, value: 0, good: s.supply === 'minimal' },
  ] : [];
  const ssDrivers: DriverView[] = m && st ? [
    { id: 'efficiency', label: `Suitability with your adaptations (efficiency ${Math.round(m.efficiency * 100)} %)`, value: 0.45 * m.efficiency * (s.kind === 'colony' ? 1 : 0.8), good: true },
    { id: 'lifeSupport', label: 'Off-world life support', value: 0.45 * st.lifeSupport * (s.kind === 'colony' ? 1 : 0.8), good: true },
    { id: 'base', label: s.kind === 'colony' ? 'Colony' : 'Outpost (relies on home)', value: 0.05 * (s.kind === 'colony' ? 1 : 0.8), good: true },
  ] : [];
  const causes: DriverView[] = m && st ? [
    { id: 'environment', label: 'Environment (low efficiency)', value: 1 + 1.5 * (1 - m.efficiency), good: false },
    { id: 'lifeSupport', label: 'Life support', value: Math.max(0.1, 1 - 0.6 * st.lifeSupport), good: true },
    { id: 'supply', label: `Supply priority ${s.supply}`, value: SUPPLY[s.supply].incident, good: SUPPLY[s.supply].incident < 1 },
    ...(m.unpaid ? [{ id: 'unpaid', label: 'Supplies unpaid (empty treasury)', value: 3, good: false }] : []),
  ] : [];
  const research = civ && m ? m.effects.filter((e) => e.stat === 'research' && e.op === 'mul').reduce((acc, e) => acc + civ.derived.researchRate * (1 - 1 / (1 + e.value)), 0) : 0;
  let upgrade: SettlementView['upgrade'] = null;
  if (s.kind === 'outpost' && civ && active) {
    const p = plan(state, civ.id, 'colony-ship', { systemId, bodyId: s.bodyId });
    upgrade = { missionType: 'colony-ship', feasible: p.feasible, reason: p.reasons[0] ?? null };
  }
  return {
    id: s.id, bodyId: s.bodyId, bodyName: body.name, systemId, name: s.name, kind: s.kind, status: s.status, foundedAge: s.foundedAge, originText,
    population: s.population, capacity: m && active ? m.capacity : 0, growthRate: m && active ? growthRateOf(m, s) : 0, habitat: m?.habitat ?? 'sealed-habitats',
    suitability: m?.score ?? null, efficiency: m?.efficiency ?? 0, selfSufficiency: s.selfSufficiency, selfSufficiencyTarget: m?.selfSufficiencyTarget ?? 0,
    upkeep: m && active ? m.upkeep : 0, supply: s.supply, supplyOptions,
    yields: {
      research: active ? research : 0, treasury: m && active ? m.income : 0,
      resources: (m?.resources ?? []).map((id) => ({ id, name: RESOURCE_NAMES[id] })),
      effects: m && active ? effectViews(m.effects) : [],
    },
    risk: { incidentChancePerYear: m && active ? m.incidentChancePerYear : 0, lossChancePerYear: m && active ? m.lossChancePerYear : 0, causes },
    drivers: { growth: m && active ? growthDrivers(m, s) : [], upkeep: upkeepDrivers, selfSufficiency: ssDrivers },
    incidents: s.incidents, canAbandon: active, upgrade,
  };
}

export function settlementViews(state: GameState, civId?: CivId): SettlementView[] {
  const list = state.space.settlements.filter((s) => !civId || s.civId === civId);
  const active = list.filter((s) => s.status === 'active').sort((a, b) => b.population - a.population || a.id - b.id);
  const rest = list.filter((s) => s.status !== 'active').sort((a, b) => (b.endAge ?? 0) - (a.endAge ?? 0));
  return [...active, ...rest].map((s) => settlementViewOf(state, s));
}

export function settlementView(state: GameState, id: number): SettlementView | null {
  const s = state.space.settlements.find((x) => x.id === id);
  return s ? settlementViewOf(state, s) : null;
}

/* ------------------------------------------------------------------ anomalies */

function placeName(state: GameState, systemId: SystemId, bodyId: string | null): string {
  try {
    return bodyId ? getBody(state.seed, bodyId).name : getSystem(state.seed, systemId).name;
  } catch {
    return bodyId ?? systemId;
  }
}

export function anomalyView(state: GameState, id: AnomalyId): AnomalyView | null {
  const st = state.space.anomalies[id];
  if (!st) return null;
  const a = anomalyDescriptor(state.seed, id);
  if (!a) return null;
  const def = ANOMALY_DEFS.find((d) => d.kind === a.kind)!;
  const done = st.investigatedAge !== null;
  return {
    id, kind: a.kind, name: def.name, icon: def.icon, title: a.title, systemId: a.systemId, bodyId: a.bodyId, placeName: placeName(state, a.systemId, a.bodyId),
    status: done ? 'investigated' : 'discovered', discoveredAge: st.discoveredAge, hint: a.hint,
    explanation: done ? a.explanation : null, reward: done ? rewardTexts(state, a) : null,
    investigate: done ? null : investigateOf(state, a.systemId, a.bodyId, def.investigateBy),
  };
}

/** Types that can investigate it AND reach it from the home system (another star: interstellar types only). */
function investigateOf(state: GameState, systemId: SystemId, bodyId: string | null, by: readonly MissionTypeId[]): AnomalyView['investigate'] {
  const civ = state.player.civId ? state.civs[state.player.civId] : undefined;
  const range = civ ? rangeOf(state, civ, { systemId, bodyId }) : null;
  const types = range ? by.filter((t) => range in (findMissionType(t)?.requiresByRange ?? {})) : [...by];
  const list = types.length ? types : [...by];
  const an = /^[aeiou]/i.test(findMissionType(list[0])?.name ?? '') ? 'n' : '';
  return { missionTypes: list, text: `Send a${an} ${list.map((t) => findMissionType(t)?.name.toLowerCase() ?? t).join(', or ')} to ${placeName(state, systemId, bodyId)}.` };
}

export function anomalyViews(state: GameState): AnomalyView[] {
  return Object.values(state.space.anomalies)
    .sort((a, b) => b.discoveredAge - a.discoveredAge || (a.id < b.id ? -1 : 1))
    .map((s) => anomalyView(state, s.id)).filter((v): v is AnomalyView => v !== null);
}

/* ------------------------------------------------------------------ progression */

function stageViews(state: GameState, civ: CivState): SpaceStageView[] {
  return SPACE_STAGES.map((def) => {
    const reached = stageReached(state, civ, def);
    const missingTechIds = def.techIds.filter((t) => !hasTech(civ, t));
    const ages = stageAgesOf(state, civ);
    const missingMission = !!def.missionTypes && !ages[String(def.stage)]
      && (def.stage === GALACTIC_STAGE ? !reached : !state.space.missions.some((m) => m.civId === civ.id && m.status === 'completed' && def.missionTypes!.includes(m.type)));
    const unlockMissionTypes = MISSION_TYPES.filter((t) => t.stage === def.stage).map((t) => t.id);
    const unlockInfrastructure = INFRASTRUCTURE_DEFS.filter((d) => findMissionType(d.builtBy)?.stage === def.stage).map((d) => d.id);
    const unlocks = [
      ...unlockMissionTypes.map((t) => `Mission: ${findMissionType(t)!.name}`),
      ...unlockInfrastructure.map((i) => `Infrastructure: ${findInfrastructure(i)!.name}`),
      // Phase 7: what the galactic-expansion stage gates (data/galaxy.ts).
      ...COLONY_CHARTERS.filter((c) => CHARTER_MIN_STAGE[c.id] === def.stage).map((c) => `Colony charter: ${c.name}`),
      ...TREATY_DEFS.filter((t) => TREATY_MIN_STAGE[t.id] === def.stage).map((t) => `Treaty: ${t.name}`),
    ];
    return { def, reached, reachedAge: ages[String(def.stage)] ?? null, missingTechIds, missingMission, unlockMissionTypes, unlockInfrastructure, unlocks };
  });
}

export function spaceProgress(state: GameState, civId: CivId): SpaceProgressView {
  const civ = state.civs[civId];
  if (!civ) {
    return {
      civId, stage: 0, stageName: 'No spaceflight', stages: [], next: null,
      launch: { costFactor: 1, riskFactor: 1, capacity: 0, active: 0, probeSpeedC: 0, drivers: [] },
      population: populationSplit(state, civId), missions: { active: 0, completed: 0, failed: 0 },
      drive: driveView(state, undefined), galaxy: galaxyFootprint(state),
    };
  }
  const stages = stageViews(state, civ);
  let stage = 0;
  for (const v of stages) { if (!v.reached) break; stage = v.def.stage; }
  const st = civStats(civ);
  const drivers: DriverView[] = [];
  for (const id of civ.research.completed) {
    const t = findTech(id);
    for (const e of t?.effects ?? []) if (e.stat === 'launchCost' || e.stat === 'launchCapacity') drivers.push({ id: `${id}:${e.stat}`, label: `${t!.name} (${e.stat === 'launchCost' ? 'launch cost' : 'launch slots'})`, value: e.value, good: e.stat === 'launchCost' ? e.value < 0 : e.value > 0 });
  }
  for (const d of INFRASTRUCTURE_DEFS) {
    const n = activeUnits(state, civId, d.id);
    for (const e of d.effects) if (n && (e.stat === 'launchCost' || e.stat === 'launchCapacity')) drivers.push({ id: `${d.id}:${e.stat}`, label: `${n} × ${d.name}`, value: e.op === 'add' ? e.value * n : Math.pow(1 + e.value, n) - 1, good: e.stat === 'launchCost' ? e.value < 0 : e.value > 0 });
  }
  let completed = 0, failed = 0;
  for (const m of state.space.missions) if (m.civId === civId) { if (m.status === 'completed') completed++; else if (m.status === 'failed') failed++; }
  const stageName = stage === 0 ? 'No spaceflight' : SPACE_STAGES[stage - 1].name;
  return {
    civId, stage: stage as SpaceProgressView['stage'], stageName, stages, next: stages.find((v) => !v.reached) ?? null,
    launch: { costFactor: st.launchCost, riskFactor: st.missionRisk, capacity: launchCapacity(civ), active: activeMissions(state, civId), probeSpeedC: st.probeSpeedC, drivers },
    population: populationSplit(state, civId),
    missions: { active: state.space.missions.filter((m) => m.civId === civId && isRunning(m)).length, completed, failed },
    drive: driveView(state, civ), galaxy: galaxyFootprint(state),
  };
}

/* ------------------------------------------------------------------ exploration */

const CLASS_NAME = new Map(PLANET_CLASSES.map((c) => [c.id, c.name]));
/** Types that raise knowledge, cheapest first (advisor and `nextMission`). */
const SCAN_TYPES: MissionTypeId[] = ['probe-flyby', 'probe-orbiter', 'probe-lander', 'crewed', 'survey-ship', 'interstellar-probe'];

export function explorationView(state: GameState): ExplorationView {
  const civId = state.player.civId;
  const civ = civId ? state.civs[civId] : undefined;
  const empty: ExplorationView = {
    stage: 0, stageName: 'No spaceflight', population: civId ? populationSplit(state, civId) : { home: 0, offWorld: 0, total: 0, settlements: 0 },
    discovered: [], unknown: [], systems: [], lifeSignatures: [], anomalies: [], missions: { active: [], recent: [] }, suggestions: [],
  };
  if (!civ || !civId) return empty;
  const progress = spaceProgress(state, civId);
  const views = systemViews(state);
  const discovered: ExplorationBodyEntry[] = [], unknown: ExplorationBodyEntry[] = [];
  const systems: ExplorationView['systems'] = [];
  const anomalyCount = new Map<string, number>();
  for (const id of Object.keys(state.space.anomalies)) {
    const a = anomalyDescriptor(state.seed, id);
    if (!a) continue;
    const key = a.bodyId ?? a.systemId;
    anomalyCount.set(key, (anomalyCount.get(key) ?? 0) + 1);
    if (a.bodyId) anomalyCount.set(`sys:${a.systemId}`, (anomalyCount.get(`sys:${a.systemId}`) ?? 0) + 1);
    else anomalyCount.set(`sys:${a.systemId}`, (anomalyCount.get(`sys:${a.systemId}`) ?? 0) + 1);
  }
  const sigCount = new Map<string, number>();
  for (const d of state.life.discoveries) sigCount.set(d.bodyId, (sigCount.get(d.bodyId) ?? 0) + 1);
  const missionsAt = new Map<string, number>();
  for (const m of state.space.missions) if (m.civId === civId && m.status !== 'failed') { const k = m.target.bodyId ?? m.target.systemId; missionsAt.set(k, (missionsAt.get(k) ?? 0) + 1); }
  const settlementsAt = new Map<string, number[]>();
  for (const s of state.space.settlements) if (s.civId === civId && s.status === 'active') settlementsAt.set(s.bodyId, [...(settlementsAt.get(s.bodyId) ?? []), s.id]);
  // Cheapest feasible scan per target (plans are evaluated only for bodies that could still be raised).
  const nextFor = (target: MissionTarget, knowledge: number): MissionTypeId | null => {
    if (knowledge >= 3) return null;
    let best: { id: MissionTypeId; cost: number } | null = null;
    for (const t of SCAN_TYPES) {
      const def = findMissionType(t)!;
      if (def.knowledgeTo === null || def.knowledgeTo <= knowledge) continue;
      const p = plan(state, civId, t, target);
      if (p.feasible && (!best || p.cost.treasury < best.cost)) best = { id: t, cost: p.cost.treasury };
    }
    return best?.id ?? null;
  };
  for (const sv of views) {
    let active = 0;
    for (const m of state.space.missions) if (m.civId === civId && isRunning(m) && m.target.systemId === sv.id) active++;
    let sigs = 0;
    for (const b of sv.bodies) sigs += sigCount.get(b.id) ?? 0;
    const known = sv.bodies.filter((b) => b.knowledge >= 1).length;
    if (known > 0 || sv.isHome) systems.push({ systemId: sv.id, name: sv.name, distanceLy: sv.distanceLy, knownBodies: known, lifeSignatures: sigs, anomalies: anomalyCount.get(`sys:${sv.id}`) ?? 0, activeMissions: active });
    for (const b of sv.bodies) {
      if (b.knowledge < 1 || b.id === civ.homeBodyId) continue;
      const entry: ExplorationBodyEntry = {
        bodyId: b.id, systemId: sv.id, name: b.name, knowledge: b.knowledge, className: b.class ? CLASS_NAME.get(b.class) ?? b.class : null,
        suitability: b.suitability, distanceLy: sv.distanceLy, settlementIds: settlementsAt.get(b.id) ?? [], lifeSignatures: sigCount.get(b.id) ?? 0,
        anomalies: anomalyCount.get(b.id) ?? 0, missions: missionsAt.get(b.id) ?? 0, nextMission: sv.isHome || progress.stage >= 9 ? nextFor({ systemId: sv.id, bodyId: b.id }, b.knowledge) : null,
      };
      (b.knowledge >= 2 ? discovered : unknown).push(entry);
    }
  }
  const lifeSignatures: ExplorationView['lifeSignatures'] = [];
  const byBody = new Map<string, ExplorationView['lifeSignatures'][number]>();
  for (const d of state.life.discoveries) {
    let e = byBody.get(d.bodyId);
    if (!e) { e = { bodyId: d.bodyId, systemId: d.systemId, name: placeName(state, d.systemId, d.bodyId), kinds: [], alienCivId: d.civId }; byBody.set(d.bodyId, e); lifeSignatures.push(e); }
    if (!e.kinds.includes(d.kind)) e.kinds.push(d.kind);
    if (d.civId) e.alienCivId = d.civId;
  }
  const all = missionViews(state, civId);
  return {
    stage: progress.stage, stageName: progress.stageName, population: progress.population, discovered, unknown, systems, lifeSignatures,
    anomalies: anomalyViews(state), missions: { active: all.filter((m) => RUNNING.has(m.status)), recent: all.filter((m) => !RUNNING.has(m.status)).slice(0, 10) },
    suggestions: suggestions(state, civ),
  };
}

/** The advisor: a few feasible missions worth launching, best first (never acts). */
function suggestions(state: GameState, civ: CivState): MissionSuggestionView[] {
  const out: (MissionSuggestionView & { score: number })[] = [];
  const homeSys = civ.homeBodyId.split(':')[0];
  const consider = (type: MissionTypeId, target: MissionTarget, reason: string, score: number, payload?: MissionPlanOptions['payload']): void => {
    const p = plan(state, civ.id, type, target, payload ? { payload } : undefined);
    if (!p.feasible) return;
    out.push({ type, target, targetName: p.targetName, reason, cost: p.cost.treasury, successChance: p.successChance, travelYears: p.travelYears, score: score * p.successChance });
  };
  // Infrastructure that is missing.
  for (const d of INFRASTRUCTURE_DEFS) {
    if (activeUnits(state, civ.id, d.id) > 0 || infrastructureBlock(state, civ, d.id)) continue;
    consider(d.builtBy, { systemId: homeSys, bodyId: civ.homeBodyId }, `No ${d.name.toLowerCase()} in orbit yet: ${d.description}`, 6, d.id);
  }
  // Known anomalies waiting for an investigation.
  for (const st of Object.values(state.space.anomalies)) {
    if (st.investigatedAge !== null) continue;
    const a = anomalyDescriptor(state.seed, st.id);
    if (!a) continue;
    const def = ANOMALY_DEFS.find((k) => k.kind === a.kind)!;
    for (const t of def.investigateBy) { consider(t, { systemId: a.systemId, bodyId: a.bodyId }, `${a.title}: an investigation would explain it and claim what it holds.`, 9); }
  }
  // Bodies of the home system: unexplored ones, then unassayed solid ones.
  for (const b of getSystem(state.seed, homeSys).bodies) {
    if (b.id === civ.homeBodyId) continue;
    const k = (state.bodies[b.id]?.knowledge ?? 0);
    const target = { systemId: homeSys, bodyId: b.id };
    if (k < 3) for (const t of SCAN_TYPES) consider(t, target, `${b.name} is not fully explored: its surface, resources and hazards are unmapped.`, 5);
    if (state.space.prospected[b.id] === undefined && b.class !== 'gasGiant' && b.class !== 'iceGiant') consider('probe-lander', target, `The resources of ${b.name} have never been assayed in place; settlements there can only work assayed deposits.`, 3);
  }
  // First contact with a known civilization.
  if (hasTech(civ, 'interstellar-probes')) {
    for (const alien of Object.values(state.life.civs)) {
      if (state.space.contacted[alien.id] || !state.life.discoveries.some((d) => d.civId === alien.id)) continue;
      const met = state.galaxy?.relations[alien.id]?.via === 'border';
      consider('interstellar-probe', { systemId: alien.systemId, bodyId: null }, `A probe at ${placeName(state, alien.systemId, null)} would see the civilization there as it is now${met ? ' (our colonists have already met them at the frontier).' : ' — first contact.'}`, 10);
    }
  }
  // One per type + target, best first.
  const seen = new Set<string>();
  return out.sort((a, b) => b.score - a.score || a.cost - b.cost)
    .filter((s) => { const k = `${s.target.systemId}|${s.target.bodyId}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 5).map(({ score: _s, ...v }) => v);
}

/* ------------------------------------------------------------------ renderer input */

const KIND: Record<MissionTypeId, CraftVisual['kind']> = {
  'sounding-rocket': 'rocket', satellite: 'rocket', 'space-station': 'rocket', 'probe-flyby': 'probe', 'probe-orbiter': 'probe', 'probe-lander': 'probe',
  'sample-return': 'probe', crewed: 'crewed', 'survey-ship': 'ship', 'outpost-ship': 'ship', 'colony-ship': 'ship', 'interstellar-probe': 'interstellar',
};
const NO_CRAFT: SpaceVisualState = { crafts: [] };
const PHASES = ['planned', 'launched', 'in-transit', 'arrived'] as const;

/** Displayed phase and progress of a running mission at state.age, from its ages (null = not visible: not yet launched, done). */
export function visualPhase(state: GameState, m: MissionState, def: MissionTypeDef): { status: CraftVisual['status']; progress: number } | null {
  const age = state.age;
  const f = (a: number, b: number): number => (b > a ? Math.min(1, Math.max(0, (age - a) / (b - a))) : 1);
  const ascentEnd = Math.min(m.arriveAge, m.launchAge + ASCENT_YEARS);
  const ops = operationsYearsOf(def, m.arriveAge - m.launchAge);
  let byAge: (typeof PHASES)[number];
  if (age < m.launchAge) byAge = 'planned';
  else if (age < ascentEnd) byAge = 'launched';
  else if (age < m.arriveAge) byAge = 'in-transit';
  else if (ops > 0 && age < m.arriveAge + ops) byAge = 'arrived';
  else return null;
  const stored = PHASES.indexOf(m.status as (typeof PHASES)[number]);
  const status = PHASES[Math.max(stored, PHASES.indexOf(byAge))];
  switch (status) {
    case 'planned': return null;
    case 'launched': return { status, progress: f(m.launchAge, ascentEnd) };
    case 'in-transit': return { status, progress: f(m.launchAge, m.arriveAge) };
    default: return { status, progress: f(m.arriveAge, m.arriveAge + ops) };
  }
}

export function spaceVisual(state: GameState, systemId: SystemId): SpaceVisualState {
  const civ = state.player.civId ? state.civs[state.player.civId] : undefined;
  if (!civ) return NO_CRAFT;
  const homeSys = civ.homeBodyId.split(':')[0];
  let crafts: CraftVisual[] | null = null;
  for (const m of state.space.missions) {
    if (m.status === 'completed' || m.status === 'failed') continue;
    const interstellar = m.target.systemId !== homeSys;
    if (systemId !== homeSys && systemId !== m.target.systemId) continue;
    const def = findMissionType(m.type);
    if (!def) continue;
    // The picture follows the mission's own ages (the stored status only moves on the space tick): nothing before the
    // launch, the ascent, the transfer, then on station while it operates. A phase the sim already passed is never undone.
    const phase = visualPhase(state, m, def);
    if (!phase) continue;
    // An interstellar craft on station is at the other star: drawn there only.
    if (interstellar && phase.status === 'arrived' && systemId === homeSys) continue;
    let arc: CraftVisual['arc'] = null, direction: CraftVisual['direction'] = null;
    const progress = phase.progress;
    if (interstellar) {
      const a = getSystem(state.seed, homeSys).positionLy, b = getSystem(state.seed, m.target.systemId).positionLy;
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const n = Math.hypot(d[0], d[1], d[2]) || 1;
      direction = systemId === homeSys ? [d[0] / n, d[1] / n, d[2] / n] : [-d[0] / n, -d[1] / n, -d[2] / n];
    } else if (phase.status === 'in-transit') {
      const tr = transferOf(state, civ, m.target, def);
      if (tr?.arc) arc = { ...tr.arc, sweepRad: Math.PI };
    }
    (crafts ??= []).push({
      missionId: m.id, type: m.type, kind: KIND[m.type], status: phase.status, fromBodyId: civ.homeBodyId,
      toBodyId: m.target.bodyId, progress, arc, direction,
    });
  }
  return crafts ? { crafts } : NO_CRAFT;
}
