/** Player / AI commands: validation and application. State changes only when the result is ok. */
import type { CivState, Command, CommandResult, GameState } from './types';
import { CANCEL_REFUND } from './data/balance';
import { POLICIES, findPolicy, rebalance } from './data/policies';
import { findTech } from './data/techs';
import { findUpgrade } from './data/upgrades';
import { levelOf, startBlocker, upgradeCost, upgradeDuration } from './systems/development';
import { invalidateStats } from './stats/modifiers';
import { refreshDerived } from './systems/conditions';
import { isCompleted, missingPrerequisites, queueProblem } from './systems/research';
import { applyGeoCommand, isGeoCommand } from './geo/commands';
import { applyLifeObserve } from './life/commands';
import { applySpaceCommand } from './space/commands';
import { applyGalaxyCommand } from './galaxy/commands';
import { applyMultiplayerCommand, isMultiplayerCommand } from './multiplayer/commands';

const fail = (error: string): CommandResult => ({ ok: false, error });
const OK: CommandResult = { ok: true };

/** Credits returned when a project is cancelled now: most of the budget not yet spent. */
export function cancelRefund(state: GameState, building: NonNullable<CivState['upgrades'][string]['building']>): number {
  const span = building.completeAge - building.startedAge;
  const done = span > 0 ? Math.min(1, Math.max(0, (state.age - building.startedAge) / span)) : 1;
  return building.cost * (1 - done) * CANCEL_REFUND;
}

export function applyCommand(state: GameState, cmd: Command): CommandResult {
  if (!cmd || typeof cmd !== 'object') return fail('Malformed command.');
  const civ = state.civs[cmd.civId];
  if (!civ) return fail(`Unknown civilization "${cmd.civId}".`);
  if (isGeoCommand(cmd)) return applyGeoCommand(state, civ, cmd);
  if (isMultiplayerCommand(cmd)) return applyMultiplayerCommand(state, civ, cmd);
  // Phase 8: alien diplomacy is the home civilization's (Earth, slot p1), like geopolitics and the search programme.
  if (state.multiplayer && cmd.type.startsWith('alien.') && civ.id !== state.multiplayer.slots[0]?.civId) {
    return fail('Only the civilization of the home world conducts alien diplomacy in this world.');
  }

  switch (cmd.type) {
    case 'upgrade.start': {
      const spec = findUpgrade(cmd.upgradeId);
      if (!spec) return fail(`Unknown upgrade "${cmd.upgradeId}".`);
      const blocker = startBlocker(civ, spec);
      if (blocker) return fail(`${spec.name}: ${blocker}.`);
      const level = levelOf(civ, spec);
      const cost = upgradeCost(civ, spec, level);
      civ.treasury -= cost;
      const progress = (civ.upgrades[spec.id] ??= { level: 0, building: null });
      progress.building = { startedAge: state.age, completeAge: state.age + upgradeDuration(civ, spec, level), cost };
      return OK;
    }
    case 'upgrade.cancel': {
      const spec = findUpgrade(cmd.upgradeId);
      if (!spec) return fail(`Unknown upgrade "${cmd.upgradeId}".`);
      const progress = civ.upgrades[spec.id];
      if (!progress?.building) return fail(`${spec.name} is not under development.`);
      civ.treasury += cancelRefund(state, progress.building);
      progress.building = null;
      return OK;
    }
    case 'research.select': {
      if (cmd.techId === null) {
        civ.research.activeId = null;
        return OK;
      }
      const tech = findTech(cmd.techId);
      if (!tech) return fail(`Unknown technology "${cmd.techId}".`);
      if (isCompleted(civ, tech.id)) return fail(`${tech.name} has already been discovered.`);
      const missing = missingPrerequisites(civ, tech);
      if (missing.length) {
        return fail(`${tech.name} requires ${missing.map((id) => findTech(id)?.name ?? id).join(', ')}.`);
      }
      civ.research.activeId = tech.id;
      // A queued technology that is started by hand leaves the queue.
      civ.research.queue = civ.research.queue.filter((id) => id !== tech.id);
      return OK;
    }
    case 'research.queue': {
      if (!Array.isArray(cmd.queue) || cmd.queue.some((id) => typeof id !== 'string')) return fail('The research queue must be a list of technology ids.');
      const problem = queueProblem(civ, cmd.queue);
      if (problem) return fail(problem);
      civ.research.queue = [...cmd.queue];
      return OK;
    }
    case 'policy.set': {
      const spec = findPolicy(cmd.policy);
      if (!spec) return fail(`Unknown policy "${String(cmd.policy)}".`);
      if (typeof cmd.share !== 'number' || !Number.isFinite(cmd.share)) return fail('A budget share must be a number between 0 and 1.');
      if (cmd.share < spec.minShare - 1e-9 || cmd.share > spec.maxShare + 1e-9) {
        return fail(`${spec.name} must receive between ${Math.round(spec.minShare * 100)}% and ${Math.round(spec.maxShare * 100)}% of the budget.`);
      }
      const next = rebalance(civ.policies, spec.id, cmd.share);
      if (!next) return fail('The other budget lines cannot absorb that change.');
      for (const p of POLICIES) civ.policies[p.id] = next[p.id];
      invalidateStats(civ);
      refreshDerived(civ);
      return OK;
    }
    case 'policy.reset': {
      for (const p of POLICIES) civ.policies[p.id] = p.defaultShare;
      invalidateStats(civ);
      refreshDerived(civ);
      return OK;
    }
    case 'life.observe':
      return applyLifeObserve(state, civ, cmd.systemId);
    case 'mission.launch':
    case 'mission.cancel':
    case 'settlement.supply':
    case 'settlement.abandon':
      return applySpaceCommand(state, civ, cmd);
    case 'alien.message':
    case 'alien.propose':
    case 'alien.revoke':
    case 'alien.exchange':
    case 'alien.trade':
    case 'alien.demand':
    case 'alien.close':
    case 'colony.charter':
      return applyGalaxyCommand(state, civ, cmd);
    default:
      return fail(`Unknown command "${(cmd as { type?: string }).type}".`);
  }
}
