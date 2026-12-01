/** New-game construction from a scenario. */
import { createEmpire } from './empire/model';
import { seedRng } from '../core/rng';
import type { BodyState, CivState, GameState, NewGameOptions, UpgradeProgress } from './types';
import { STATE_VERSION } from './types';
import { eraById } from './data/eras';
import { SCENARIO_SETUPS, findScenario, type ScenarioSetup } from './data/scenarios';
import { defaultPolicies } from './data/policies';
import { findTech, techIndex, techsThrough } from './data/techs';
import { UPGRADES } from './data/upgrades';
import { invalidateStats } from './stats/modifiers';
import { evaluate, refreshDerived } from './systems/conditions';
import { levelCap } from './systems/development';
import { blankExt } from './systems/ext';
import { emptyHistory, recordHistory } from './systems/history';
import { applyReveals, eraFromTechs } from './systems/research';
import { HOME_SYSTEM_ID, getSystem } from './universe';
import { createLife } from './life/model';
import { createSpace, emptySpace, foundSettlement, stageReached, updateSpaceEffects } from './space/model';
import { SPACE_STAGES } from './data/space';
import { settlementModel } from './space/settlements';
import { createGalaxy, emptyGalaxy } from './galaxy/model';
import { EARTH_ID } from './universe/sol';
import { createGeo } from './geo/model';

export const DEFAULT_SEED = 'genesis';
export const PLAYER_CIV_ID = 'civ:humanity';

export function blankDerived(): CivState['derived'] {
  return {
    gdp: 0, gdpPerCapita: 0, income: 0, upkeep: 0, researchRate: 0, energySupplyW: 0, energyDemandW: 0, foodSupply: 0,
    carryingCapacity: 0, growthRate: 0, emissions: 0, developmentIndex: 0, kardashev: 0,
    sectors: { agriculture: 0, industry: 0, services: 0 }, foodShortage: 0, migrationPressure: 0,
  };
}

export function startingLevels(civ: CivState, setup: ScenarioSetup): Record<string, UpgradeProgress> {
  const eraIndex = eraById(civ.era).index;
  const upgrades: Record<string, UpgradeProgress> = {};
  for (const spec of UPGRADES) {
    const cap = levelCap(civ, spec).cap;
    const fraction = setup.levelFraction[spec.category as keyof ScenarioSetup['levelFraction']] ?? 0;
    const wanted = setup.levels?.[spec.id] ?? Math.round(fraction * spec.caps[eraIndex]);
    upgrades[spec.id] = { level: Math.max(0, Math.min(cap, wanted)), building: null };
  }
  return upgrades;
}

/** Bodies visible to the naked eye from the home world are known from the start. */
function startingKnowledge(seed: string, homeBodyId: string, known?: Partial<Record<string, 1 | 2 | 3>>): Record<string, BodyState> {
  const bodies: Record<string, BodyState> = {};
  for (const b of getSystem(seed, HOME_SYSTEM_ID).bodies) {
    const nakedEye = b.parentId === homeBodyId || (b.kind === 'planet' && b.orbit.semiMajorAxisKm < 1.6e9);
    bodies[b.id] = { knowledge: b.id === homeBodyId ? 3 : Math.max(nakedEye ? 1 : 0, known?.[b.id] ?? 0) as BodyState['knowledge'] };
  }
  return bodies;
}

export function createGame(opts: NewGameOptions): GameState {
  const scenario = findScenario(opts.scenarioId);
  if (!scenario) throw new Error(`Unknown scenario "${opts.scenarioId}".`);
  const setup = SCENARIO_SETUPS[scenario.id];
  if (!scenario.available || !setup) {
    throw new Error(`The scenario "${scenario.name}" is not playable yet. ${scenario.unavailableNote ?? ''}`.trim());
  }
  const seed = opts.seed?.trim() || DEFAULT_SEED;
  const completed = [...techsThrough(setup.techThrough), ...(setup.extraTechs ?? []).filter((id) => techIndex(id) > techIndex(setup.techThrough))];
  const civ: CivState = {
    id: PLAYER_CIV_ID,
    name: opts.civName?.trim() || 'Humanity',
    speciesId: 'species:human',
    homeBodyId: EARTH_ID,
    foundedAge: scenario.startAge,
    era: eraFromTechs(completed),
    population: setup.population,
    treasury: 0,
    upgrades: {},
    research: { completed, activeId: null, progress: {}, queue: [] },
    indices: { health: 0.3, education: 0.1, stability: 0.5, qualityOfLife: 0.3 },
    policies: defaultPolicies(),
    society: { urbanisation: 0.05, unrest: 0 },
    resources: { foodReserve: 0, fossilDepletion: setup.environment.resourceDepletion, mineralDepletion: setup.environment.resourceDepletion },
    environment: { ...setup.environment },
    ext: blankExt(),
    derived: blankDerived(),
  };
  civ.upgrades = startingLevels(civ, setup);
  invalidateStats(civ);
  // Society starts in equilibrium with its own conditions (fixed point of the index targets).
  for (let i = 0; i < 80; i++) {
    const c = evaluate(civ);
    const t = c.targets;
    civ.indices = { health: t.health, education: t.education, stability: t.stability, qualityOfLife: t.qualityOfLife };
    civ.society = { urbanisation: t.urbanisation, unrest: t.unrest };
    // Granaries are as full as the harvest allows.
    civ.resources.foodReserve = c.reserveFlow >= 0 ? c.reserveCapacity : 0;
  }
  refreshDerived(civ);
  civ.treasury = setup.treasuryShare * civ.derived.gdp;
  refreshDerived(civ);

  const state: GameState = {
    version: STATE_VERSION,
    seed,
    scenarioId: scenario.id,
    age: scenario.startAge,
    startAge: scenario.startAge,
    rng: seedRng(`${seed}|${scenario.id}`),
    nextEventId: 1,
    player: { civId: civ.id, homeSystemId: HOME_SYSTEM_ID, homeBodyId: civ.homeBodyId },
    civs: { [civ.id]: civ },
    bodies: startingKnowledge(seed, civ.homeBodyId, setup.knownBodies),
    log: [],
    history: emptyHistory(),
    geo: null,
    life: { civs: {}, discoveries: [], nextDiscoveryId: 1, nextTickAge: scenario.startAge, programme: null, decoded: {}, rng: [1, 2, 3, 4] },
    space: emptySpace(scenario.startAge),
    galaxy: emptyGalaxy(scenario.startAge),
    multiplayer: null,
  };
  // The nations of the home world (null while there are no states: see GeoState).
  state.geo = createGeo(state, civ);
  // Alien civilizations that already exist at the start (Phase 5).
  state.life = createLife(state);
  // Phase 6: missions, infrastructure, settlements (outposts implied by the starting technologies).
  state.space = createSpace(state);
  // Colonies in other star systems the scenario starts with (a solid world, no native civilization there).
  for (const col of setup.colonies ?? []) {
    for (const sys of col.systems) {
      if (Object.values(state.life.civs).some((c) => c.systemId === sys)) continue;
      const body = getSystem(seed, sys).bodies.find((b) => b.kind === 'planet' && b.class !== 'gasGiant' && b.class !== 'iceGiant');
      if (!body) continue;
      const s = foundSettlement(state, civ, body.id, 'colony', { missionId: 0 }, col.population, state.age - col.yearsAgo);
      s.selfSufficiency = settlementModel(state, civ, s).selfSufficiencyTarget;
      updateSpaceEffects(state, civ, true);
      for (const def of SPACE_STAGES) if (state.space.stageAges[String(def.stage)] === undefined && stageReached(state, civ, def)) state.space.stageAges[String(def.stage)] = state.age;
      break;
    }
  }
  // The yields and upkeep of the outposts the starting technologies imply.
  if (civ.ext.space) refreshDerived(civ);
  // Phase 7: galaxy knowledge, relations, territories, events.
  state.galaxy = createGalaxy(state);
  for (const id of completed) {
    const tech = findTech(id);
    if (tech) applyReveals(state, tech);
  }
  recordHistory(state, civ, true);
  if (opts.mode === 'empire') state.empire = createEmpire(state);
  return state;
}
