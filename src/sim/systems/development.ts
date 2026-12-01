/** Upgrade lines: level caps, costs, development times, upkeep and completion. */
import type { CivState, GameEvent, GameState, TechId } from '../types';
import * as erasData from '../data/eras';
import { findTech } from '../data/techs';
import { BUILD_GROWTH_PER_LEVEL, COST_GROWTH_PER_LEVEL, UPGRADES, type UpgradeSpec } from '../data/upgrades';
import { effectTexts } from '../stats/effects';
import { invalidateStats } from '../stats/modifiers';
import { formatMoney } from '../../core/format';
import { emit } from './events';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
const { ERAS, eraById } = erasData;

/** Completion times closer than this to the clock count as reached (float64 resolution at 1.4e10 years). */
export const AGE_EPSILON = 1e-5;

export function levelOf(civ: CivState, spec: UpgradeSpec): number {
  return civ.upgrades[spec.id]?.level ?? 0;
}

function hasTech(civ: CivState, id: TechId): boolean {
  return civ.research.completed.includes(id);
}

/** Highest level reachable right now, and why it is not higher. */
export function levelCap(civ: CivState, spec: UpgradeSpec): { cap: number; reason: string | null } {
  if (spec.requiresTech && !hasTech(civ, spec.requiresTech)) {
    return { cap: 0, reason: `Requires ${findTech(spec.requiresTech)?.name ?? spec.requiresTech}` };
  }
  const eraIndex = eraById(civ.era).index;
  let cap = spec.caps[Math.min(eraIndex, spec.caps.length - 1)];
  let reason: string | null = null;
  if (cap < spec.maxLevel) {
    const next = ERAS.find((e) => e.index > eraIndex && spec.caps[Math.min(e.index, spec.caps.length - 1)] > cap);
    reason = next ? `Requires the ${next.name}` : null;
  }
  for (const gate of spec.gates ?? []) {
    if (!hasTech(civ, gate.tech) && gate.level - 1 <= cap) {
      cap = gate.level - 1;
      reason = `Requires ${findTech(gate.tech)?.name ?? gate.tech}`;
    }
  }
  return { cap, reason: cap >= spec.maxLevel ? 'Maximum level reached' : reason };
}

/** Cost of the level after `level`: a share of current GDP that grows with the level. */
export function upgradeCost(civ: CivState, spec: UpgradeSpec, level: number): number {
  return spec.costShare * civ.derived.gdp * (1 + COST_GROWTH_PER_LEVEL * level);
}

export function upgradeDuration(civ: CivState, spec: UpgradeSpec, level: number): number {
  return spec.buildPaces * eraById(civ.era).paceYears * (1 + BUILD_GROWTH_PER_LEVEL * level);
}

/** Upkeep of the owned levels of one line, ¤ per year. */
export function upgradeUpkeep(civ: CivState, spec: UpgradeSpec, gdp = civ.derived.gdp): number {
  return (levelOf(civ, spec) * spec.upkeepShare * gdp) / eraById(civ.era).paceYears;
}

/** Age of the next upgrade completion, or Infinity. */
export function nextCompletionAge(civ: CivState): number {
  let next = Infinity;
  for (const spec of UPGRADES) {
    const b = civ.upgrades[spec.id]?.building;
    if (b && b.completeAge < next) next = b.completeAge;
  }
  return next;
}

/** Finish every project whose completion age has been reached. */
export function completeUpgrades(state: GameState, civ: CivState, out: GameEvent[]): void {
  for (const spec of UPGRADES) {
    const progress = civ.upgrades[spec.id];
    if (!progress?.building || progress.building.completeAge > state.age + AGE_EPSILON) continue;
    progress.building = null;
    progress.level += 1;
    invalidateStats(civ);
    emit(state, out, {
      kind: 'upgrade', severity: 'info', icon: spec.icon,
      title: `${spec.name} reaches level ${progress.level}`,
      text: `${civ.name} completes level ${progress.level} of ${spec.name}.`,
      consequences: effectTexts(spec.effects),
      ref: { civId: civ.id, upgradeId: spec.id },
    });
  }
}

/** Why the next level of a line cannot be started right now, or null when it can. */
export function startBlocker(civ: CivState, spec: UpgradeSpec): string | null {
  const level = levelOf(civ, spec);
  if (civ.upgrades[spec.id]?.building) return 'Already under development';
  if (level >= spec.maxLevel) return 'Maximum level reached';
  const { cap, reason } = levelCap(civ, spec);
  if (level >= cap) return reason ?? 'Level cap reached';
  const cost = upgradeCost(civ, spec, level);
  if (civ.treasury < cost) return `Not enough credits (needs ${formatMoney(cost)})`;
  return null;
}
