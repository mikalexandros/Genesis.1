/**
 * Phase 8: the caretaker / AI policy for civilizations without an active human (controller 'caretaker' | 'ai').
 * Pure: returns the commands the SERVER applies through applyCommand (so the stream stays deterministic and replayable).
 *
 * Policy (stated in the lobby, see net/rules.ts):
 *  - research never stops: the sim picks the next technology itself when none is chosen; the caretaker only keeps it so;
 *  - civil upgrades: at most one new project per game year, costing at most `rules.caretaker.maxSpendShare` of the
 *    treasury (the cheapest available line first, military and space lines excluded);
 *  - never war, proposals, mission launches, policy changes or treaty revocations;
 *  - 'ai' slots (unclaimed) also answer proposals: peace always; a treaty when trust ≥ 0.3 and tension < 0.6; a trade
 *    when what they receive is worth at least what they give (credits and research points at par, a technology at its
 *    research cost). 'caretaker' slots leave proposals to their player.
 */
import type { CivId, Command, GameState, PlayerTradeBundle } from '../types';
import { UPGRADES } from '../data/upgrades';
import { findTech } from '../data/techs';
import { startBlocker, upgradeCost } from '../systems/development';
import { acceptBlocker, relationOf } from './rules';

/** Value of a bundle in research-point-equivalent units (credits at par). */
function worth(b: PlayerTradeBundle): number {
  let v = b.credits + b.research;
  for (const id of b.techs) v += findTech(id)?.cost ?? 0;
  return v;
}

export function caretakerCommands(state: GameState, civId: CivId): Command[] {
  const mp = state.multiplayer;
  const slot = mp?.slots.find((s) => s.civId === civId);
  const civ = state.civs[civId];
  if (!mp || !slot || !civ || slot.controller === 'human') return [];
  const cmds: Command[] = [];
  // Civil projects: one per game year at most, within the spending share.
  const share = mp.rules.caretaker.maxSpendShare;
  let lastStart = -Infinity;
  for (const p of Object.values(civ.upgrades)) if (p.building) lastStart = Math.max(lastStart, p.building.startedAge);
  if (share > 0 && civ.treasury > 0 && state.age - lastStart >= 1 && civ.derived.income > 0) {
    let best: { id: string; cost: number } | null = null;
    for (const spec of UPGRADES) {
      if (spec.category === 'military' || spec.category === 'space') continue;
      if (startBlocker(civ, spec)) continue;
      const cost = upgradeCost(civ, spec, civ.upgrades[spec.id]?.level ?? 0);
      if (cost > share * civ.treasury) continue;
      if (!best || cost < best.cost || (cost === best.cost && spec.id < best.id)) best = { id: spec.id, cost };
    }
    if (best) cmds.push({ type: 'upgrade.start', civId, upgradeId: best.id });
  }
  // Unclaimed slots answer proposals by the AI rule.
  if (slot.controller === 'ai') {
    for (const p of mp.proposals) {
      if (p.status !== 'open' || p.to !== civId) continue;
      if (acceptBlocker(state, p)) continue;
      const rel = relationOf(state, p.from, p.to);
      let yes: boolean;
      if (p.terms.kind === 'peace') yes = true;
      else if (p.terms.kind === 'treaty') yes = !!rel && rel.trust >= 0.3 && rel.tension < 0.6;
      else yes = worth(p.terms.give) >= worth(p.terms.get);
      cmds.push({ type: 'mp.respond', civId, proposalId: p.id, accept: yes });
    }
  }
  return cmds;
}
