/** The civilization's private bookkeeping slot: marks, flags, cooldowns and timed conditions. */
import type { CivExt, CivState, GameState } from '../types';
import { findCondition, type ConditionSpec } from '../data/conditions';
import * as erasData from '../data/eras';
import { formatDuration } from '../../core/format';
import { effectTexts } from '../stats/effects';
import { invalidateConditions } from '../stats/modifiers';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
const { eraById } = erasData;

/** Ages closer than this count as reached (float64 resolution at 1.4e10 years). */
const AGE_EPSILON = 1e-5;

export function blankExt(): CivExt {
  return { marks: [], flags: {}, conditions: [], cooldowns: {} };
}

/** Records a one-off milestone; false when it had been recorded before. */
export function markOnce(civ: CivState, key: string): boolean {
  if (civ.ext.marks.includes(key)) return false;
  civ.ext.marks.push(key);
  return true;
}

export function hasCondition(civ: CivState, id: string): boolean {
  return civ.ext.conditions.some((c) => c.id === id);
}

/** How long a condition started now would last, in years. */
export function conditionYears(civ: CivState, spec: ConditionSpec, paces = spec.paces): number {
  return Math.max(spec.minYears ?? 0, paces * eraById(civ.era).paceYears);
}

/**
 * Starts (or restarts) a timed condition lasting `paces` era paces (default: the condition's own length), from `at`
 * (default now; grid-stepped systems pass their tick age so the result does not depend on how `advance` is sliced).
 */
export function startCondition(state: GameState, civ: CivState, id: string, paces?: number, at: number = state.age): ConditionSpec {
  const spec = findCondition(id);
  if (!spec) throw new Error(`Unknown condition "${id}".`);
  const untilAge = at + conditionYears(civ, spec, paces);
  civ.ext.conditions = civ.ext.conditions.filter((c) => c.id !== id);
  civ.ext.conditions.push({ id, startedAge: at, untilAge });
  invalidateConditions(civ);
  return spec;
}

/** Removes the conditions whose time is up and returns them. */
export function expireConditions(state: GameState, civ: CivState): ConditionSpec[] {
  const ended = civ.ext.conditions.filter((c) => c.untilAge <= state.age + AGE_EPSILON);
  if (!ended.length) return [];
  civ.ext.conditions = civ.ext.conditions.filter((c) => c.untilAge > state.age + AGE_EPSILON);
  invalidateConditions(civ);
  return ended.map((c) => findCondition(c.id)).filter((c): c is ConditionSpec => !!c);
}

/** Age of the next condition expiry, or Infinity. */
export function nextExpiryAge(civ: CivState): number {
  let next = Infinity;
  for (const c of civ.ext.conditions) if (c.untilAge < next) next = c.untilAge;
  return next;
}

export function onCooldown(state: GameState, civ: CivState, id: string): boolean {
  return (civ.ext.cooldowns[id] ?? -Infinity) > state.age;
}

export function setCooldown(state: GameState, civ: CivState, id: string, paces: number): void {
  civ.ext.cooldowns[id] = state.age + paces * eraById(civ.era).paceYears;
}

/** "Golden age for 6 years: Research output +15%, …" — straight from the condition's data. */
export function conditionText(civ: CivState, spec: ConditionSpec, paces = spec.paces): string {
  return `${spec.name} for ${formatDuration(conditionYears(civ, spec, paces))}: ${effectTexts(spec.effects).join(', ')}`;
}
