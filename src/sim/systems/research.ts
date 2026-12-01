/** Research: point flow, selection, discovery, era advance and what a discovery unlocks. */
import type { CivState, GameEvent, GameState, TechId } from '../types';
import * as erasData from '../data/eras';
import { TECHS, findTech, techsRequiring, type TechSpec } from '../data/techs';
import { UPGRADES } from '../data/upgrades';
import { effectTexts } from '../stats/effects';
import { getSystem } from '../universe';
import { emit } from './events';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
const { ERAS, eraById } = erasData;

/** Set view of a completed list, rebuilt whenever the list changes length (it only grows in play). */
const COMPLETED = new WeakMap<readonly TechId[], { n: number; set: Set<TechId> }>();

function completedSet(civ: CivState): Set<TechId> {
  const list = civ.research.completed;
  let hit = COMPLETED.get(list);
  if (!hit || hit.n !== list.length) {
    hit = { n: list.length, set: new Set(list) };
    COMPLETED.set(list, hit);
  }
  return hit.set;
}

export function isCompleted(civ: CivState, id: TechId): boolean {
  return completedSet(civ).has(id);
}

export function missingPrerequisites(civ: CivState, tech: TechSpec): TechId[] {
  const done = completedSet(civ);
  return tech.requires.filter((id) => !done.has(id));
}

export function isAvailable(civ: CivState, tech: TechSpec): boolean {
  return availableIn(completedSet(civ), tech);
}

function availableIn(done: Set<TechId>, tech: TechSpec): boolean {
  if (done.has(tech.id)) return false;
  for (const id of tech.requires) if (!done.has(id)) return false;
  return true;
}

/** Why a list of technologies cannot be the research queue, or null when it can. */
export function queueProblem(civ: CivState, queue: readonly TechId[]): string | null {
  const seen = new Set<TechId>();
  for (const id of queue) {
    const tech = findTech(id);
    if (!tech) return `Unknown technology "${id}".`;
    if (civ.research.completed.includes(id)) return `${tech.name} has already been discovered.`;
    if (seen.has(id)) return `${tech.name} is queued twice.`;
    seen.add(id);
  }
  return null;
}

/** Undiscovered technologies that must be researched before `tech` can be, in catalog order. */
export function missingAncestors(civ: CivState, tech: TechSpec): TechSpec[] {
  const found = new Set<TechId>();
  const visit = (t: TechSpec): void => {
    for (const id of t.requires) {
      if (found.has(id) || isCompleted(civ, id)) continue;
      const parent = findTech(id);
      if (!parent) continue;
      found.add(id);
      visit(parent);
    }
  };
  visit(tech);
  return TECHS.filter((t) => found.has(t.id));
}

const KNOWLEDGE_WORD = ['unknown', 'detected', 'surveyed', 'explored'] as const;

/** What completing a technology unlocks — derived from the catalogs, never hand-written. */
export function techUnlocks(tech: TechSpec): string[] {
  let hit = UNLOCKS.get(tech);
  if (!hit) { hit = unlocksOf(tech); UNLOCKS.set(tech, hit); }
  return hit.slice();
}
/** The catalogs are immutable: the texts are computed once per technology. */
const UNLOCKS = new WeakMap<TechSpec, string[]>();

function unlocksOf(tech: TechSpec): string[] {
  const out: string[] = [];
  if (tech.advancesEra) out.push(`Begins the ${eraById(tech.advancesEra).name}`);
  for (const spec of UPGRADES) {
    if (spec.requiresTech === tech.id) out.push(`Unlocks development: ${spec.name}`);
    for (const gate of spec.gates ?? []) {
      if (gate.tech === tech.id) out.push(`Allows ${spec.name} beyond level ${gate.level - 1}`);
    }
  }
  if (tech.reveals) {
    const what = tech.reveals.bodies === 'system' ? 'The worlds of the home system' : 'Selected worlds';
    out.push(`${what} become ${KNOWLEDGE_WORD[tech.reveals.level]}`);
  }
  const leads = techsRequiring(tech.id);
  if (leads.length) out.push(`Leads to: ${leads.map((t) => t.name).join(', ')}`);
  return out;
}

/** Upgrade lines whose level cap is higher in era `to` than in era `from`. */
export function linesRaisedByEra(fromIndex: number, toIndex: number): string[] {
  return UPGRADES.filter((u) => u.caps[toIndex] > u.caps[fromIndex]).map((u) => u.name);
}

export function applyReveals(state: GameState, tech: TechSpec, civ?: CivState): void {
  if (!tech.reveals) return;
  // 'system' = the researching civilization's own home system (in multiplayer each player civ has its own; singleplayer
  // keeps the player's home system).
  const homeSystem = state.multiplayer && civ?.homeBodyId ? civ.homeBodyId.split(':')[0] : state.player.homeSystemId;
  const ids = tech.reveals.bodies === 'system'
    ? getSystem(state.seed, homeSystem).bodies.map((b) => b.id)
    : tech.reveals.bodies;
  for (const id of ids) {
    const body = (state.bodies[id] ??= { knowledge: 0 });
    if (body.knowledge < tech.reveals.level) body.knowledge = tech.reveals.level;
  }
}

export function completeTech(state: GameState, civ: CivState, tech: TechSpec, out: GameEvent[]): void {
  const research = civ.research;
  research.completed.push(tech.id);
  delete research.progress[tech.id];
  if (research.activeId === tech.id) research.activeId = null;
  if (research.queue.includes(tech.id)) research.queue = research.queue.filter((id) => id !== tech.id);
  applyReveals(state, tech, civ);

  const from = eraById(civ.era);
  const to = tech.advancesEra ? eraById(tech.advancesEra) : null;
  const advances = to !== null && to.index > from.index;
  const ref = { civId: civ.id, techId: tech.id };
  emit(state, out, {
    kind: 'tech', severity: tech.major && !advances ? 'major' : 'notable', icon: tech.icon,
    title: tech.name,
    text: tech.discoveryText ?? tech.description,
    consequences: [...effectTexts(tech.effects), ...techUnlocks(tech)],
    ref,
  });
  if (advances && to) {
    civ.era = to.id;
    const raised = linesRaisedByEra(from.index, to.index);
    const consequences = [`Discovery of ${tech.name}: ${effectTexts(tech.effects).join(', ')}`];
    if (raised.length) consequences.push(`Higher development levels: ${raised.join(', ')}`);
    if (to.paceYears !== from.paceYears) consequences.push(`The pace of history changes from ${from.paceYears} to ${to.paceYears} years`);
    emit(state, out, {
      kind: 'era', severity: 'major', icon: 'clock',
      title: `The ${to.name} begins`,
      text: `${tech.discoveryText ?? tech.description} ${to.description}`,
      consequences,
      ref,
    });
  }
}

/** Pick what to research when nothing is selected: the queue first (and whatever its head still needs), then the earliest available discovery. */
function autoSelect(state: GameState, civ: CivState, out: GameEvent[]): TechSpec | null {
  const research = civ.research;
  while (research.queue.length) {
    const head = findTech(research.queue[0]);
    if (!head || isCompleted(civ, head.id)) {
      research.queue.shift();
      continue;
    }
    if (isAvailable(civ, head)) {
      research.queue.shift();
      research.activeId = head.id;
      return head;
    }
    // The head of the queue is still locked: work through what it needs, earliest first.
    const step = missingAncestors(civ, head).find((t) => isAvailable(civ, t));
    if (!step) {
      research.queue.shift();
      continue;
    }
    research.activeId = step.id;
    return step;
  }
  const done = completedSet(civ);
  const next = TECHS.find((t) => availableIn(done, t));
  if (!next) return null;
  research.activeId = next.id;
  emit(state, out, {
    kind: 'tech', severity: 'info', icon: 'research',
    title: `Research begins: ${next.name}`,
    text: `With no project chosen, ${civ.name}'s scholars turn to ${next.name}.`,
    ref: { civId: civ.id, techId: next.id },
  });
  return next;
}

/** Feed research points into the active technology; leftovers carry into the next one. (Small negative amounts are integration corrections.) */
export function stepResearch(state: GameState, civ: CivState, points: number, out: GameEvent[]): void {
  const research = civ.research;
  if (research.completed.length >= TECHS.length) return;
  let left = Number.isFinite(points) ? points : 0;
  for (let guard = 0; guard <= TECHS.length; guard++) {
    let tech = research.activeId ? findTech(research.activeId) ?? null : null;
    if (!tech || !isAvailable(civ, tech)) {
      research.activeId = null;
      tech = autoSelect(state, civ, out);
    }
    if (!tech) return;
    const have = (research.progress[tech.id] ?? 0) + left;
    if (have < tech.cost) {
      research.progress[tech.id] = Math.max(0, have);
      return;
    }
    left = have - tech.cost;
    completeTech(state, civ, tech, out);
  }
}

/** Era a civilization is in, given its completed technologies. */
export function eraFromTechs(completed: readonly TechId[]): string {
  let index = 0;
  for (const id of completed) {
    const era = findTech(id)?.advancesEra;
    if (era) index = Math.max(index, eraById(era).index);
  }
  return ERAS[index].id;
}
