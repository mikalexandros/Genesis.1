/**
 * What the player knows about each body (KNOWLEDGE RULE in types.ts). Effective level =
 * max(stored BodyState.knowledge, level derived from observation reach); the home system is known
 * only through what is stored (naked eye, `reveals` technologies), other systems through reach.
 * Nothing new is stored.
 */
import { civStats } from '../stats/modifiers';
import { TECHS } from '../data/techs';
import type { StatId } from '../data/stats';
import type { BodyDescriptor, BodyId, GameState, KnowledgeLevel, KnowledgeView, ObservationView, SystemId, TechId } from '../types';
import { getBody, getSystem } from '../universe';

export const KNOWLEDGE_LABELS = ['Unknown', 'Detected', 'Surveyed', 'Explored'] as const;

/** What each level adds (the knowledge table of types.ts). */
const KNOWN_AT: readonly string[][] = [
  [],
  ['Existence and orbit', 'Size', 'Insolation'],
  ['Class', 'Mass and gravity', 'Atmosphere', 'Temperatures and climate', 'Water and ice cover', 'Magnetic field and radiation', 'Rotation and tilt', 'Remotely visible hazards'],
  ['Biomes', 'Resources', 'All hazards', 'Geology and volcanism', 'Native life', 'Biosphere potential'],
];

const REACH_STATS: readonly StatId[] = ['observeDetectLy', 'observeSurveyLy', 'observeExploreLy'];
const REACH_NAMES = ['detection', 'survey', 'surface-mapping'];

export interface Reach { detectLy: number; surveyLy: number; exploreLy: number }

function playerCiv(state: GameState) {
  return (state.player.civId && state.civs[state.player.civId]) || null;
}

export function observationReach(state: GameState): Reach {
  const civ = playerCiv(state);
  if (!civ) return { detectLy: 0, surveyLy: 0, exploreLy: 0 };
  const s = civStats(civ);
  return { detectLy: s.observeDetectLy, surveyLy: s.observeSurveyLy, exploreLy: s.observeExploreLy };
}

/**
 * Changes of stored knowledge per state object (a cache key for derived caches such as life detection's context; a
 * fresh or loaded state starts at 0 and its caches are built fresh, so continuing a loaded game is unaffected).
 */
const KNOWLEDGE_REV = new WeakMap<object, number>();
export const knowledgeRevision = (state: GameState): number => KNOWLEDGE_REV.get(state.bodies) ?? 0;
export function bumpKnowledgeRevision(state: GameState): void {
  KNOWLEDGE_REV.set(state.bodies, knowledgeRevision(state) + 1);
}

const DIST = new Map<string, number>();
/** Light-years between two systems (cached). */
export function systemDistanceLy(seed: string, a: SystemId, b: SystemId): number {
  if (a === b) return 0;
  const key = `${seed}|${a}|${b}`;
  let d = DIST.get(key);
  if (d === undefined) {
    const pa = getSystem(seed, a).positionLy, pb = getSystem(seed, b).positionLy;
    d = Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]);
    if (DIST.size > 20_000) DIST.clear();
    DIST.set(key, d);
  }
  return d;
}

/** Small bodies (moons, dwarfs) cannot be detected across interstellar distances: they appear when surveyed. */
const isSmall = (b: BodyDescriptor) => b.kind !== 'planet' || b.radiusKm < 2000;

function reachLevel(reach: Reach, d: number, small: boolean): KnowledgeLevel {
  const lvl: KnowledgeLevel = d <= reach.exploreLy ? 3 : d <= reach.surveyLy ? 2 : d <= reach.detectLy ? 1 : 0;
  return lvl === 1 && small ? 0 : lvl;
}

const REVEALED = new WeakMap<object, { count: number; level: KnowledgeLevel }>();
function revealedInHomeSystem(state: GameState): KnowledgeLevel {
  const civ = playerCiv(state);
  if (!civ) return 0;
  const done = civ.research.completed;
  const hit = REVEALED.get(civ);
  if (hit && hit.count === done.length) return hit.level;
  let level: KnowledgeLevel = 0;
  for (const id of done) {
    const t = TECH_BY_ID.get(id);
    if (t?.reveals && t.reveals.bodies === 'system' && t.reveals.level > level) level = t.reveals.level;
  }
  REVEALED.set(civ, { count: done.length, level });
  return level;
}
const TECH_BY_ID = new Map(TECHS.map((t) => [t.id, t]));

interface Resolved { level: KnowledgeLevel; source: KnowledgeView['source']; body: BodyDescriptor; distanceLy: number }

function resolve(state: GameState, id: BodyId): Resolved {
  const body = getBody(state.seed, id);
  if (id === state.player.homeBodyId) return { level: 3, source: 'home', body, distanceLy: 0 };
  let stored = (state.bodies[id]?.knowledge ?? 0) as KnowledgeLevel;
  const sysId = id.split(':')[0];
  if (sysId === state.player.homeSystemId) {
    // Bodies added to the home system after a save was made still get what its researched technologies revealed.
    stored = Math.max(stored, revealedInHomeSystem(state)) as KnowledgeLevel;
    return { level: stored, source: stored > 0 ? 'stored' : 'none', body, distanceLy: 0 };
  }
  const d = systemDistanceLy(state.seed, state.player.homeSystemId, sysId);
  const fromReach = reachLevel(observationReach(state), d, isSmall(body));
  const level = Math.max(stored, fromReach) as KnowledgeLevel;
  return { level, source: level === 0 ? 'none' : fromReach > stored ? 'observation' : 'stored', body, distanceLy: d };
}

export function knowledgeLevel(state: GameState, id: BodyId): KnowledgeLevel {
  return resolve(state, id).level;
}

/**
 * Whether a body's size is measured. Detection from another system (transits, wobbles) gives it;
 * in the home system, naked-eye planets (stored level 1) are points of light until a technology
 * reveals the system (telescopes).
 */
export function sizeKnown(state: GameState, id: BodyId): boolean {
  const r = resolve(state, id);
  if (r.level >= 2 || r.source === 'home') return true;
  if (r.level < 1) return false;
  return id.split(':')[0] !== state.player.homeSystemId || revealedInHomeSystem(state) >= 1;
}

function knownList(level: KnowledgeLevel, size = true): string[] {
  const out: string[] = [];
  for (let l = 1; l <= level; l++) out.push(...KNOWN_AT[l]);
  return size ? out : out.filter((x) => x !== 'Size');
}

function completedSet(state: GameState): Set<TechId> {
  return new Set(playerCiv(state)?.research.completed ?? []);
}

/** Next level by observation reach: the unresearched technologies that would extend it far enough. */
function nextByReach(state: GameState, level: KnowledgeLevel, d: number, small: boolean): KnowledgeView['next'] {
  if (level >= 3) return null;
  const target = (level + 1) as KnowledgeLevel;
  const statIndex = small && level === 0 ? 1 : level;
  const stat = REACH_STATS[statIndex];
  const reach = observationReach(state);
  const current = [reach.detectLy, reach.surveyLy, reach.exploreLy][statIndex];
  const done = completedSet(state);
  const techIds: TechId[] = [];
  let sum = current;
  for (const t of TECHS) {
    if (sum >= d) break;
    if (done.has(t.id)) continue;
    const v = t.effects.reduce((s, e) => s + (e.stat === stat && e.op === 'add' ? e.value : 0), 0);
    if (v > 0) { techIds.push(t.id); sum += v; }
  }
  if (sum < d || techIds.length === 0) return null;
  return {
    level: target, label: KNOWLEDGE_LABELS[target], techIds,
    text: `Needs ${REACH_NAMES[statIndex]} reach of ${fmtLy(d)} (now ${fmtLy(current)}).`,
  };
}

/** Next level in the home system: the first unresearched technology that reveals it. */
function nextByReveal(state: GameState, level: KnowledgeLevel, id: BodyId): KnowledgeView['next'] {
  if (level >= 3) return null;
  const done = completedSet(state);
  for (const t of TECHS) {
    if (done.has(t.id) || !t.reveals || t.reveals.level <= level) continue;
    if (t.reveals.bodies !== 'system' && !t.reveals.bodies.includes(id)) continue;
    const target = t.reveals.level as KnowledgeLevel;
    return { level: target, label: KNOWLEDGE_LABELS[target], techIds: [t.id], text: `Revealed by ${t.name}.` };
  }
  return null;
}

const fmtLy = (x: number) => `${x >= 100 ? Math.round(x) : Math.round(x * 10) / 10} ly`;

export function bodyKnowledgeView(state: GameState, id: BodyId): KnowledgeView {
  const r = resolve(state, id);
  const sysId = id.split(':')[0];
  const next = r.source === 'home' ? null
    : sysId === state.player.homeSystemId ? nextByReveal(state, r.level, id)
      : nextByReach(state, r.level, r.distanceLy, isSmall(r.body));
  return { level: r.level, label: KNOWLEDGE_LABELS[r.level], source: r.source, known: knownList(r.level, sizeKnown(state, id)), next };
}

export function systemKnowledgeView(state: GameState, id: SystemId): KnowledgeView {
  const sys = getSystem(state.seed, id);
  let best: KnowledgeLevel = 0;
  let source: KnowledgeView['source'] = 'none';
  for (const b of sys.bodies) {
    const r = resolve(state, b.id);
    if (r.level > best || (r.level === best && r.source === 'home')) { best = r.level; source = r.source; }
  }
  if (id === state.player.homeSystemId) source = 'home';
  const next = id === state.player.homeSystemId
    ? (sys.bodies.length ? nextByReveal(state, best, sys.bodies[0].id) : null)
    : nextByReach(state, best, systemDistanceLy(state.seed, state.player.homeSystemId, id), false);
  return { level: best, label: KNOWLEDGE_LABELS[best], source, known: knownList(best), next };
}

export function observationView(state: GameState): ObservationView {
  const reach = observationReach(state);
  const sources: ObservationView['sources'] = [];
  const done = completedSet(state);
  for (const t of TECHS) {
    if (!done.has(t.id)) continue;
    const v = (stat: StatId) => t.effects.reduce((s, e) => s + (e.stat === stat && e.op === 'add' ? e.value : 0), 0);
    const row = { techId: t.id, name: t.name, detectLy: v('observeDetectLy'), surveyLy: v('observeSurveyLy'), exploreLy: v('observeExploreLy') };
    if (row.detectLy || row.surveyLy || row.exploreLy) sources.push(row);
  }
  return { ...reach, sources };
}
