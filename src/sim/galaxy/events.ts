/**
 * Large-scale events (Phase 7). Natural ones (GALACTIC_EVENT_DEFS with `ratePerKyr` > 0) are drawn on the galaxy grid
 * from its own stream: one draw per tick for "anything observed now" at the summed rate (p = 1 − e^(−rate dt)), a second
 * picks the kind — so results do not depend on how `advance` is called. Each is stored when observed, with
 * `observedAge` = the tick (its light arrives now; it happened `distanceLy` years earlier) and applies its effects ×
 * magnitude for `durationYears`. State-driven ones (a known civilization collapses, a species on a well-known world
 * becomes intelligent, two alien frontiers meet) are stored when they happen at their source and announced when their
 * light reaches Sol ('incoming' until then).
 *
 *   supernova  distance d = 1,500 ly × u^0.4 (more volume farther out); magnitude (50 ly / d)² — harmful only within a few
 *              dozen light-years; every one is a laboratory: research worth half a year of output
 *   GRB        a beam pointed at us from 2,000–20,000 ly; magnitude 0.5 × (6,000 ly / d)², at most 2
 *   rogue planet / interstellar object / signal wave: magnitude 0.3–1.5 / 1 / 1; need telescopes (or SETI for signals)
 */
import { CE_EPOCH_AGE } from '../types';
import type { AlienCivState, CivState, GalacticEventKind, GalacticEventState, GameEvent, GameState, SystemId, Years } from '../types';
import * as rngLib from '../../core/rng';
import * as galaxyData from '../data/galaxy';
import { emit } from '../systems/events';
import { stepResearch } from '../systems/research';
import { effectTexts } from '../stats/effects';
import { civStats } from '../stats/modifiers';
import { getBody, getSystem } from '../universe';
import { knowledgeLevel } from '../planetary/knowledge';
import { civDiscovered } from '../life/detect';
import { offsetOf as catalogOffset } from './catalog';
import { distanceBetween } from './drive';
import { alienDistance, fmtLy, fmtYears, isAlive, playerOf, temperamentOf } from './common';
import { abandonTerritory, designation } from './territory';

const { nextFloat } = rngLib;
const { GALACTIC_EVENT_DEFS, findGalacticEvent } = galaxyData;

/** Stored events kept (newest last); old past ones are dropped first. */
export const MAX_EVENTS = 60;
const NATURAL = GALACTIC_EVENT_DEFS.filter((d) => d.ratePerKyr > 0);
const NATURAL_RATE = NATURAL.reduce((s, d) => s + d.ratePerKyr, 0);

function observable(state: GameState, civ: CivState, kind: GalacticEventKind): boolean {
  if (kind === 'supernova' || kind === 'gamma-ray-burst') return true;
  if (kind === 'signal-wave') return civ.research.completed.includes('seti');
  return civStats(civ).observeDetectLy > 0;
}

function randomDir(u: number, v: number): [number, number, number] {
  const z = 2 * u - 1, r = Math.sqrt(1 - z * z), th = 2 * Math.PI * v;
  return [r * Math.cos(th), z * 0.2, r * Math.sin(th)];
}

function store(state: GameState, e: Omit<GalacticEventState, 'id'>): GalacticEventState {
  const ev: GalacticEventState = { id: state.galaxy.nextEventId++, ...e };
  const list = state.galaxy.events;
  list.push(ev);
  if (list.length > MAX_EVENTS) {
    let drop = list.length - MAX_EVENTS;
    state.galaxy.events = list.filter((x) => !(drop > 0 && x.applied && (x.effectUntil === null || x.effectUntil <= state.age) && x.observedAge < state.age - 100 && drop-- > 0));
  }
  return ev;
}

/** One natural-event draw for the tick ending at `age` (dt years). */
export function drawNatural(state: GameState, civ: CivState, age: Years, dt: number, out: GameEvent[]): boolean {
  const rng = state.galaxy.rng;
  if (nextFloat(rng) >= 1 - Math.exp(-NATURAL_RATE * dt / 1000)) return false;
  let pick = nextFloat(rng) * NATURAL_RATE;
  let def = NATURAL[NATURAL.length - 1];
  for (const d of NATURAL) { if (pick < d.ratePerKyr) { def = d; break; } pick -= d.ratePerKyr; }
  const u = nextFloat(rng), v = nextFloat(rng), w = nextFloat(rng);
  if (!observable(state, civ, def.kind)) return false;
  let d: number, magnitude: number;
  switch (def.kind) {
    case 'supernova': d = 1500 * Math.pow(Math.max(1e-6, u), 0.4); magnitude = Math.min(4, (50 / d) ** 2); break;
    case 'gamma-ray-burst': d = 2000 + 18000 * u; magnitude = Math.min(2, 0.5 * (6000 / d) ** 2); break;
    case 'rogue-planet': d = 0.05 + 0.5 * u; magnitude = 0.3 + 1.2 * (1 - u); break;
    case 'interstellar-object': d = 0; magnitude = 1; break;
    default: d = 2000 + 28000 * u; magnitude = 1; break;
  }
  const dir = randomDir(v, w);
  const ev = store(state, {
    kind: def.kind, age: age - d, observedAge: age, effectFrom: def.durationYears > 0 ? age : null, effectUntil: def.durationYears > 0 ? age + def.durationYears : null,
    systemId: null, centerLy: [dir[0] * d, dir[1] * d, dir[2] * d], distanceLy: d, magnitude, civIds: [], applied: false,
  });
  announce(state, civ, ev, out);
  return def.durationYears > 0 && def.effects.length > 0;
}

/** Instant consequences + the GameEvent of an observed event (once). */
function announce(state: GameState, civ: CivState | null, ev: GalacticEventState, out: GameEvent[]): void {
  if (ev.applied) return;
  ev.applied = true;
  // State-driven events about civilizations the player did not know of are kept silently (see isNews).
  if (!isNews(ev)) return;
  const def = findGalacticEvent(ev.kind)!;
  const sciYears = SCIENCE_YEARS[ev.kind] ?? 0;
  if (civ && sciYears > 0 && civ.derived.researchRate > 0) stepResearch(state, civ, civ.derived.researchRate * sciYears, out);
  const consequences = consequencesOf(state, ev);
  const v = titleOf(state, ev);
  emit(state, out, {
    kind: 'galaxy', severity: ev.kind === 'interstellar-object' ? 'notable' : 'major', icon: def.icon, title: v.title, text: v.explanation, consequences,
    ref: { galacticEventId: ev.id, ...(ev.systemId ? { systemId: ev.systemId } : {}), ...(ev.civIds[0] ? { alienCivId: ev.civIds[0] } : {}) },
  });
}

/** Whether the player hears of an event (state-driven ones about unknown civilizations are stored with magnitude 0). */
export const isNews = (ev: GalacticEventState): boolean => ev.magnitude > 0 || (ev.kind !== 'civ-collapse' && ev.kind !== 'civs-contact');

/** Years of research output an observed event is worth to science. */
const SCIENCE_YEARS: Partial<Record<GalacticEventKind, number>> = { supernova: 0.5, 'gamma-ray-burst': 0.5, 'interstellar-object': 0.2, 'signal-wave': 1 };

/** What an event did (generated from the rules of its kind and what it changed). */
export function consequencesOf(state: GameState, ev: GalacticEventState): string[] {
  const def = findGalacticEvent(ev.kind);
  if (!def) return [];
  const out: string[] = [];
  const sci = SCIENCE_YEARS[ev.kind];
  if (sci) out.push(`Research worth ${fmtYears(sci)} of output from studying it`);
  if (ev.effectUntil !== null && def.effects.length) {
    const scaled = scaledEffects(ev);
    out.push(scaled.length ? `For ${fmtYears(def.durationYears)}: ${effectTexts(scaled).join(', ')}` : 'Too far away to affect us');
  }
  const c = ev.civIds[0] ? state.life.civs[ev.civIds[0]] : undefined;
  if (ev.kind === 'civ-collapse' && c) {
    const m = c.milestones.find((x) => Math.abs(x.age - ev.age) < 1e-6);
    if (m?.kind === 'collapse') out.push('Half of their frontier systems are abandoned', 'Border tension with them eases');
    else out.push('Their frontier falls silent', 'Every treaty with them lapses');
  }
  if (ev.kind === 'civs-contact') out.push('Knowledge flows from the more advanced to the other', 'An aggressive side shakes the weaker one');
  if (ev.kind === 'new-intelligence') out.push('One day they may become a civilization we can talk to');
  return out;
}

/** Effects of an event while active, scaled by its magnitude (tiny ones dropped). */
export function scaledEffects(ev: GalacticEventState): { stat: string; op: 'add' | 'mul'; value: number }[] {
  const def = findGalacticEvent(ev.kind);
  if (!def) return [];
  return def.effects.map((e) => ({ stat: e.stat, op: e.op, value: e.value * ev.magnitude })).filter((e) => Math.abs(e.value) >= 1e-4) as { stat: string; op: 'add' | 'mul'; value: number }[];
}

export function titleOf(state: GameState, ev: GalacticEventState): { title: string; explanation: string } {
  const def = findGalacticEvent(ev.kind)!;
  const civName = (id: string | undefined) => { const c = id ? state.life.civs[id] : undefined; return c ? designation(state, c) : 'an alien civilization'; };
  switch (ev.kind) {
    case 'supernova':
      return { title: `A supernova ${fmtLy(ev.distanceLy)} away`, explanation: `A new star outshines the planets: a massive star exploded ${fmtYears(ev.distanceLy)} ago. ${ev.magnitude > 0.05 ? 'It is close enough for its radiation to thin the ozone layer.' : 'It is too far to harm us; astronomers study it night after night.'}` };
    case 'gamma-ray-burst':
      return { title: 'A gamma-ray burst strikes the system', explanation: `A collapsing star ${fmtLy(ev.distanceLy)} away aimed its beam at us. For seconds the sky glowed; the ozone layer will take decades to recover.` };
    case 'rogue-planet':
      return { title: 'A rogue planet passes the outer system', explanation: `A planet without a star drifts through the comet cloud ${fmtLy(ev.distanceLy)} out. Comets loosened by it will fall inward for centuries.` };
    case 'interstellar-object':
      return { title: 'An object from another star', explanation: 'A body on a hyperbolic path crosses the inner system: material from another planetary system to study at close range.' };
    case 'signal-wave':
      return { title: 'A wave of alien signals', explanation: `Deliberate transmissions from ${fmtLy(ev.distanceLy)} away sweep past Sol — ${sentWhen(ev)}. Decoding them will occupy generations.` };
    case 'civ-collapse':
      return { title: `The ${civName(ev.civIds[0])} collapses`, explanation: `Light from ${ev.systemId ? getSystem(state.seed, ev.systemId).name : 'their system'} shows the ${civName(ev.civIds[0])} falling apart ${fmtYears(ev.observedAge - ev.age)} ago.` };
    case 'new-intelligence':
      return { title: `Intelligence arises on ${ev.systemId ? getBody(state.seed, state.life.civs[ev.civIds[0]]?.homeBodyId ?? ev.systemId).name : 'a known world'}`, explanation: 'Surface mapping shows tool use and fire on a world we know well: a new intelligent species.' };
    case 'civs-contact':
      return { title: `The ${civName(ev.civIds[0])} and the ${civName(ev.civIds[1])} meet`, explanation: `Their frontiers touched ${fmtYears(ev.observedAge - ev.age)} before the news reached us: two civilizations establish contact.` };
  }
  return { title: def.name, explanation: def.description };
}

/** When a signal was sent, against human history (writing began about 3200 BCE). */
function sentWhen(ev: GalacticEventState): string {
  const sent = ev.observedAge - ev.distanceLy;
  if (sent < WRITING_AGE) return `sent ${fmtYears(ev.distanceLy)} ago, before our species had writing`;
  return `sent ${fmtYears(ev.distanceLy)} ago, in the ${formatYear(sent)}`;
}
const WRITING_AGE = CE_EPOCH_AGE - 3200;
const formatYear = (age: Years): string => { const y = Math.round(age - CE_EPOCH_AGE); return y <= 0 ? `${1 - y} BCE`.replace(/^(\d+) BCE$/, 'year $1 BCE') : `year ${y}`; };

/** Announces stored events whose light reaches Sol by `age`. */
export function announceDue(state: GameState, civ: CivState | null, age: Years, out: GameEvent[]): boolean {
  let effects = false;
  for (const ev of state.galaxy.events) {
    if (ev.applied || ev.observedAge > age + 1e-9) continue;
    announce(state, civ, ev, out);
    if (ev.effectUntil !== null) effects = true;
  }
  return effects;
}

/* ------------------------------------------------------------------ state-driven events */

const hasEvent = (state: GameState, kind: GalacticEventKind, civId: string, age?: Years): boolean =>
  state.galaxy.events.some((e) => e.kind === kind && e.civIds.includes(civId) && (age === undefined || Math.abs(e.age - age) < 1e-6));

/**
 * A known civilization collapses, dies out or emigrates: stored when it happens (age of the milestone), announced when its
 * light arrives. Consequences at the source: its frontier is given up (extinction / emigration) or halved (collapse).
 */
export function checkCollapses(state: GameState, age: Years): void {
  for (const id in state.galaxy.territories) checkCiv(state, state.life.civs[id], age);
  for (const id in state.galaxy.relations) if (!state.galaxy.territories[id]) checkCiv(state, state.life.civs[id], age);
}

function checkCiv(state: GameState, c: AlienCivState | undefined, age: Years): void {
  if (!c) return;
  const last = c.milestones[c.milestones.length - 1];
  if (!last || (last.kind !== 'collapse' && last.kind !== 'extinction' && last.kind !== 'emigration') || last.age < age - 50) return;
  if (hasEvent(state, 'civ-collapse', c.id, last.age)) return;
  const d = alienDistance(state, c);
  const t = state.galaxy.territories[c.id];
  if (t) {
    if (last.kind === 'collapse') {
      const keep = Math.floor(t.systems.length / 2);
      if (t.systems.length > keep) t.lost.push(...t.systems.splice(keep));
      t.radiusLy = t.systems.reduce((m, id) => Math.max(m, distanceBetween(state.seed, c.systemId, id)), 0);
    } else if (t.systems.length) abandonTerritory(t);
  }
  const rel = state.galaxy.relations[c.id];
  // Only civilizations the player knows of are news (magnitude 1); others are stored silently (0) so this runs once.
  store(state, {
    kind: 'civ-collapse', age: last.age, observedAge: last.age + d, effectFrom: null, effectUntil: null, systemId: c.systemId,
    centerLy: offsetOf(state, c.systemId), distanceLy: d, magnitude: civDiscovered(state, c.id) || rel ? 1 : 0, civIds: [c.id], applied: false,
  });
}

/** New intelligence on a world the player has explored (knowledge 3): stored at emergence, seen after the light delay. */
export function checkEmergence(state: GameState, age: Years): void {
  for (const id in state.life.civs) {
    const c = state.life.civs[id];
    if (c.emergedAt <= state.startAge || c.emergedAt > age || c.emergedAt < age - 10) continue;
    if (hasEvent(state, 'new-intelligence', c.id)) continue;
    if (knowledgeLevel(state, c.homeBodyId) < 3) continue;
    const d = alienDistance(state, c);
    store(state, {
      kind: 'new-intelligence', age: c.emergedAt, observedAge: c.emergedAt + d, effectFrom: null, effectUntil: null, systemId: c.systemId,
      centerLy: offsetOf(state, c.systemId), distanceLy: d, magnitude: 1, civIds: [c.id], applied: false,
    });
  }
}

/** How far scout probes range ahead of a spacefaring frontier, ly (two civilizations meet when their scouts do). */
export const SCOUT_LY = 25;

/**
 * Two alien frontiers meet (once per pair: home distance ≤ both radii + SCOUT_LY): knowledge flows from the more
 * advanced to the other (its progress +0.15), and an aggressive side shakes the weaker one (stability −0.15, which
 * raises its collapse hazard). Stored now, announced when the light reaches Sol and only if the player knows one of
 * them. `silent`: contacts that already existed when the galaxy state was created are recorded without consequences.
 */
export function checkContacts(state: GameState, age: Years, silent = false): void {
  const ids = Object.keys(state.galaxy.territories).sort();
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const a = state.life.civs[ids[i]], b = state.life.civs[ids[j]];
      if (!a || !b || !isAlive(a) || !isAlive(b)) continue;
      const ta = state.galaxy.territories[a.id], tb = state.galaxy.territories[b.id];
      const d = distanceBetween(state.seed, a.systemId, b.systemId);
      if (d > ta.radiusLy + tb.radiusLy + SCOUT_LY) continue;
      if (state.galaxy.events.some((e) => e.kind === 'civs-contact' && e.civIds.includes(a.id) && e.civIds.includes(b.id))) continue;
      const lo = a.progress + stageNum(a) >= b.progress + stageNum(b) ? b : a;
      if (!silent) {
        lo.progress = Math.min(0.99, lo.progress + 0.15);
        if (Math.max(temperamentOf(state, a).aggression, temperamentOf(state, b).aggression) > 0.6) lo.stability = Math.max(0, lo.stability - 0.15);
      }
      const known = !silent && (civDiscovered(state, a.id) || civDiscovered(state, b.id) || !!state.galaxy.relations[a.id] || !!state.galaxy.relations[b.id]);
      const da = alienDistance(state, a), db = alienDistance(state, b);
      store(state, {
        kind: 'civs-contact', age, observedAge: age + Math.min(da, db), effectFrom: null, effectUntil: null, systemId: da <= db ? a.systemId : b.systemId,
        centerLy: offsetOf(state, da <= db ? a.systemId : b.systemId), distanceLy: Math.min(da, db), magnitude: known ? 1 : 0, civIds: [a.id, b.id], applied: silent,
      });
    }
  }
}

const stageNum = (c: AlienCivState): number => ['intelligent', 'early-civ', 'industrial', 'advanced', 'spacefaring'].indexOf(c.stage);

const offsetOf = (state: GameState, id: SystemId): [number, number, number] => catalogOffset(state.seed, id) ?? [0, 0, 0];

/** Effects of the events active at `age` (scaled), for CivExt.galaxy. */
export function activeEventEffects(state: GameState, age: Years): { stat: string; op: 'add' | 'mul'; value: number }[] {
  const out: { stat: string; op: 'add' | 'mul'; value: number }[] = [];
  for (const ev of state.galaxy.events) {
    if (!ev.applied || ev.effectFrom === null || ev.effectUntil === null) continue;
    if (age < ev.effectFrom - 1e-9 || age >= ev.effectUntil - 1e-9) continue;
    out.push(...scaledEffects(ev));
  }
  return out;
}

export { playerOf };
