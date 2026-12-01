/**
 * The player's worlds in other star systems (Phase 7): governed across the light delay.
 *
 *   orders    'colony.charter' and 'settlement.supply' to a remote colony take effect when they arrive (sent + delay)
 *   reports   one per galaxy tick, kept for the delay: home sees the colony as the newest report that has reached it
 *   charter   directed / chartered / self-governing (COLONY_CHARTERS: yield share, growth, upkeep, loyalty drift)
 *   loyalty   L → eq + (L − eq) e^(−k dt), k = 0.02 / y, eq = target + drift / k (clamped 0..1), with
 *             target = 0.9 − 0.25 × self-sufficiency × min(1, delay / 20) + supply (−0.1 / 0 / +0.1) − 0.3 unpaid
 *                      − 0.15 × alien border pressure, drift = charter.loyaltyDrift × log10(1 + delay)
 *   independence  possible beyond 4 light-years once loyalty < 0.3 and self-sufficiency > 0.5:
 *             chance / y = 0.05 × (0.3 − L) / 0.3 × self-sufficiency (drawn from the galaxy stream)
 */
import type { ColonyCharter, ColonyReport, CivState, DriverView, GameEvent, GameState, SettlementState, SupplyPriority, Years } from '../types';
import * as rngLib from '../../core/rng';
import * as galaxyData from '../data/galaxy';
import { emit } from '../systems/events';
import { getBody } from '../universe';
import { growthRateOf, settlementModel, type SettlementModel } from '../space/settlements';
import { updateSpaceEffects } from '../space/model';
import { distanceBetween } from './drive';
import { borderPressure } from './territory';
import { fmtYears, isAlive } from './common';

const { nextFloat } = rngLib;
const { findCharter } = galaxyData;

const LOYALTY_K = 0.02;
export const INDEPENDENCE = { minDelayYears: 4, maxLoyalty: 0.3, minSelfSufficiency: 0.5, rate: 0.05 } as const;
const SUPPLY_LOYALTY: Record<SupplyPriority, number> = { minimal: -0.1, normal: 0, high: 0.1 };

/** One-way light delay between home and the settlement's system, years (0 inside the home system). */
export function commsDelay(state: GameState, s: SettlementState): number {
  const sys = s.bodyId.split(':')[0];
  // Home = the owner's home system (Phase 8: player civilizations of other systems); the player's in singleplayer.
  const owner = state.multiplayer ? state.civs[s.civId] : undefined;
  const home = owner ? owner.homeBodyId.split(':')[0] : state.player.homeSystemId;
  return sys === home ? 0 : distanceBetween(state.seed, home, sys);
}

export const charterOf = (s: SettlementState): ColonyCharter => s.charter ?? 'directed';

/** Strongest border pressure of an alien civilization on the colony's system (0..1). */
function alienPressure(state: GameState, s: SettlementState): number {
  const sys = s.bodyId.split(':')[0];
  let p = 0;
  for (const id in state.galaxy.territories) {
    const c = state.life.civs[id];
    if (!c || !isAlive(c)) continue;
    const b = borderPressure(state, c);
    if (b.systemId === sys && b.pressure > p) p = b.pressure;
  }
  return p;
}

export interface LoyaltyModel { target: number; drift: number; equilibrium: number; drivers: DriverView[] }

export function loyaltyModel(state: GameState, s: SettlementState, m: SettlementModel): LoyaltyModel {
  const delay = commsDelay(state, s);
  const ch = findCharter(charterOf(s))!;
  const drivers: DriverView[] = [{ id: 'base', label: 'Ties to the home world', value: 0.9, good: true }];
  const self = -0.25 * s.selfSufficiency * Math.min(1, delay / 20);
  if (self) drivers.push({ id: 'self', label: `Self-sufficiency ${Math.round(s.selfSufficiency * 100)} % at ${fmtYears(delay)} of delay`, value: self, good: false });
  const sup = SUPPLY_LOYALTY[s.supply];
  if (sup) drivers.push({ id: 'supply', label: `Supply priority ${s.supply}`, value: sup, good: sup > 0 });
  const unpaid = m.unpaid ? -0.3 : 0;
  if (unpaid) drivers.push({ id: 'unpaid', label: 'Supplies unpaid', value: unpaid, good: false });
  const press = -0.15 * alienPressure(state, s);
  if (press) drivers.push({ id: 'aliens', label: 'Pressure of an alien frontier', value: press, good: false });
  const target = 0.9 + self + sup + unpaid + press;
  const drift = ch.loyaltyDrift * Math.log10(1 + delay);
  if (drift) drivers.push({ id: 'charter', label: `${ch.name} (charter, over the delay)`, value: drift / LOYALTY_K, good: drift > 0 });
  const equilibrium = Math.max(0, Math.min(1, target + drift / LOYALTY_K));
  return { target, drift, equilibrium, drivers };
}

/** Chance per year of a declaration of independence now (null when none is possible), with its drivers. */
export function independenceOf(state: GameState, s: SettlementState): { chancePerYear: number; drivers: DriverView[] } | null {
  const delay = commsDelay(state, s);
  if (s.status !== 'active' || delay < INDEPENDENCE.minDelayYears) return null;
  const L = s.loyalty ?? 1;
  const drivers: DriverView[] = [
    { id: 'loyalty', label: `Loyalty ${Math.round(L * 100)} % (independence below ${Math.round(INDEPENDENCE.maxLoyalty * 100)} %)`, value: L, good: L >= INDEPENDENCE.maxLoyalty },
    { id: 'self', label: `Self-sufficiency ${Math.round(s.selfSufficiency * 100)} % (needs ${Math.round(INDEPENDENCE.minSelfSufficiency * 100)} %)`, value: s.selfSufficiency, good: s.selfSufficiency < INDEPENDENCE.minSelfSufficiency },
  ];
  const chance = L < INDEPENDENCE.maxLoyalty && s.selfSufficiency > INDEPENDENCE.minSelfSufficiency
    ? INDEPENDENCE.rate * ((INDEPENDENCE.maxLoyalty - L) / INDEPENDENCE.maxLoyalty) * s.selfSufficiency : 0;
  return { chancePerYear: chance, drivers };
}

/** Research points per year a settlement's yields are worth to the home civilization now (its research multiplier × the home rate). */
export function researchYield(civ: CivState, m: SettlementModel): number {
  let mul = 0;
  for (const e of m.effects) if (e.stat === 'research' && e.op === 'mul') mul += e.value;
  return mul * Math.max(0, civ.derived.researchRate);
}

function reportOf(state: GameState, civ: CivState, s: SettlementState, m: SettlementModel, age: Years): ColonyReport {
  return {
    age, population: s.population, capacity: m.capacity, growthRate: growthRateOf(m, s), selfSufficiency: s.selfSufficiency, loyalty: s.loyalty ?? 1,
    research: researchYield(civ, m), treasury: m.income, upkeep: m.upkeep, incidentChancePerYear: m.incidentChancePerYear, lossChancePerYear: m.lossChancePerYear,
  };
}

/** The newest report that has reached home (null before the first one arrives). */
export function reportAt(state: GameState, s: SettlementState): ColonyReport | null {
  const delay = commsDelay(state, s);
  const at = state.age - delay;
  let best: ColonyReport | null = null;
  for (const r of s.reports ?? []) if (r.age <= at + 1e-9) best = r; else break;
  return best;
}

/**
 * One galaxy tick for the remote colonies of the player: orders that arrive, loyalty, the yearly report, independence.
 * Returns true when the space effects were replaced (a discrete change of the civilization's modifiers).
 */
export function stepColonies(state: GameState, civ: CivState, age: Years, dt: number, out: GameEvent[]): boolean {
  let changed = false;
  for (const s of state.space.settlements) {
    if (s.civId !== civ.id || s.status !== 'active' || s.charter === undefined) continue;
    const delay = commsDelay(state, s);
    // Orders that arrive now.
    if (s.pendingOrders?.length) {
      const due = s.pendingOrders.filter((o) => o.arriveAge <= age + 1e-9);
      if (due.length) {
        s.pendingOrders = s.pendingOrders.filter((o) => o.arriveAge > age + 1e-9);
        for (const o of due) {
          if (o.kind === 'charter') s.charter = o.value as ColonyCharter;
          else s.supply = o.value as SupplyPriority;
          const what = o.kind === 'charter' ? `its new charter (${findCharter(o.value)?.name ?? o.value})` : `the order to set supply to ${o.value}`;
          emit(state, out, {
            kind: 'galaxy', severity: 'info', icon: 'satellite', title: `Order reaches ${s.name}`,
            text: `${s.name} receives ${what}, sent ${fmtYears(age - o.sentAge)} ago.`, ref: { civId: civ.id, settlementId: s.id, bodyId: s.bodyId },
          });
        }
        changed = updateSpaceEffects(state, civ, true) || changed;
      }
    }
    const m = settlementModel(state, civ, s);
    const lm = loyaltyModel(state, s, m);
    const L = s.loyalty ?? 1;
    s.loyalty = Math.max(0, Math.min(1, lm.equilibrium + (L - lm.equilibrium) * Math.exp(-LOYALTY_K * dt)));
    // The yearly report (kept as long as it is still on its way home, plus a margin).
    const reports = (s.reports ??= []);
    reports.push(reportOf(state, civ, s, m, age));
    let drop = 0;
    while (drop < reports.length - 1 && reports[drop + 1].age <= age - delay - 2) drop++;
    if (drop) reports.splice(0, drop);
    // Independence.
    const ind = independenceOf(state, s);
    if (ind && ind.chancePerYear > 0 && nextFloat(state.galaxy.rng) < 1 - Math.exp(-ind.chancePerYear * dt)) {
      const people = Math.round(s.population);
      s.status = 'independent';
      s.endAge = age;
      s.pendingOrders = [];
      changed = updateSpaceEffects(state, civ, true) || changed;
      emit(state, out, {
        kind: 'galaxy', severity: 'major', icon: 'society', title: `${s.name} declares independence`,
        text: `Loyalty had fallen to ${Math.round((s.loyalty ?? 0) * 100)} % and the colony made ${Math.round(s.selfSufficiency * 100)} % of what it needs. Its declaration took ${fmtYears(delay)} to reach us.`,
        consequences: [`${people.toLocaleString('en-US')} people on ${getBody(state.seed, s.bodyId).name} are no longer ours`, 'Its yields and upkeep end', 'Chartered or self-governing colonies stay loyal longer'],
        ref: { civId: civ.id, settlementId: s.id, bodyId: s.bodyId },
      });
    }
  }
  return changed;
}

/** Light-delayed order for 'colony.charter'. */
export function orderCharter(state: GameState, s: SettlementState, charter: ColonyCharter): void {
  (s.pendingOrders ??= []).push({ kind: 'charter', value: charter, sentAge: state.age, arriveAge: state.age + commsDelay(state, s) });
}
