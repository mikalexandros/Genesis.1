/**
 * Historical events: famines, plagues, revolutions, golden ages, breakthroughs, collapses and
 * recoveries. Each has a cause in the state of the civilization (and, where chance is involved, a
 * seeded roll on an absolute time grid), and each changes the state: the consequences listed in
 * the event are the changes that were applied.
 */
import * as mathLib from '../../core/math';
import { formatDuration, formatMoney, formatNumber, formatPercent, formatSigned } from '../../core/format';
import * as rngLib from '../../core/rng';
import type { CivState, GameEvent, GameState } from '../types';
import * as balanceData from '../data/balance';
import * as erasData from '../data/eras';
import { findTech } from '../data/techs';
import { UPGRADES } from '../data/upgrades';
import { effectTexts } from '../stats/effects';
import { invalidateStats, type Stats } from '../stats/modifiers';
import type { Conditions } from './conditions';
import { emit } from './events';
import { conditionText, expireConditions, hasCondition, onCooldown, setCooldown, startCondition } from './ext';
import { stepResearch } from './research';

// Bindings of dependency-free modules, read once at load: under the test runner's module transform every
// access to an imported name is a getter call, which made up much of the cost of a step in tests.
const { clamp01 } = mathLib;
const { nextFloat } = rngLib;
const { EVENT_GRID_PACES } = balanceData;
const { eraById } = erasData;

export const FAMINE_ONSET = 0.04;
export const FAMINE_END = 0.01;
/** Unrest from which a revolution becomes possible. */
export const REVOLUTION_UNREST = 0.35;

/** Probability of an epidemic outbreak in one roll: disease environment × cities × poor health. */
export function plagueChance(S: Stats, civ: CivState): number {
  return Math.min(0.5, 0.12 * S.epidemic * (0.4 + 1.6 * civ.society.urbanisation) * (1.4 - civ.indices.health));
}

/** Share of the population an outbreak of this magnitude (0..1) kills. */
export function plagueMortality(S: Stats, civ: CivState, magnitude: number): number {
  return Math.min(0.35, (0.004 + 0.1 * magnitude * magnitude * magnitude) * S.epidemic * (1.3 - civ.indices.health));
}

/** Years between two rolls for a civilization. */
export function eventGridYears(civ: CivState): number {
  return eraById(civ.era).paceYears * EVENT_GRID_PACES;
}

function refOf(civ: CivState): GameEvent['ref'] {
  return { civId: civ.id, bodyId: civ.homeBodyId };
}

/* ------------------------------------------------------------------ deterministic, cause-driven */

function stepFamine(state: GameState, civ: CivState, c: Conditions, out: GameEvent[]): void {
  const flags = civ.ext.flags;
  if (!flags.famine && c.foodShortage > FAMINE_ONSET) {
    flags.famine = true;
    const lives = Math.min(0.08, 0.4 * c.foodShortage);
    const deaths = civ.population * lives;
    civ.population -= deaths;
    const unrest = clamp01(civ.society.unrest + 0.1) - civ.society.unrest;
    civ.society.unrest += unrest;
    emit(state, out, {
      kind: 'population', severity: 'notable', icon: 'agriculture', title: 'Famine',
      text: `The granaries of ${civ.name} are empty and the harvest feeds only ${formatPercent(1 - c.foodShortage, { digits: 2 })} of the people. About ${formatNumber(deaths, 'long', 2)} starve; the population will keep shrinking until food and mouths are in balance.`,
      consequences: [`Population ${formatPercent(-lives, { digits: 2 })}`, `Unrest ${formatSigned(unrest * 100, 2)} pts`],
      ref: refOf(civ),
    });
  } else if (flags.famine && c.foodShortage < FAMINE_END) {
    delete flags.famine;
    emit(state, out, {
      kind: 'population', severity: 'info', icon: 'agriculture', title: 'The famine ends',
      text: 'Food production once again covers the needs of the population, and the granaries begin to fill.',
      ref: refOf(civ),
    });
  }
}

function stepUnrest(state: GameState, civ: CivState, out: GameEvent[]): void {
  const flags = civ.ext.flags;
  if (!flags.unrest && civ.society.unrest >= REVOLUTION_UNREST) {
    flags.unrest = true;
    emit(state, out, {
      kind: 'society', severity: 'notable', icon: 'society', title: 'Widespread unrest',
      text: `Grievances in ${civ.name} have built up (unrest ${formatPercent(civ.society.unrest, { digits: 2 })}) to the point where the order of society itself is in question. A revolution is possible until they are addressed.`,
      ref: refOf(civ),
    });
  } else if (flags.unrest && civ.society.unrest <= 0.2) {
    delete flags.unrest;
    emit(state, out, {
      kind: 'society', severity: 'info', icon: 'society', title: 'Order returns',
      text: 'The unrest subsides as its causes recede.',
      ref: refOf(civ),
    });
  }
}

function stepExpiries(state: GameState, civ: CivState, out: GameEvent[]): void {
  for (const spec of expireConditions(state, civ)) {
    if (spec.id === 'golden-age') {
      setCooldown(state, civ, 'golden-age', 8);
      emit(state, out, {
        kind: 'society', severity: 'info', icon: 'society', title: 'The golden age fades',
        text: 'The exceptional confidence of the last generations gives way to ordinary times.',
        consequences: [`Ends: ${effectTexts(spec.effects).join(', ')}`],
        ref: refOf(civ),
      });
    } else if (spec.id === 'dark-age') {
      if (civ.indices.stability < 0.3) {
        // Order has not returned: the dark age drags on.
        startCondition(state, civ, 'dark-age', 1);
        continue;
      }
      const recovery = startCondition(state, civ, 'recovery');
      emit(state, out, {
        kind: 'society', severity: 'notable', icon: 'chart', title: 'Recovery',
        text: `Order has returned to ${civ.name}. Roads are repaired, schools reopen and lost crafts are relearned.`,
        consequences: [`Ends: ${effectTexts(spec.effects).join(', ')}`, conditionText(civ, recovery)],
        ref: refOf(civ),
      });
    }
  }
}

/* ------------------------------------------------------------------ seeded rolls */

function plague(state: GameState, civ: CivState, S: Stats, magnitude: number, out: GameEvent[]): void {
  const lives = plagueMortality(S, civ, magnitude);
  const deaths = civ.population * lives;
  civ.population -= deaths;
  const health = Math.min(civ.indices.health, Math.min(0.15, 3 * lives));
  civ.indices.health -= health;
  const unrest = clamp01(civ.society.unrest + 0.5 * lives) - civ.society.unrest;
  civ.society.unrest += unrest;
  const consequences = [
    `Population ${formatPercent(-lives, { digits: 2 })}`, `Health ${formatSigned(-health * 100, 2)} pts`,
  ];
  if (unrest >= 5e-4) consequences.push(`Unrest ${formatSigned(unrest * 100, 2)} pts`);
  const severe = lives >= 0.02;
  if (severe) consequences.push(conditionText(civ, startCondition(state, civ, 'plague-aftermath')));
  setCooldown(state, civ, 'plague', 2);
  emit(state, out, {
    kind: 'disaster', severity: severe ? 'notable' : 'info', icon: 'health',
    title: lives >= 0.08 ? 'Great plague' : severe ? 'Plague' : 'Epidemic',
    text: `A new disease spreads along the roads and through the crowded quarters of ${civ.name} (${formatPercent(civ.society.urbanisation, { digits: 2 })} of the people live in cities). About ${formatNumber(deaths, 'long', 2)} die.`,
    consequences,
    ref: refOf(civ),
  });
}

function revolution(state: GameState, civ: CivState, out: GameEvent[]): void {
  const lost = civ.treasury * 0.4;
  civ.treasury -= lost;
  const unrest = civ.society.unrest * 0.6;
  civ.society.unrest -= unrest;
  const order = startCondition(state, civ, 'new-order');
  setCooldown(state, civ, 'revolution', 6);
  emit(state, out, {
    kind: 'society', severity: 'major', icon: 'society', title: 'Revolution',
    text: `Years of grievance boil over in ${civ.name}. The old order falls, its treasury is plundered, and a new settlement is hammered out in the streets and assemblies.`,
    consequences: [`Treasury ${formatMoney(-lost)}`, `Unrest ${formatSigned(-unrest * 100, 2)} pts`, conditionText(civ, order)],
    ref: refOf(civ),
  });
}

function breakthrough(state: GameState, civ: CivState, out: GameEvent[]): void {
  const tech = civ.research.activeId ? findTech(civ.research.activeId) : undefined;
  if (!tech || !(civ.derived.researchRate > 0)) return;
  const pace = eraById(civ.era).paceYears;
  const points = 0.5 * pace * civ.derived.researchRate;
  emit(state, out, {
    kind: 'discovery', severity: 'info', icon: 'flask', title: `Breakthrough: ${tech.name}`,
    text: `An unexpected insight in the work on ${tech.name} saves ${civ.name}'s scholars years of effort.`,
    consequences: [`${tech.name}: ${formatNumber(points, 'short')} research pts (${formatDuration(0.5 * pace)} of work)`],
    ref: { civId: civ.id, techId: tech.id },
  });
  stepResearch(state, civ, points, out);
}

function goldenAge(state: GameState, civ: CivState, out: GameEvent[]): void {
  const spec = startCondition(state, civ, 'golden-age');
  emit(state, out, {
    kind: 'society', severity: 'notable', icon: 'quality', title: 'A golden age',
    text: `${civ.name} is exceptionally stable (${formatPercent(civ.indices.stability, { digits: 2 })}) and its people live well. Confidence turns into learning, building and trade.`,
    consequences: [conditionText(civ, spec)],
    ref: refOf(civ),
  });
}

function collapse(state: GameState, civ: CivState, magnitude: number, pick: number, out: GameEvent[]): void {
  const lives = 0.08 + 0.12 * magnitude;
  const deaths = civ.population * lives;
  civ.population -= deaths;
  const lost = civ.treasury * 0.8;
  civ.treasury -= lost;
  const consequences = [`Population ${formatPercent(-lives, { digits: 2 })}`, `Treasury ${formatMoney(-lost)}`];
  // Up to three developed lines fall into disrepair, starting at a seeded position in the catalog.
  const developed = UPGRADES.filter((u) => (civ.upgrades[u.id]?.level ?? 0) > 0 && !civ.upgrades[u.id].building);
  const start = Math.floor(pick * developed.length);
  for (let i = 0; i < Math.min(3, developed.length); i++) {
    const spec = developed[(start + i) % developed.length];
    civ.upgrades[spec.id].level -= 1;
    consequences.push(`${spec.name} falls to level ${civ.upgrades[spec.id].level}`);
  }
  invalidateStats(civ);
  const unrest = civ.society.unrest * 0.5;
  civ.society.unrest -= unrest;
  consequences.push(conditionText(civ, startCondition(state, civ, 'dark-age')));
  setCooldown(state, civ, 'collapse', 10);
  emit(state, out, {
    kind: 'society', severity: 'major', icon: 'disaster', title: 'Collapse',
    text: `With stability at ${formatPercent(civ.indices.stability, { digits: 2 })}, the institutions of ${civ.name} give way. Cities empty, records are lost and what was built falls into disrepair. About ${formatNumber(deaths, 'long', 2)} perish.`,
    consequences,
    ref: refOf(civ),
  });
}

/** True when the civilization is close enough to breaking for a revolution to be possible. */
export function revolutionRipe(civ: CivState): boolean {
  return civ.society.unrest >= REVOLUTION_UNREST || civ.indices.stability <= 0.22;
}

export function collapseRipe(civ: CivState, c: Conditions): boolean {
  return civ.indices.stability <= 0.12 && (civ.society.unrest >= 0.6 || c.foodShortage > 0.15);
}

/** A golden age needs a stable, fed, solvent and contented society. */
export function goldenAgeRipe(civ: CivState, c: Conditions): boolean {
  return civ.indices.stability >= 0.62 && civ.society.unrest < 0.1 && c.derived.income > 0
    && c.foodShortage === 0 && c.energyShortage < 0.05 && !civ.ext.flags.famine;
}

/**
 * Situations that begin and end with the state itself (no roll): famine and widespread unrest.
 * Checked at every evaluation. Returns true when an event changed the state.
 */
export function checkSituations(state: GameState, civ: CivState, c: Conditions, out: GameEvent[]): boolean {
  const before = out.length;
  stepFamine(state, civ, c, out);
  stepUnrest(state, civ, out);
  return out.length !== before;
}

export function stepHistoric(state: GameState, civ: CivState, c: Conditions, ageBefore: number, out: GameEvent[]): void {
  stepExpiries(state, civ, out);

  const grid = eventGridYears(civ);
  const cells = Math.min(4, Math.floor(state.age / grid) - Math.floor(ageBefore / grid));
  for (let i = 0; i < cells; i++) {
    // Always six draws per cell, so the stream stays aligned whatever happens.
    const rPlague = nextFloat(state.rng);
    const magnitude = nextFloat(state.rng);
    const rRevolt = nextFloat(state.rng);
    const rIdea = nextFloat(state.rng);
    const rFortune = nextFloat(state.rng);
    const pick = nextFloat(state.rng);
    const dark = hasCondition(civ, 'dark-age');

    if (!onCooldown(state, civ, 'plague') && rPlague < plagueChance(c.stats, civ)) plague(state, civ, c.stats, magnitude, out);
    if (!dark && !onCooldown(state, civ, 'collapse') && collapseRipe(civ, c) && rFortune < 0.4) {
      collapse(state, civ, magnitude, pick, out);
    } else if (!dark && !onCooldown(state, civ, 'revolution') && revolutionRipe(civ) && rRevolt < 0.35 * (1 - 0.5 * c.stats.security)) {
      revolution(state, civ, out);
    } else if (!dark && !hasCondition(civ, 'golden-age') && !onCooldown(state, civ, 'golden-age') && goldenAgeRipe(civ, c) && rFortune < 0.12) {
      goldenAge(state, civ, out);
    }
    if (rIdea < 0.06 * (0.5 + civ.indices.education)) breakthrough(state, civ, out);
  }
}
