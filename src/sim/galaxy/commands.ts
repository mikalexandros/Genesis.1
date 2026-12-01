/**
 * Phase 7 commands ('alien.*', 'colony.charter'). Each alien command sends a light-delayed message (diplomacy.ts) after
 * exactly the checks the diplomacy view shows (`actionBlocks`); nothing happens before it arrives except what the sender
 * does at once (paying for a trade offer, closing contact, leaving a treaty).
 */
import type { CivState, CommandResult, GalaxyCommand, GameState } from '../types';
import * as galaxyData from '../data/galaxy';
import { refreshDerived } from '../systems/conditions';
import { actionBlocks, send } from './diplomacy';
import { charterOf, commsDelay, orderCharter } from './colonies';
import { updateGalaxyEffects } from './model';
import { stageReachedOf } from './common';

const { CHARTER_MIN_STAGE, findCharter } = galaxyData;

const GALAXY_COMMANDS = new Set<string>(['alien.message', 'alien.propose', 'alien.revoke', 'alien.exchange', 'alien.trade', 'alien.demand', 'alien.close', 'colony.charter']);

export function isGalaxyCommand(cmd: { type: string }): cmd is GalaxyCommand {
  return GALAXY_COMMANDS.has(cmd.type);
}

/** Why a charter cannot be ordered now (null = it can). */
export function charterBlock(state: GameState, civ: CivState, settlementId: number, charter: string): string | null {
  const s = state.space.settlements.find((x) => x.id === settlementId && x.civId === civ.id);
  if (!s || s.status !== 'active') return 'Unknown or inactive settlement.';
  const def = findCharter(charter);
  if (!def) return `Unknown charter "${charter}".`;
  if (commsDelay(state, s) <= 0) return 'Settlements in the home system are directed from home.';
  const min = CHARTER_MIN_STAGE[def.id];
  if (min > 0 && !stageReachedOf(state, civ, min)) return `${def.name} needs space stage ${min} (galactic expansion).`;
  const pending = s.pendingOrders?.filter((o) => o.kind === 'charter') ?? [];
  const after = pending.length ? pending[pending.length - 1].value : charterOf(s);
  if (after === def.id) return pending.length ? `An order for ${def.name.toLowerCase()} is already on its way.` : `${s.name} already has this charter.`;
  return null;
}

export function applyGalaxyCommand(state: GameState, civ: CivState, cmd: GalaxyCommand): CommandResult {
  if (!isGalaxyCommand(cmd)) return { ok: false, error: `Unknown command "${(cmd as { type: string }).type}".` };
  if (cmd.type === 'colony.charter') {
    const why = charterBlock(state, civ, cmd.settlementId, cmd.charter);
    if (why) return { ok: false, error: why };
    orderCharter(state, state.space.settlements.find((x) => x.id === cmd.settlementId)!, cmd.charter);
    return { ok: true };
  }
  const c = state.life.civs[cmd.alienCivId];
  const reasons = actionBlocks(state, civ, c, cmd);
  if (reasons.length) return { ok: false, error: reasons[0] };
  send(state, civ, c, cmd);
  // Revoking a treaty ends its effects at once; paying for an offer changes the treasury.
  if (updateGalaxyEffects(state, civ) || cmd.type === 'alien.trade') refreshDerived(civ);
  return { ok: true };
}
