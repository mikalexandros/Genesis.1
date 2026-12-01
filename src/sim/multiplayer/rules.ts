/**
 * Phase 8: the rules between player civilizations — shared by the commands, the step, the caretaker and the views, so
 * that what a view says is possible is exactly what a command accepts.
 */
import type {
  CivId, CivState, GameState, PlayerProposalState, PlayerProposalTerms, PlayerRelationState, PlayerTradeBundle, PlayerTreatyId,
} from '../types';
import { findPlayerTreaty, PLAYER_TREATY_DEFS } from '../data/multiplayer';
import { findTech } from '../data/techs';
import { isCompleted, missingPrerequisites } from '../systems/research';
import { playerPairKey } from './keys';
import { findEra } from '../data/eras';
import { SECONDS_PER_PACE, SPEED_FACTORS } from '../time';

export const DEFAULT_PROPOSAL_MIN_REAL_SECONDS = 180;

/**
 * Game years a new proposal stays open: the rules' years, but never less than `proposalMinRealSeconds` of real time at
 * the fastest speed the rules allow (era pace of slot p1, which sets the world clock). Slower speeds only lengthen it in
 * real time; a paused world never expires anything.
 */
export function proposalLifetimeYears(state: GameState): number {
  const mp = state.multiplayer!;
  const r = mp.rules;
  const homeCiv = mp.slots[0]?.civId ? state.civs[mp.slots[0].civId] : undefined;
  const pace = (homeCiv && findEra(homeCiv.era)?.paceYears) || 0;
  const yearsPerSecond = (pace / SECONDS_PER_PACE) * (SPEED_FACTORS[r.speed.maxLevel] ?? 0);
  return Math.max(r.proposalTtlYears, (r.proposalMinRealSeconds ?? DEFAULT_PROPOSAL_MIN_REAL_SECONDS) * yearsPerSecond);
}

/** Tension and trust of a new relation. */
export const START_TENSION = 0.15;
export const START_TRUST = 0.4;

/** The relation between two player civilizations, or null when none was created yet (read-only). */
export function relationOf(state: GameState, a: CivId, b: CivId): PlayerRelationState | null {
  return state.multiplayer?.relations[playerPairKey(a, b)] ?? null;
}

/** The relation, created when missing (commands and the step only). */
export function ensureRelation(state: GameState, a: CivId, b: CivId): PlayerRelationState {
  const mp = state.multiplayer!;
  const key = playerPairKey(a, b);
  return (mp.relations[key] ??= {
    a: a < b ? a : b, b: a < b ? b : a, tension: START_TENSION, trust: START_TRUST, treaties: [], war: null,
    traded: { credits: 0, research: 0, techs: 0 },
  });
}

export const hasTreaty = (rel: PlayerRelationState | null, id: PlayerTreatyId): boolean => !!rel && rel.treaties.some((t) => t.id === id);

/** A founded player civilization (slot with a civ). */
export function isPlayerCiv(state: GameState, civId: CivId): boolean {
  return !!state.multiplayer?.slots.some((s) => s.civId === civId) && !!state.civs[civId];
}

export function nameOf(state: GameState, civId: CivId): string {
  return state.civs[civId]?.name ?? civId;
}

/** Why `civ` cannot declare war on `target` now (null = it can). */
export function warBlocker(state: GameState, civId: CivId, target: CivId): string | null {
  const mp = state.multiplayer;
  if (!mp) return 'This is not a multiplayer game.';
  if (!mp.rules.pvpConflict) return 'War between players is not possible in this world.';
  if (civId === target) return 'A civilization cannot declare war on itself.';
  if (!isPlayerCiv(state, civId) || !isPlayerCiv(state, target)) return 'Only player civilizations can be at war with each other.';
  if (mp.victory) return 'The game has been decided.';
  const rel = relationOf(state, civId, target);
  if (rel?.war) return 'You are already at war.';
  if (hasTreaty(rel, 'alliance')) return 'An alliance is in force: revoke it first.';
  if (hasTreaty(rel, 'non-aggression')) return 'A non-aggression pact is in force: revoke it first.';
  return null;
}

/** Why `civId` cannot propose `treaty` to `other` now (null = it can). */
export function treatyBlocker(state: GameState, civId: CivId, other: CivId, treaty: string): string | null {
  const mp = state.multiplayer!;
  const def = findPlayerTreaty(treaty);
  if (!def) return `Unknown treaty "${treaty}".`;
  if (!def.modes.includes(mp.rules.mode)) return `${def.name} is not part of this world's rules.`;
  const rel = relationOf(state, civId, other);
  if (rel?.war) return 'You are at war: make peace first.';
  if (hasTreaty(rel, def.id)) return `${def.name} is already in force.`;
  const missing = def.requires.filter((r) => !hasTreaty(rel, r));
  if (missing.length) return `${def.name} needs ${missing.map((r) => findPlayerTreaty(r)!.name).join(', ')} first.`;
  return null;
}

/** Treaties `civId` could propose to `other` now. */
export function proposableTreaties(state: GameState, civId: CivId, other: CivId): PlayerTreatyId[] {
  if (!state.multiplayer) return [];
  return PLAYER_TREATY_DEFS.filter((d) => treatyBlocker(state, civId, other, d.id) === null).map((d) => d.id);
}

/** Research points `civ` can give: the progress made on its active technology. */
export function givableResearch(civ: CivState): number {
  const id = civ.research.activeId;
  return id ? civ.research.progress[id] ?? 0 : 0;
}

/** Why `giver` cannot hand over `bundle` to `receiver` now (null = it can). */
export function bundleBlocker(giver: CivState, receiver: CivState, bundle: PlayerTradeBundle): string | null {
  if (bundle.credits > giver.treasury + 1e-6) return `${giver.name} does not have the credits.`;
  if (bundle.research > 0 && bundle.research > givableResearch(giver) + 1e-6) return `${giver.name} does not have that much research in progress.`;
  for (const id of bundle.techs) {
    const tech = findTech(id);
    if (!tech) return `Unknown technology "${id}".`;
    if (!isCompleted(giver, id)) return `${giver.name} does not know ${tech.name}.`;
    if (isCompleted(receiver, id)) return `${receiver.name} already knows ${tech.name}.`;
    const missing = missingPrerequisites(receiver, tech).filter((r) => !bundle.techs.includes(r));
    if (missing.length) return `${receiver.name} lacks the prerequisites of ${tech.name}.`;
  }
  return null;
}

const emptyBundle = (b: PlayerTradeBundle): boolean => b.credits <= 0 && b.research <= 0 && b.techs.length === 0;

/** The rules' trade inflow cap (share of yearly output per game year), null = none. */
export function transferCapOf(state: GameState): number | null {
  const r = state.multiplayer?.rules;
  if (!r) return null;
  return r.transferCap !== undefined ? r.transferCap : r.mode === 'competitive' ? 0.1 : null;
}

const bundleResearchValue = (b: PlayerTradeBundle): number => {
  let v = Math.max(0, b.research);
  for (const id of b.techs) v += findTech(id)?.cost ?? 0;
  return v;
};

/** Net share of `receiver`'s yearly output it gains when it gets `inb` and gives `outb` (credits / GDP + research / rate). */
export function inflowShare(receiver: CivState, inb: PlayerTradeBundle, outb: PlayerTradeBundle): number {
  const credits = Math.max(0, inb.credits - outb.credits) / Math.max(1, receiver.derived.gdp);
  const research = Math.max(0, bundleResearchValue(inb) - bundleResearchValue(outb)) / Math.max(1, receiver.derived.researchRate);
  return credits + research;
}

/** The trade inflow already used by `civId` in its current one-year window. */
export function inflowUsed(state: GameState, civId: CivId): number {
  const w = state.multiplayer?.slots.find((s) => s.civId === civId)?.tradeInflow;
  return w && state.age < w.since + 1 - 1e-9 ? w.share : 0;
}

/** Records accepted-trade inflow (commands only). */
export function recordInflow(state: GameState, civId: CivId, share: number): void {
  if (!(share > 0)) return;
  const slot = state.multiplayer?.slots.find((s) => s.civId === civId);
  if (!slot) return;
  const used = inflowUsed(state, civId);
  slot.tradeInflow = used > 0 ? { since: slot.tradeInflow!.since, share: used + share } : { since: state.age, share };
}

/** Why a trade would exceed the rules' inflow cap for either side (null = within it). */
export function transferCapBlocker(state: GameState, from: CivId, to: CivId, give: PlayerTradeBundle, get: PlayerTradeBundle): string | null {
  const cap = transferCapOf(state);
  if (cap === null) return null;
  for (const [civId, inb, outb] of [[to, give, get], [from, get, give]] as const) {
    const civ = state.civs[civId];
    if (!civ) continue;
    const share = inflowShare(civ, inb, outb);
    if (share <= 0) continue;
    const used = inflowUsed(state, civId);
    if (used + share > cap + 1e-9) {
      const left = Math.max(0, cap - used);
      return `${civ.name} may receive at most ${Math.round(cap * 100)} % of its yearly output through trades per game year (${Math.round(left * 100)} % left now; this trade would be ${Math.max(1, Math.round(share * 100))} %).`;
    }
  }
  return null;
}

/** Shape / rules check of new terms from `from` to `to` (null = they can be proposed). Goods are checked again at acceptance. */
export function termsBlocker(state: GameState, from: CivId, to: CivId, terms: PlayerProposalTerms): string | null {
  const a = state.civs[from], b = state.civs[to];
  if (!a || !b) return 'Unknown civilization.';
  switch (terms.kind) {
    case 'trade': {
      if (emptyBundle(terms.give) && emptyBundle(terms.get)) return 'A trade must exchange something.';
      for (const x of [terms.give, terms.get]) {
        if (![x.credits, x.research].every((v) => Number.isFinite(v) && v >= 0)) return 'Amounts must be zero or more.';
        if (new Set(x.techs).size !== x.techs.length) return 'A technology is listed twice.';
      }
      if (relationOf(state, from, to)?.war) return 'You are at war: no trade until peace.';
      // What the proposer gives must exist now (what it asks for is checked when the other side answers).
      return bundleBlocker(a, b, terms.give) ?? transferCapBlocker(state, from, to, terms.give, terms.get);
    }
    case 'treaty':
      return treatyBlocker(state, from, to, terms.treaty);
    case 'peace':
      return relationOf(state, from, to)?.war ? null : 'You are not at war.';
    default:
      return 'Unknown terms.';
  }
}

/** Why the recipient cannot accept `p` now (null = it can). */
export function acceptBlocker(state: GameState, p: PlayerProposalState): string | null {
  if (p.status !== 'open') return 'This proposal is no longer open.';
  const a = state.civs[p.from], b = state.civs[p.to];
  if (!a || !b) return 'Unknown civilization.';
  const t = p.terms;
  if (t.kind === 'trade') {
    if (relationOf(state, p.from, p.to)?.war) return 'You are at war: no trade until peace.';
    return bundleBlocker(a, b, t.give) ?? bundleBlocker(b, a, t.get) ?? transferCapBlocker(state, p.from, p.to, t.give, t.get);
  }
  if (t.kind === 'treaty') return treatyBlocker(state, p.from, p.to, t.treaty);
  return relationOf(state, p.from, p.to)?.war ? null : 'The war is already over.';
}

/** Open proposals sent by `civId`. */
export function openProposalsOf(state: GameState, civId: CivId): number {
  let n = 0;
  for (const p of state.multiplayer?.proposals ?? []) if (p.status === 'open' && p.from === civId) n++;
  return n;
}
