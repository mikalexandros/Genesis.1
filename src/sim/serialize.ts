/** Persistence: JSON text with a version, structural validation, migrations, cache recomputation. */
import { validateEmpire } from './empire/model';
import { isRngState } from '../core/rng';
import type { CivState, GameState, LifeStage } from './types';
import { STATE_VERSION } from './types';
import { findEra } from './data/eras';
import { POLICIES, defaultPolicies } from './data/policies';
import { findCondition } from './data/conditions';
import { findScenario } from './data/scenarios';
import { TECHS, findTech, techIndex } from './data/techs';
import { UPGRADES, findUpgrade } from './data/upgrades';
import { invalidateStats } from './stats/modifiers';
import { evaluate, refreshDerived } from './systems/conditions';
import * as B from './data/balance';
import { blankExt } from './systems/ext';
import { HISTORY_SERIES } from './systems/history';
import { findTerritory } from './geo/catalog';
import { createGeo } from './geo/model';
import { GOVERNMENTS } from './data/geo';
import { findStat } from './data/stats';
import { createLife } from './life/model';
import { createSpace, experienceOfMissions } from './space/model';
import { createGalaxy } from './galaxy/model';
import { TREATY_DEFS, findGalacticEvent } from './data/galaxy';
import { findInfrastructure, findMissionType } from './data/space';
import { LIFE_STAGES, SIGNATURE_DEFS } from './data/life';
import { civStageIndex } from './life/civ';
import { getBody } from './universe';
import { MULTIPLAYER_MODES, findPlayerTreaty } from './data/multiplayer';

export function serialize(state: GameState): string {
  return JSON.stringify(state);
}

type Json = Record<string, unknown>;
type Migration = (state: Json) => void;

/**
 * Version 1 → 2 (Phase 2): civilizations gain budget policies, urbanisation and unrest, explicit
 * resources, a carbon stock and sea level, and the private bookkeeping slot. Everything is derived
 * from what a version-1 save knows, so an old game continues from the same world:
 *  - the CO2 stock is the one the old model implied for the climate anomaly;
 *  - the sea stands where the old linear rule put it;
 *  - fossil fuels and minerals both start at the old single depletion figure;
 *  - milestones already in the log are recorded as announced;
 *  - technologies added to the catalog before the civilization's latest discovery are granted when
 *    their prerequisites are known, as a civilization of that level would have made them.
 */
const V1_TECHS = new Set([
  'toolmaking', 'fire', 'language', 'clothing', 'hunting', 'agriculture', 'husbandry', 'pottery', 'cities', 'wheel', 'writing',
  'bronze', 'mathematics', 'sailing', 'iron', 'currency', 'philosophy', 'engineering', 'croprotation', 'mills', 'universities',
  'navigation', 'printing', 'banking', 'scientific-method', 'agronomy', 'steam', 'sanitation', 'electricity', 'combustion',
  'fertilizer', 'atomic-theory', 'antibiotics', 'fission', 'electronics', 'rocketry', 'computing', 'genetics', 'internet',
  'renewables', 'ai', 'storage', 'synbio', 'agi', 'carbon-capture', 'quantum', 'materials', 'fusion', 'longevity',
  'orbital-industry', 'fusion-drive', 'geoengineering', 'stellar-power', 'molecular', 'biosphere', 'dyson',
]);

function grantEarlierTechs(civ: Json): void {
  const research = isObject(civ.research) ? civ.research : null;
  if (!research || !Array.isArray(research.completed)) return;
  const completed = research.completed as string[];
  const known = new Set(completed);
  let furthest = -1;
  for (const id of completed) furthest = Math.max(furthest, techIndex(id));
  for (const tech of TECHS.slice(0, furthest + 1)) {
    if (V1_TECHS.has(tech.id) || known.has(tech.id) || !tech.requires.every((r) => known.has(r))) continue;
    known.add(tech.id);
    completed.push(tech.id);
  }
}

function migrate1to2(state: Json): void {
  const civs = isObject(state.civs) ? state.civs : {};
  const log = Array.isArray(state.log) ? (state.log as Json[]) : [];
  // History of quantities the old model implied: CO2 and sea level from the anomaly, both reserves from the single figure.
  const series = isObject(state.history) && isObject(state.history.series) ? state.history.series : null;
  if (series) {
    const derive = (from: string, to: string, f: (v: number) => number): void => {
      const src = series[from];
      if (Array.isArray(src) && series[to] === undefined) series[to] = src.map((v) => (typeof v === 'number' ? f(v) : 0));
    };
    derive('climateAnomalyC', 'co2ppm', (c) => B.CO2_BASE_PPM * Math.pow(2, Math.max(0, c) / 2.15));
    derive('climateAnomalyC', 'seaLevelM', (c) => 0.18 * Math.max(0, c));
    derive('resourceDepletion', 'fossilDepletion', (v) => v);
    derive('resourceDepletion', 'mineralDepletion', (v) => v);
  }
  for (const raw of Object.values(civs)) {
    if (!isObject(raw)) continue;
    const civ = raw;
    const env = isObject(civ.environment) ? civ.environment : (civ.environment = {});
    const anomaly = typeof env.climateAnomalyC === 'number' ? Math.max(0, env.climateAnomalyC) : 0;
    const depletion = typeof env.resourceDepletion === 'number' ? env.resourceDepletion : 0;
    // Version 1: ppm = 280 · 2^(anomaly / 2.15), sea level = 0.18 m per °C.
    env.co2ppm ??= B.CO2_BASE_PPM * Math.pow(2, anomaly / 2.15);
    env.seaLevelM ??= 0.18 * anomaly;
    civ.policies ??= defaultPolicies();
    civ.society ??= { urbanisation: -1, unrest: 0 };
    civ.resources ??= { foodReserve: -1, fossilDepletion: depletion, mineralDepletion: depletion };
    const ext = blankExt();
    for (const e of log) {
      if (!isObject(e) || typeof e.title !== 'string') continue;
      const ref = isObject(e.ref) ? e.ref : {};
      if (ref.civId !== undefined && ref.civId !== civ.id) continue;
      if (e.title.startsWith('Population reaches ') || e.title.startsWith('Economy reaches ')) ext.marks.push(e.title);
    }
    civ.ext ??= ext;
    grantEarlierTechs(civ);
  }
}

/** MIGRATIONS[v] upgrades a state of version v to v + 1 in place. Add an entry whenever STATE_VERSION is bumped. */
/**
 * Version 2 → 3 (Phase 3): the home world gains its nations. A version-2 save knows nothing about
 * them, so they are built on load exactly as a new game would build them, from the scenario and
 * the civilization as it stands now (see `createGeo`): present-day nations for the modern and
 * future scenarios, regional cultures for older beginnings once cities exist, nothing before.
 * `GEO_PENDING` marks the slot until the civilization has been validated.
 */
const GEO_PENDING = 'pending';
function migrate2to3(state: Json): void {
  state.geo = GEO_PENDING;
}

/**
 * Version 3 → 4 (Phase 5): alien life. A version-3 save has no alien civilizations or discoveries;
 * the life state is built on load as a new game at the save's age would build it (`createLife`).
 * Discoveries the player could already have made are then found by the first `advance`.
 */
const LIFE_PENDING = 'pending';
function migrate3to4(state: Json): void {
  state.life = LIFE_PENDING;
}

/**
 * Version 4 → 5 (Phase 6): space exploration. A version-4 save has no missions, infrastructure or
 * settlements; the space state is built on load by `createSpace`, which founds the outposts implied by
 * researched 'lunar-base' / 'mars-outpost' technologies (their yield moves from the tech to the settlement).
 */
const SPACE_PENDING = 'pending';
function migrate4to5(state: Json): void {
  state.space = SPACE_PENDING;
}

/**
 * Version 5 → 6 (Phase 7): galactic civilizations. A version-5 save has no galaxy records, alien relations,
 * territories or large-scale events; the galaxy state is built on load by `createGalaxy` (as a new game at the
 * save's age would build it). Settlements keep their shape (Phase 7 fields are optional).
 */
const GALAXY_PENDING = 'pending';
function migrate5to6(state: Json): void {
  state.galaxy = GALAXY_PENDING;
}

/**
 * Version 6 → 7 (Phase 8): multiplayer. Every earlier save is a singleplayer game: `multiplayer` is null.
 */
function migrate6to7(state: Json): void {
  state.multiplayer = null;
}

const MIGRATIONS: Record<number, Migration> = { 1: migrate1to2, 2: migrate2to3, 3: migrate3to4, 4: migrate4to5, 5: migrate5to6, 6: migrate6to7 };

class SaveError extends Error {}

function bad(message: string): never {
  throw new SaveError(`Invalid save: ${message}.`);
}

function isObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function num(owner: Json, key: string, where: string, min = -Infinity, max = Infinity): number {
  const v = owner[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) bad(`${where}.${key} must be a finite number`);
  if ((v as number) < min || (v as number) > max) bad(`${where}.${key} is out of range`);
  return v as number;
}

function str(owner: Json, key: string, where: string): string {
  const v = owner[key];
  if (typeof v !== 'string' || v.length === 0) bad(`${where}.${key} must be a non-empty string`);
  return v as string;
}

function obj(owner: Json, key: string, where: string): Json {
  const v = owner[key];
  if (!isObject(v)) bad(`${where}.${key} must be an object`);
  return v as Json;
}

function validateCiv(id: string, civ: Json): void {
  const where = `civs["${id}"]`;
  if (str(civ, 'id', where) !== id) bad(`${where}.id does not match its key`);
  for (const key of ['name', 'speciesId', 'homeBodyId']) str(civ, key, where);
  if (!findEra(str(civ, 'era', where))) bad(`${where}.era "${String(civ.era)}" is not a known era`);
  num(civ, 'foundedAge', where);
  num(civ, 'population', where, 0);
  num(civ, 'treasury', where, 0);

  const upgrades = obj(civ, 'upgrades', where);
  for (const [uid, raw] of Object.entries(upgrades)) {
    const spec = findUpgrade(uid);
    if (!spec) bad(`${where}.upgrades contains the unknown upgrade "${uid}"`);
    if (!isObject(raw)) bad(`${where}.upgrades["${uid}"] must be an object`);
    const level = num(raw as Json, 'level', `${where}.upgrades["${uid}"]`, 0, spec!.maxLevel);
    if (!Number.isInteger(level)) bad(`${where}.upgrades["${uid}"].level must be a whole number`);
    const building = (raw as Json).building;
    if (building !== null) {
      if (!isObject(building)) bad(`${where}.upgrades["${uid}"].building must be an object or null`);
      for (const key of ['startedAge', 'completeAge', 'cost']) num(building as Json, key, `${where}.upgrades["${uid}"].building`);
    }
  }
  // Lines added to the catalog after the save was written start at level 0.
  for (const spec of UPGRADES) upgrades[spec.id] ??= { level: 0, building: null };

  const research = obj(civ, 'research', where);
  if (!Array.isArray(research.completed)) bad(`${where}.research.completed must be a list`);
  for (const tid of research.completed as unknown[]) {
    if (typeof tid !== 'string' || !findTech(tid)) bad(`${where}.research.completed contains the unknown technology "${String(tid)}"`);
  }
  if (research.activeId !== null && (typeof research.activeId !== 'string' || !findTech(research.activeId))) {
    bad(`${where}.research.activeId "${String(research.activeId)}" is not a known technology`);
  }
  const progress = obj(research, 'progress', `${where}.research`);
  for (const key of Object.keys(progress)) num(progress, key, `${where}.research.progress`, 0);
  if (!Array.isArray(research.queue) || research.queue.some((q) => typeof q !== 'string')) {
    bad(`${where}.research.queue must be a list of technology ids`);
  }

  const indices = obj(civ, 'indices', where);
  for (const key of ['health', 'education', 'stability', 'qualityOfLife']) num(indices, key, `${where}.indices`, 0, 1);
  const env = obj(civ, 'environment', where);
  num(env, 'pollution', `${where}.environment`, 0);
  num(env, 'climateAnomalyC', `${where}.environment`, -50, 50);
  num(env, 'biodiversity', `${where}.environment`, 0, 1);
  num(env, 'resourceDepletion', `${where}.environment`, 0, 1);
  num(env, 'co2ppm', `${where}.environment`, 100, 10000);
  num(env, 'seaLevelM', `${where}.environment`, -200, 200);

  const policies = obj(civ, 'policies', where);
  let total = 0;
  for (const p of POLICIES) total += num(policies, p.id, `${where}.policies`, 0, 1);
  if (Math.abs(total - 1) > 1e-6) bad(`${where}.policies must sum to 1`);
  const society = obj(civ, 'society', where);
  // -1 marks values a migration could not know: they are set to their equilibrium on load.
  num(society, 'urbanisation', `${where}.society`, -1, 1);
  num(society, 'unrest', `${where}.society`, 0, 1);
  const resources = obj(civ, 'resources', where);
  num(resources, 'foodReserve', `${where}.resources`, -1, 100);
  num(resources, 'fossilDepletion', `${where}.resources`, 0, 1);
  num(resources, 'mineralDepletion', `${where}.resources`, 0, 1);

  const ext = obj(civ, 'ext', where);
  if (!Array.isArray(ext.marks) || ext.marks.some((m) => typeof m !== 'string')) bad(`${where}.ext.marks must be a list of strings`);
  const flags = obj(ext, 'flags', `${where}.ext`);
  for (const [key, value] of Object.entries(flags)) if (typeof value !== 'boolean') bad(`${where}.ext.flags.${key} must be true or false`);
  const cooldowns = obj(ext, 'cooldowns', `${where}.ext`);
  for (const key of Object.keys(cooldowns)) num(cooldowns, key, `${where}.ext.cooldowns`);
  if (!Array.isArray(ext.conditions)) bad(`${where}.ext.conditions must be a list`);
  for (const c of ext.conditions as unknown[]) {
    if (!isObject(c) || typeof c.id !== 'string' || !findCondition(c.id)) bad(`${where}.ext.conditions contains an unknown condition`);
    num(c as Json, 'startedAge', `${where}.ext.conditions`);
    num(c as Json, 'untilAge', `${where}.ext.conditions`);
  }
  if (ext.world !== undefined) {
    if (!Array.isArray(ext.world)) bad(`${where}.ext.world must be a list of effects`);
    for (const e of ext.world as unknown[]) {
      if (!isObject(e) || typeof e.stat !== 'string' || !findStat(e.stat) || (e.op !== 'add' && e.op !== 'mul')) bad(`${where}.ext.world contains a malformed effect`);
      num(e as Json, 'value', `${where}.ext.world`, -1, 1);
    }
  }
  if (ext.space !== undefined) {
    if (!isObject(ext.space) || !Array.isArray(ext.space.effects)) bad(`${where}.ext.space is malformed`);
    for (const e of (ext.space as Json).effects as unknown[]) {
      if (!isObject(e) || typeof e.stat !== 'string' || !findStat(e.stat) || (e.op !== 'add' && e.op !== 'mul')) bad(`${where}.ext.space contains a malformed effect`);
      num(e as Json, 'value', `${where}.ext.space`, -1, 100);
    }
    num(ext.space as Json, 'upkeep', `${where}.ext.space`, 0);
    if ((ext.space as Json).upkeepShare !== undefined) num(ext.space as Json, 'upkeepShare', `${where}.ext.space`, 0, 10);
    num(ext.space as Json, 'income', `${where}.ext.space`, 0);
  }
  if (ext.multiplayer !== undefined) {
    if (!Array.isArray(ext.multiplayer)) bad(`${where}.ext.multiplayer must be a list of effects`);
    for (const e of ext.multiplayer as unknown[]) {
      if (!isObject(e) || typeof e.stat !== 'string' || !findStat(e.stat) || (e.op !== 'add' && e.op !== 'mul')) bad(`${where}.ext.multiplayer contains a malformed effect`);
      num(e as Json, 'value', `${where}.ext.multiplayer`, -1, 1);
    }
  }
}

function validateGeo(geo: Json): void {
  if (geo.phase !== 'cultures' && geo.phase !== 'nations') bad('geo.phase must be "cultures" or "nations"');
  for (const key of ['tick', 'tickEq', 'clock', 'nextTickAge', 'foundedAge', 'nextId']) num(geo, key, 'geo', 0);
  if (typeof geo.global !== 'boolean') bad('geo.global must be true or false');
  if (!Array.isArray(geo.nations) || geo.nations.length === 0) bad('geo.nations must be a non-empty list');
  const nations = geo.nations as unknown[];
  const count = nations.length;
  const ids = new Set<string>();
  const cells = new Set<string>();
  nations.forEach((raw, i) => {
    const where = `geo.nations[${i}]`;
    if (!isObject(raw)) bad(`${where} must be an object`);
    const n = raw as Json;
    const id = str(n, 'id', where);
    if (ids.has(id)) bad(`${where}.id "${id}" is used twice`);
    ids.add(id);
    str(n, 'name', where);
    if (!GOVERNMENTS.some((g) => g.id === n.government)) bad(`${where}.government "${String(n.government)}" is not a known form of government`);
    if (!Array.isArray(n.cells) || n.cells.length === 0) bad(`${where}.cells must be a non-empty list`);
    for (const c of n.cells as unknown[]) {
      if (typeof c !== 'string' || !findTerritory(c)) bad(`${where}.cells contains the unknown territory "${String(c)}"`);
      if (cells.has(c as string)) bad(`${where}.cells: territory "${String(c)}" has two owners`);
      cells.add(c as string);
    }
    for (const key of ['popShare', 'gdpShare', 'tech', 'infrastructure', 'stability', 'milBase', 'milShare', 'readiness', 'exhaustion', 'devastation', 'sanctions', 'aid']) {
      num(n, key, where, 0, 1.5);
    }
    num(n, 'landKm2', where, 0);
    num(n, 'capital', where, 0);
    num(n, 'settlement', where, 0);
    num(n, 'seen', where, 0);
    if (!((n.popShare as number) > 0) || !((n.gdpShare as number) > 0)) bad(`${where} must have people and output`);
    if (typeof n.embargo !== 'boolean') bad(`${where}.embargo must be true or false`);
  });
  if (geo.homeId !== null && (typeof geo.homeId !== 'string' || !ids.has(geo.homeId))) bad('geo.homeId does not name a nation in this save');
  const index = (owner: Json, key: string, where: string): number => {
    const v = num(owner, key, where, 0, count - 1);
    if (!Number.isInteger(v)) bad(`${where}.${key} must be a nation index`);
    return v;
  };
  const indices = (list: unknown, where: string): void => {
    if (!Array.isArray(list) || list.some((v) => typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v >= count)) bad(`${where} must be a list of nation indices`);
  };
  if (!Array.isArray(geo.pairs)) bad('geo.pairs must be a list');
  const seen = new Set<number>();
  (geo.pairs as unknown[]).forEach((raw, i) => {
    const where = `geo.pairs[${i}]`;
    if (!isObject(raw)) bad(`${where} must be an object`);
    const p = raw as Json;
    const a = index(p, 'a', where), b = index(p, 'b', where);
    if (a >= b) bad(`${where} must have a < b`);
    if (seen.has(a * 4096 + b)) bad(`${where} repeats an earlier pair`);
    seen.add(a * 4096 + b);
    num(p, 'kind', where, 0, 7);
    num(p, 'opinion', where, -1, 1);
    num(p, 'affinity', where, -1, 1);
    for (const key of ['tension', 'dispute', 'grievance', 'mediation']) num(p, key, where, 0, 1);
    num(p, 'truceUntil', where, 0);
    num(p, 'seen', where, 0);
    if (typeof p.trade !== 'boolean' || typeof p.science !== 'boolean') bad(`${where}.trade and .science must be true or false`);
    if (typeof p.disputeName !== 'string') bad(`${where}.disputeName must be text`);
  });
  const pairCount = (geo.pairs as unknown[]).length;
  if (!Array.isArray(geo.hot) || geo.hot.some((v, k) => typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v >= pairCount || (k > 0 && v <= (geo.hot as number[])[k - 1]))) {
    bad('geo.hot must be an ascending list of pair indices');
  }
  if (!Array.isArray(geo.blocs)) bad('geo.blocs must be a list');
  (geo.blocs as unknown[]).forEach((raw, i) => {
    const where = `geo.blocs[${i}]`;
    if (!isObject(raw)) bad(`${where} must be an object`);
    const b = raw as Json;
    num(b, 'id', where, 0);
    str(b, 'name', where);
    num(b, 'foundedAge', where, 0);
    if (b.kind !== 'military' && b.kind !== 'economic') bad(`${where}.kind must be "military" or "economic"`);
    indices(b.members, `${where}.members`);
  });
  const war = (raw: unknown, where: string): void => {
    if (!isObject(raw)) bad(`${where} must be an object`);
    const w = raw as Json;
    num(w, 'id', where, 0);
    str(w, 'name', where);
    str(w, 'cause', where);
    num(w, 'startedAge', where, 0);
    num(w, 'front', where, -1, 1);
    num(w, 'ticks', where, 0);
    num(w, 'mediation', where, 0, 1);
    for (const key of ['attacker', 'defender']) {
      const side = obj(w, key, where);
      index(side, 'leader', `${where}.${key}`);
      indices(side.allies, `${where}.${key}.allies`);
      for (const k of ['casualties', 'cost', 'support']) num(side, k, `${where}.${key}`, 0);
    }
    if (!Array.isArray(w.battles) || w.battles.some((b) => !isObject(b) || !Array.isArray((b as Json).decisive))) bad(`${where}.battles must be a list of campaigns`);
  };
  if (!Array.isArray(geo.wars) || !Array.isArray(geo.pastWars)) bad('geo.wars and geo.pastWars must be lists');
  (geo.wars as unknown[]).forEach((w, i) => war(w, `geo.wars[${i}]`));
  (geo.pastWars as unknown[]).forEach((w, i) => {
    war(w, `geo.pastWars[${i}]`);
    if (!isObject((w as Json).outcome)) bad(`geo.pastWars[${i}].outcome is missing`);
  });
  if (!Array.isArray(geo.news)) bad('geo.news must be a list');
  for (const e of geo.news as unknown[]) {
    if (!isObject(e) || typeof e.id !== 'number' || typeof e.age !== 'number' || typeof e.title !== 'string' || typeof e.text !== 'string') bad('geo.news contains a malformed event');
  }
  const world = obj(geo, 'world', 'geo');
  for (const key of ['integration', 'science', 'warShare', 'baseIntegration', 'baseScience']) num(world, key, 'geo.world', 0, 1);
  for (const key of ['landQuality', 'frontier', 'frontierCapital', 'meanPotential', 'land']) num(world, key, 'geo.world', 0);
}

function validate(state: Json): void {
  str(state, 'seed', 'state');
  const scenarioId = str(state, 'scenarioId', 'state');
  if (!findScenario(scenarioId)) bad(`state.scenarioId "${scenarioId}" is not a known scenario`);
  num(state, 'age', 'state', 0);
  num(state, 'startAge', 'state', 0);
  num(state, 'nextEventId', 'state', 0);
  if (!isRngState(state.rng)) bad('state.rng must be four unsigned 32-bit integers');

  const player = obj(state, 'player', 'state');
  str(player, 'homeSystemId', 'state.player');
  const civs = obj(state, 'civs', 'state');
  for (const [id, civ] of Object.entries(civs)) {
    if (!isObject(civ)) bad(`civs["${id}"] must be an object`);
    validateCiv(id, civ as Json);
  }
  if (player.civId !== null && (typeof player.civId !== 'string' || !civs[player.civId])) {
    bad('state.player.civId does not name a civilization in this save');
  }
  if (player.homeBodyId !== null && typeof player.homeBodyId !== 'string') bad('state.player.homeBodyId must be a string or null');

  const bodies = obj(state, 'bodies', 'state');
  for (const [id, body] of Object.entries(bodies)) {
    if (!isObject(body)) bad(`bodies["${id}"] must be an object`);
    const k = num(body as Json, 'knowledge', `bodies["${id}"]`, 0, 3);
    if (!Number.isInteger(k)) bad(`bodies["${id}"].knowledge must be 0, 1, 2 or 3`);
  }

  if (!Array.isArray(state.log)) bad('state.log must be a list');
  for (const e of state.log as unknown[]) {
    if (!isObject(e) || typeof e.id !== 'number' || typeof e.age !== 'number' || typeof e.title !== 'string'
      || typeof e.text !== 'string' || typeof e.kind !== 'string' || typeof e.severity !== 'string') {
      bad('state.log contains a malformed event');
    }
  }

  const history = obj(state, 'history', 'state');
  if (!Array.isArray(history.ages)) bad('state.history.ages must be a list');
  const series = obj(history, 'series', 'state.history');
  const length = (history.ages as unknown[]).length;
  for (const [key, values] of Object.entries(series)) {
    if (!Array.isArray(values) || values.length !== length) bad(`state.history.series.${key} must have one value per sample`);
  }
  // Series introduced after the save was written are back-filled with zeros.
  for (const key of HISTORY_SERIES) series[key] ??= new Array(length).fill(0);

  if (state.geo === undefined) bad('state.geo is missing');
  if (state.geo !== null && state.geo !== GEO_PENDING) {
    if (!isObject(state.geo)) bad('state.geo must be an object or null');
    validateGeo(state.geo as Json);
  }

  if (state.life === undefined) bad('state.life is missing');
  if (state.life !== LIFE_PENDING) validateLife(state.life, state.seed as string);
  if (state.space === undefined) bad('state.space is missing');
  if (state.space !== SPACE_PENDING) validateSpace(state.space, state.seed as string);
  if (state.galaxy === undefined) bad('state.galaxy is missing');
  if (state.galaxy !== GALAXY_PENDING) validateGalaxy(state.galaxy);
  if (state.multiplayer === undefined) bad('state.multiplayer is missing');
  if (state.multiplayer !== null) validateMultiplayer(state.multiplayer, civs);
  if (state.empire !== undefined) validateEmpire(state.empire, state.seed as string);
}

/** Structural check of the Phase 8 multiplayer state (sim builder extends it with the proposal / relation details). */
function validateMultiplayer(mp: unknown, civs: Json): void {
  if (!isObject(mp)) bad('state.multiplayer must be an object or null');
  if (!isObject(mp.rules) || !MULTIPLAYER_MODES.includes(mp.rules.mode as never)) bad('state.multiplayer.rules is malformed');
  if (!Array.isArray(mp.slots) || mp.slots.length === 0) bad('state.multiplayer.slots must be a non-empty list');
  const ids = new Set<string>();
  for (const s of mp.slots as unknown[]) {
    if (!isObject(s) || typeof s.id !== 'string' || ids.has(s.id)) bad('state.multiplayer.slots contains a malformed slot');
    ids.add(s.id as string);
    if (s.civId !== null && (typeof s.civId !== 'string' || !civs[s.civId])) bad(`slot ${String(s.id)} names an unknown civilization`);
    if (!['human', 'caretaker', 'ai'].includes(s.controller as string)) bad(`slot ${String(s.id)} has an unknown controller`);
    if (s.playerName !== null && typeof s.playerName !== 'string') bad(`slot ${String(s.id)} has a malformed player name`);
  }
  if (!isObject(mp.relations) || !Array.isArray(mp.proposals)) bad('state.multiplayer relations / proposals are malformed');
  for (const [key, r] of Object.entries(mp.relations as Json)) {
    if (!isObject(r) || typeof r.a !== 'string' || typeof r.b !== 'string' || !civs[r.a] || !civs[r.b] || key !== (r.a < r.b ? `${r.a}|${r.b}` : `${r.b}|${r.a}`)) bad(`state.multiplayer.relations.${key} is malformed`);
    num(r as Json, 'tension', 'state.multiplayer.relations', 0, 1);
    num(r as Json, 'trust', 'state.multiplayer.relations', 0, 1);
    if (!Array.isArray(r.treaties) || (r.treaties as unknown[]).some((t) => !isObject(t) || !findPlayerTreaty(String(t.id)) || typeof t.since !== 'number')) bad(`state.multiplayer.relations.${key} has malformed treaties`);
    if (r.war !== null && (!isObject(r.war) || typeof r.war.aggressor !== 'string' || typeof r.war.since !== 'number' || typeof r.war.score !== 'number')) bad(`state.multiplayer.relations.${key} has a malformed war`);
    if (!isObject(r.traded)) bad(`state.multiplayer.relations.${key} has malformed trade totals`);
  }
  for (const p of mp.proposals as unknown[]) {
    if (!isObject(p) || typeof p.id !== 'number' || typeof p.from !== 'string' || typeof p.to !== 'string' || !isObject(p.terms)
      || !['trade', 'treaty', 'peace'].includes(String(p.terms.kind)) || typeof p.createdAge !== 'number' || typeof p.expiresAge !== 'number'
      || !['open', 'accepted', 'declined', 'withdrawn', 'expired', 'invalid'].includes(String(p.status))) bad('state.multiplayer.proposals contains a malformed proposal');
  }
  for (const k of ['nextProposalId', 'nextTickAge']) if (typeof mp[k] !== 'number' || !Number.isFinite(mp[k])) bad(`state.multiplayer.${k} is malformed`);
  if (mp.victory !== null && !isObject(mp.victory)) bad('state.multiplayer.victory is malformed');
  if (!isRngState(mp.rng)) bad('state.multiplayer.rng is malformed');
}

/** Structural check of the Phase 7 galaxy state: shapes, catalog references, finite ages. */
function validateGalaxy(galaxy: unknown): void {
  if (!isObject(galaxy)) bad('state.galaxy must be an object');
  for (const k of ['systems', 'relations', 'territories']) if (!isObject(galaxy[k])) bad(`state.galaxy.${k} must be an object`);
  if (!Array.isArray(galaxy.events)) bad('state.galaxy.events must be a list');
  for (const k of ['nextMessageId', 'nextEventId', 'nextTickAge']) if (typeof galaxy[k] !== 'number' || !Number.isFinite(galaxy[k])) bad(`state.galaxy.${k} is malformed`);
  if (!isRngState(galaxy.rng)) bad('state.galaxy.rng is malformed');
  if (galaxy.beaconAge !== undefined) num(galaxy, 'beaconAge', 'state.galaxy');
  for (const [id, r] of Object.entries(galaxy.systems as Json)) {
    if (!isObject(r)) bad(`state.galaxy.systems.${id} is malformed`);
    num(r, 'knowledge', `state.galaxy.systems.${id}`, 0, 3);
    num(r, 'visits', `state.galaxy.systems.${id}`, 0);
    for (const k of ['firstVisitAge', 'accessibleAge']) if (r[k] !== null) num(r, k, `state.galaxy.systems.${id}`);
  }
  const treaties = new Set<string>(TREATY_DEFS.map((t) => t.id));
  for (const [id, rel] of Object.entries(galaxy.relations as Json)) {
    const where = `state.galaxy.relations.${id}`;
    if (!isObject(rel) || rel.civId !== id || !Array.isArray(rel.messages) || !Array.isArray(rel.treaties) || !isObject(rel.exchanges)) bad(`${where} is malformed`);
    if (!['probe', 'signal', 'their-initiative', 'border'].includes(String(rel.via))) bad(`${where}.via is unknown`);
    num(rel, 'attitude', where, -1, 1);
    num(rel, 'trust', where, 0, 1);
    num(rel, 'tension', where, 0, 1);
    num(rel, 'since', where);
    for (const t of rel.treaties as unknown[]) if (!isObject(t) || !treaties.has(String(t.id))) bad(`${where} has an unknown treaty`);
    for (const m of rel.messages as unknown[]) {
      if (!isObject(m) || !isObject(m.payload) || (m.from !== 'player' && m.from !== 'alien')) bad(`${where} has a malformed message`);
      num(m, 'sentAge', `${where}.messages`);
      num(m, 'arriveAge', `${where}.messages`);
      if (!['in-transit', 'delivered', 'answered', 'expired'].includes(String(m.status))) bad(`${where} has a message with an unknown status`);
    }
  }
  for (const [id, t] of Object.entries(galaxy.territories as Json)) {
    if (!isObject(t) || t.civId !== id || !Array.isArray(t.systems) || !Array.isArray(t.lost)) bad(`state.galaxy.territories.${id} is malformed`);
    num(t, 'radiusLy', `state.galaxy.territories.${id}`, 0);
    num(t, 'nextExpansionAge', `state.galaxy.territories.${id}`);
  }
  for (const e of galaxy.events as unknown[]) {
    if (!isObject(e) || !findGalacticEvent(String(e.kind)) || !Array.isArray(e.civIds) || !Array.isArray(e.centerLy)) bad('state.galaxy.events contains a malformed event');
    for (const k of ['id', 'age', 'observedAge', 'distanceLy', 'magnitude']) num(e, k, 'state.galaxy.events');
  }
}

/** Structural check of the Phase 6 space state: shapes, catalog references, bodies, statuses. */
function validateSpace(space: unknown, seed: string): void {
  if (!isObject(space)) bad('state.space must be an object');
  for (const k of ['missions', 'infrastructure', 'settlements']) if (!Array.isArray(space[k])) bad(`state.space.${k} must be a list`);
  for (const k of ['anomalies', 'prospected', 'contacted', 'stageAges']) if (!isObject(space[k])) bad(`state.space.${k} must be an object`);
  for (const k of ['nextMissionId', 'nextInfrastructureId', 'nextSettlementId', 'nextTickAge']) if (typeof space[k] !== 'number') bad(`state.space.${k} is malformed`);
  if (!isRngState(space.rng)) bad('state.space.rng is malformed');
  const knownBody = (id: unknown): boolean => {
    if (typeof id !== 'string') return false;
    try { getBody(seed, id); return true; } catch { return false; }
  };
  const STATUSES = ['planned', 'launched', 'in-transit', 'arrived', 'failed', 'completed'];
  for (const m of space.missions as unknown[]) {
    if (!isObject(m) || typeof m.id !== 'number' || !findMissionType(String(m.type)) || !STATUSES.includes(String(m.status))) bad('state.space.missions contains a malformed mission');
    const t = (m as Json).target;
    if (!isObject(t) || typeof t.systemId !== 'string' || (t.bodyId !== null && !knownBody(t.bodyId))) bad('state.space.missions contains an unknown target');
    for (const k of ['createdAge', 'launchAge', 'arriveAge', 'costPaid', 'crew', 'successChance']) num(m as Json, k, 'state.space.missions');
    const p = (m as Json).payload;
    if (!isObject(p) || (p.infrastructure !== null && !findInfrastructure(String(p.infrastructure))) || typeof p.settlers !== 'number') bad('state.space.missions contains a malformed payload');
  }
  for (const u of space.infrastructure as unknown[]) {
    if (!isObject(u) || typeof u.id !== 'number' || !findInfrastructure(String(u.defId)) || !knownBody(u.bodyId)) bad('state.space.infrastructure contains a malformed unit');
  }
  for (const st of space.settlements as unknown[]) {
    if (!isObject(st) || typeof st.id !== 'number' || !knownBody(st.bodyId) || (st.kind !== 'outpost' && st.kind !== 'colony')
      || !['active', 'abandoned', 'lost', 'independent'].includes(String(st.status)) || !['minimal', 'normal', 'high'].includes(String(st.supply))) bad('state.space.settlements contains a malformed settlement');
    if (st.charter !== undefined && !['directed', 'chartered', 'self-governing'].includes(String(st.charter))) bad('state.space.settlements contains an unknown charter');
    if (st.loyalty !== undefined) num(st, 'loyalty', 'state.space.settlements', 0, 1);
    if (st.pendingOrders !== undefined && (!Array.isArray(st.pendingOrders) || (st.pendingOrders as unknown[]).some((o) => !isObject(o) || (o.kind !== 'charter' && o.kind !== 'supply') || typeof o.arriveAge !== 'number'))) bad('state.space.settlements contains malformed orders');
    if (st.reports !== undefined && (!Array.isArray(st.reports) || (st.reports as unknown[]).some((r) => !isObject(r) || typeof r.age !== 'number'))) bad('state.space.settlements contains malformed reports');
    num(st as Json, 'population', 'state.space.settlements', 0);
    num(st as Json, 'selfSufficiency', 'state.space.settlements', 0, 1);
    if (!Array.isArray(st.incidents) || !isObject(st.origin)) bad('state.space.settlements contains a malformed settlement');
  }
  for (const [k, v] of Object.entries(space.stageAges as Json)) if (!/^([1-9]|10)$/.test(k) || typeof v !== 'number') bad('state.space.stageAges is malformed');
}

/** Structural check of the Phase 5 life state (the sim builder may tighten it). */
function validateLife(life: unknown, seed: string): void {
  if (!isObject(life)) bad('state.life must be an object');
  if (!isObject(life.civs)) bad('state.life.civs must be an object');
  const knownBody = (id: unknown): boolean => {
    if (typeof id !== 'string') return false;
    try { getBody(seed, id); return true; } catch { return false; }
  };
  const stages = new Set<string>(LIFE_STAGES.map((d) => d.id));
  for (const [id, c] of Object.entries(life.civs)) {
    if (!isObject(c) || c.id !== id || typeof c.homeBodyId !== 'string' || typeof c.stage !== 'string'
      || typeof c.population !== 'number' || !Array.isArray(c.milestones) || !Array.isArray(c.trail) || !Array.isArray(c.settledBodyIds)) {
      bad(`state.life.civs["${id}"] is malformed`);
    }
    if (id !== `alien:${c.homeBodyId}` || c.systemId !== (c.homeBodyId as string).split(':')[0] || !knownBody(c.homeBodyId) || !(c.settledBodyIds as unknown[]).every(knownBody)) bad(`state.life.civs["${id}"] refers to an unknown world`);
    if (!stages.has(c.stage as string)) bad(`state.life.civs["${id}"] has an unknown stage`);
    for (const x of c.trail as unknown[]) {
      if (!isObject(x) || typeof x.age !== 'number' || !stages.has(x.stage as string)) bad(`state.life.civs["${id}"].trail is malformed`);
      // Samples written before they carried status / settled count (early version-4 saves): derive them.
      if (typeof x.settled !== 'number') x.settled = civStageIndex(x.stage as LifeStage) >= 5 ? (c.settledBodyIds as unknown[]).length || 1 : 0;
      if (typeof x.status !== 'string') x.status = sampleStatusOf(x.stage as string, x.stability as number, c.status as string);
    }
  }
  if (!Array.isArray(life.discoveries)) bad('state.life.discoveries must be a list');
  for (const d of life.discoveries as unknown[]) {
    if (!isObject(d) || typeof d.id !== 'number' || typeof d.kind !== 'string' || typeof d.bodyId !== 'string' || typeof d.age !== 'number') {
      bad('state.life.discoveries contains a malformed record');
    }
    if (!SIGNATURE_DEFS.some((x) => x.id === d.kind)) bad(`state.life.discoveries contains an unknown signature "${String(d.kind)}"`);
    if (!knownBody(d.bodyId)) bad('state.life.discoveries refers to an unknown world');
  }
  if (typeof life.nextDiscoveryId !== 'number' || typeof life.nextTickAge !== 'number') bad('state.life counters are malformed');
  if (life.programme !== null && (!isObject(life.programme) || typeof life.programme.systemId !== 'string')) bad('state.life.programme is malformed');
  if (!isObject(life.decoded) || Object.values(life.decoded).some((v) => typeof v !== 'number')) bad('state.life.decoded is malformed');
  if (!isRngState(life.rng)) bad('state.life.rng is malformed');
}

function sampleStatusOf(stage: string, stability: number, present: string): string {
  if (stage === 'collapsed') return 'collapsed';
  if (stage === 'extinct') return 'extinct';
  if (stage === 'abandoned') return 'emigrated';
  if (stability < 0.3) return 'declining';
  return present === 'stable' && stage === 'spacefaring' ? 'stable' : 'rising';
}

/** Values an old save could not contain (marked -1 by its migration) start at their equilibrium. */
function settleUnknowns(civ: CivState): void {
  if (civ.society.urbanisation >= 0 && civ.resources.foodReserve >= 0) return;
  const unknownCities = civ.society.urbanisation < 0;
  const unknownStores = civ.resources.foodReserve < 0;
  if (unknownCities) civ.society.urbanisation = 0.05;
  if (unknownStores) civ.resources.foodReserve = 0;
  invalidateStats(civ);
  for (let i = 0; i < 40; i++) {
    const c = evaluate(civ);
    if (unknownCities) civ.society.urbanisation = c.targets.urbanisation;
    if (unknownStores) civ.resources.foodReserve = c.reserveFlow >= 0 ? c.reserveCapacity : 0;
  }
}

export function deserialize(text: string): GameState {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('Invalid save: the file is not valid JSON.');
  }
  if (!isObject(raw)) bad('the top level must be an object');
  const state = raw as Json;
  let version = state.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) bad('missing or malformed version number');
  if ((version as number) > STATE_VERSION) {
    throw new Error(`This save was written by a newer version of the game (save version ${version}, supported up to ${STATE_VERSION}).`);
  }
  while ((version as number) < STATE_VERSION) {
    const migrate = MIGRATIONS[version as number];
    if (!migrate) bad(`no migration from save version ${version}`);
    migrate(state);
    version = (version as number) + 1;
    state.version = version;
  }
  validate(state);
  const game = state as unknown as GameState;
  for (const civ of Object.values(game.civs) as CivState[]) {
    settleUnknowns(civ);
    // Derived values are caches: rebuild them from the authoritative state.
    refreshDerived(civ);
  }
  if ((state.geo as unknown) === GEO_PENDING) {
    const player = game.player.civId ? game.civs[game.player.civId] : undefined;
    game.geo = player ? createGeo(game, player) : null;
  }
  if ((state.life as unknown) === LIFE_PENDING) game.life = createLife(game);
  if ((state.space as unknown) === SPACE_PENDING) game.space = createSpace(game);
  // Saves written before the lifetime mission counters existed: rebuilt from the missions they still hold.
  else if (!isObject(game.space.experience)) game.space.experience = experienceOfMissions(game.space.missions);
  if ((state.galaxy as unknown) === GALAXY_PENDING) game.galaxy = createGalaxy(game);
  return game;
}
