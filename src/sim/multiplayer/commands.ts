/**
 * Phase 8 commands (MultiplayerCommand). `mp.admin.*` are server-only: the protocol layer never forwards them from a
 * client (src/net/protocol.ts SERVER_ONLY_COMMANDS). Player commands: proposals (trade, treaty, peace), answers,
 * withdrawals, treaty revocation, war. Goods change hands only at acceptance (real transfers between CivStates).
 */
import type {
  CivState, CommandResult, GameEvent, GameState, MultiplayerCommand, PlayerController, PlayerProposalState, PlayerTradeBundle,
} from '../types';
import { findPlayerTreaty } from '../data/multiplayer';
import { findTech } from '../data/techs';
import { formatMoney, formatNumber } from '../../core/format';
import { invalidateStats } from '../stats/modifiers';
import { refreshDerived } from '../systems/conditions';
import { emit } from '../systems/events';
import { completeTech, stepResearch } from '../systems/research';
import { findSlot, foundPlayerCiv, treatyConsequences, updateMultiplayerEffects } from './model';
import {
  acceptBlocker, ensureRelation, givableResearch, inflowShare, isPlayerCiv, nameOf, openProposalsOf, proposalLifetimeYears, recordInflow, relationOf, termsBlocker, warBlocker,
} from './rules';

const fail = (error: string): CommandResult => ({ ok: false, error });
const OK: CommandResult = { ok: true };
const CONTROLLERS: readonly PlayerController[] = ['human', 'caretaker', 'ai'];

export function isMultiplayerCommand(cmd: { type: string }): cmd is MultiplayerCommand {
  return cmd.type.startsWith('mp.');
}

/** Effects changed (treaties, war): rewrite CivExt.multiplayer and the derived values now. */
function effectsChanged(state: GameState, ...civs: CivState[]): void {
  updateMultiplayerEffects(state);
  for (const c of civs) {
    invalidateStats(c);
    refreshDerived(c);
  }
}

/** Human-readable terms of a trade bundle. */
export function bundleText(b: PlayerTradeBundle): string {
  const parts: string[] = [];
  if (b.credits > 0) parts.push(formatMoney(b.credits));
  if (b.research > 0) parts.push(`${formatNumber(b.research, 'short')} research points`);
  for (const id of b.techs) parts.push(findTech(id)?.name ?? id);
  return parts.length ? parts.join(', ') : 'nothing';
}

/** Moves a bundle from `giver` to `receiver` (checked before). */
function transfer(state: GameState, giver: CivState, receiver: CivState, b: PlayerTradeBundle, out: GameEvent[]): void {
  if (b.credits > 0) {
    giver.treasury -= b.credits;
    receiver.treasury += b.credits;
  }
  if (b.research > 0) {
    const id = giver.research.activeId!;
    giver.research.progress[id] = Math.max(0, (giver.research.progress[id] ?? 0) - b.research);
    stepResearch(state, receiver, b.research, out);
  }
  // Prerequisites first (a bundle may carry a technology and its prerequisite).
  const pending = b.techs.map((id) => findTech(id)!).sort((x, y) => x.requires.length - y.requires.length);
  for (let guard = 0; pending.length && guard < 32; guard++) {
    const i = pending.findIndex((t) => t.requires.every((r) => receiver.research.completed.includes(r)));
    if (i < 0) break;
    const [tech] = pending.splice(i, 1);
    if (!receiver.research.completed.includes(tech.id)) completeTech(state, receiver, tech, out);
  }
}

function accept(state: GameState, p: PlayerProposalState): CommandResult {
  const mp = state.multiplayer!;
  const why = acceptBlocker(state, p);
  if (why) {
    // Goods are checked at acceptance: a trade that can no longer be paid is void.
    if (p.terms.kind === 'trade' && p.status === 'open') {
      p.status = 'invalid';
      p.resolvedAge = state.age;
      p.note = why;
    }
    return fail(why);
  }
  const a = state.civs[p.from], b = state.civs[p.to];
  const rel = ensureRelation(state, p.from, p.to);
  const out: GameEvent[] = [];
  p.status = 'accepted';
  p.resolvedAge = state.age;
  const t = p.terms;
  if (t.kind === 'trade') {
    // Inflow against the rules' cap is measured on the output before the transfer (the same numbers the blocker used).
    const inB = inflowShare(b, t.give, t.get), inA = inflowShare(a, t.get, t.give);
    recordInflow(state, b.id, inB);
    recordInflow(state, a.id, inA);
    transfer(state, a, b, t.give, out);
    transfer(state, b, a, t.get, out);
    rel.traded.credits += t.give.credits + t.get.credits;
    rel.traded.research += t.give.research + t.get.research;
    rel.traded.techs += t.give.techs.length + t.get.techs.length;
    rel.trust = Math.min(1, rel.trust + 0.05);
    for (const c of [a, b]) refreshDerived(c);
    emit(state, out, {
      kind: 'economy', severity: 'notable', icon: 'trade', title: `Trade between ${a.name} and ${b.name}`,
      text: `${a.name} gives ${bundleText(t.give)}; ${b.name} gives ${bundleText(t.get)}.`,
      ref: { civId: p.from, otherCivId: p.to, proposalId: p.id },
    });
  } else if (t.kind === 'treaty') {
    rel.treaties.push({ id: t.treaty, since: state.age });
    rel.trust = Math.min(1, rel.trust + 0.05);
    effectsChanged(state, a, b);
    emit(state, out, {
      kind: 'society', severity: 'notable', icon: findPlayerTreaty(t.treaty)!.icon, title: `${findPlayerTreaty(t.treaty)!.name}: ${a.name} and ${b.name}`,
      text: `${b.name} accepts the ${findPlayerTreaty(t.treaty)!.name.toLowerCase()} proposed by ${a.name}.`, consequences: treatyConsequences(t.treaty),
      ref: { civId: p.from, otherCivId: p.to, proposalId: p.id },
    });
  } else {
    rel.war = null;
    rel.tension = 0.4;
    effectsChanged(state, a, b);
    emit(state, out, {
      kind: 'society', severity: 'major', icon: 'diplomacy', title: `Peace between ${a.name} and ${b.name}`,
      text: `${b.name} accepts the peace offered by ${a.name}. No reparations are paid.`,
      ref: { civId: p.from, otherCivId: p.to, proposalId: p.id },
    });
  }
  // A proposal the other way with the same kind is now moot.
  for (const q of mp.proposals) {
    if (q !== p && q.status === 'open' && acceptBlocker(state, q) !== null && q.terms.kind !== 'trade') {
      q.status = 'invalid';
      q.resolvedAge = state.age;
      q.note = acceptBlocker(state, q) ?? undefined;
    }
  }
  return OK;
}

export function applyMultiplayerCommand(state: GameState, civ: CivState, cmd: MultiplayerCommand): CommandResult {
  const mp = state.multiplayer;
  if (!mp) return fail('This is not a multiplayer game.');
  switch (cmd.type) {
    case 'mp.admin.claim': {
      const slot = findSlot(state, cmd.slotId);
      if (!slot) return fail(`Unknown slot "${cmd.slotId}".`);
      if (slot.playerName !== null) return fail('That slot is already taken.');
      const founded = foundPlayerCiv(state, slot.id);
      if ('error' in founded) return fail(founded.error);
      slot.playerName = String(cmd.playerName).slice(0, 24);
      slot.claimedAge = state.age;
      return OK;
    }
    case 'mp.admin.release': {
      const slot = findSlot(state, cmd.slotId);
      if (!slot) return fail(`Unknown slot "${cmd.slotId}".`);
      slot.playerName = null;
      slot.controller = 'ai';
      return OK;
    }
    case 'mp.admin.control': {
      const slot = findSlot(state, cmd.slotId);
      if (!slot) return fail(`Unknown slot "${cmd.slotId}".`);
      if (!CONTROLLERS.includes(cmd.controller)) return fail('Unknown controller.');
      if (cmd.controller !== 'ai' && slot.playerName === null) return fail('Nobody has claimed that slot.');
      slot.controller = cmd.controller;
      if (cmd.controller === 'human') slot.lastHumanAge = state.age;
      return OK;
    }
    default:
      break;
  }
  // Player commands: the sender must be a founded player civilization.
  if (!isPlayerCiv(state, civ.id)) return fail('Only player civilizations can negotiate.');
  if (mp.victory && cmd.type !== 'mp.respond' && cmd.type !== 'mp.withdraw') return fail('The game has been decided.');
  switch (cmd.type) {
    case 'mp.propose': {
      if (cmd.to === civ.id) return fail('A civilization cannot negotiate with itself.');
      if (!isPlayerCiv(state, cmd.to)) return fail('The other side is not a player civilization.');
      if (openProposalsOf(state, civ.id) >= mp.rules.budget.maxOpenProposals) return fail(`At most ${mp.rules.budget.maxOpenProposals} open proposals at a time.`);
      const terms = structuredClone(cmd.terms);
      const why = termsBlocker(state, civ.id, cmd.to, terms);
      if (why) return fail(why);
      const dup = mp.proposals.some((p) => p.status === 'open' && p.from === civ.id && p.to === cmd.to && JSON.stringify(p.terms) === JSON.stringify(terms));
      if (dup) return fail('The same proposal is already waiting for an answer.');
      const p: PlayerProposalState = {
        id: mp.nextProposalId++, from: civ.id, to: cmd.to, terms, createdAge: state.age, expiresAge: state.age + proposalLifetimeYears(state),
        status: 'open', resolvedAge: null,
      };
      mp.proposals.push(p);
      ensureRelation(state, civ.id, cmd.to);
      emit(state, [], {
        kind: 'society', severity: 'info', icon: 'diplomacy', title: `Proposal from ${civ.name} to ${nameOf(state, cmd.to)}`,
        text: terms.kind === 'trade' ? `Offers ${bundleText(terms.give)} for ${bundleText(terms.get)}.`
          : terms.kind === 'treaty' ? `Proposes a ${findPlayerTreaty(terms.treaty)?.name.toLowerCase() ?? terms.treaty}.` : 'Offers peace.',
        ref: { civId: civ.id, otherCivId: cmd.to, proposalId: p.id },
      });
      return OK;
    }
    case 'mp.respond': {
      const p = mp.proposals.find((x) => x.id === cmd.proposalId);
      if (!p || p.to !== civ.id) return fail('No such proposal to you.');
      if (p.status !== 'open') return fail('This proposal is no longer open.');
      if (cmd.accept) return accept(state, p);
      p.status = 'declined';
      p.resolvedAge = state.age;
      const rel = relationOf(state, p.from, p.to);
      if (rel) rel.trust = Math.max(0, rel.trust - 0.01);
      return OK;
    }
    case 'mp.withdraw': {
      const p = mp.proposals.find((x) => x.id === cmd.proposalId);
      if (!p || p.from !== civ.id) return fail('No such proposal of yours.');
      if (p.status !== 'open') return fail('This proposal is no longer open.');
      p.status = 'withdrawn';
      p.resolvedAge = state.age;
      return OK;
    }
    case 'mp.treaty.revoke': {
      const rel = relationOf(state, civ.id, cmd.other);
      const def = findPlayerTreaty(cmd.treaty);
      if (!rel || !def || !rel.treaties.some((t) => t.id === def.id)) return fail('That treaty is not in force.');
      // Revoking a treaty also ends the treaties that need it (an alliance needs the non-aggression pact).
      const gone = new Set([def.id]);
      for (let changed = true; changed;) {
        changed = false;
        for (const t of rel.treaties) if (!gone.has(t.id) && findPlayerTreaty(t.id)!.requires.some((r) => gone.has(r))) { gone.add(t.id); changed = true; }
      }
      rel.treaties = rel.treaties.filter((t) => !gone.has(t.id));
      rel.trust = Math.max(0, rel.trust - 0.2);
      rel.tension = Math.min(1, rel.tension + 0.15);
      effectsChanged(state, civ, state.civs[cmd.other]);
      emit(state, [], {
        kind: 'society', severity: 'notable', icon: 'diplomacy', title: `${civ.name} revokes the ${def.name.toLowerCase()}`,
        text: `${civ.name} ends ${[...gone].map((id) => findPlayerTreaty(id)!.name.toLowerCase()).join(' and ')} with ${nameOf(state, cmd.other)}.`,
        ref: { civId: civ.id, otherCivId: cmd.other },
      });
      return OK;
    }
    case 'mp.war.declare': {
      const why = warBlocker(state, civ.id, cmd.target);
      if (why) return fail(why);
      const rel = ensureRelation(state, civ.id, cmd.target);
      rel.war = { aggressor: civ.id, since: state.age, score: 0 };
      rel.treaties = [];
      rel.tension = 1;
      rel.trust = Math.max(0, rel.trust - 0.4);
      for (const p of mp.proposals) {
        if (p.status === 'open' && ((p.from === civ.id && p.to === cmd.target) || (p.to === civ.id && p.from === cmd.target)) && p.terms.kind !== 'peace') {
          p.status = 'invalid';
          p.resolvedAge = state.age;
          p.note = 'War was declared.';
        }
      }
      effectsChanged(state, civ, state.civs[cmd.target]);
      emit(state, [], {
        kind: 'society', severity: 'major', icon: 'military', title: `${civ.name} declares war on ${nameOf(state, cmd.target)}`,
        text: 'An abstract conflict of economies and fleets: the stronger side (output and stability, plus half the strength of its allies) gains ground each year. It ends by capitulation, by a peace proposal or after 30 years in an armistice.',
        consequences: ['Treaties between them end', 'War weariness: output and stability fall on both sides', 'Losses of population and treasury each year'],
        ref: { civId: civ.id, otherCivId: cmd.target },
      });
      return OK;
    }
    default:
      return fail(`Unknown command "${(cmd as { type?: string }).type}".`);
  }
}

/** Research points `civ` can offer now (exposed for views). */
export { givableResearch };
