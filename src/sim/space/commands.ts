/** Phase 6 commands ('mission.*', 'settlement.*'). 'mission.launch' applies exactly `missionPlan`. */
import type { CivState, CommandResult, GameState, MissionState, SpaceCommand } from '../types';
import * as spaceData from '../data/space';
import { refreshDerived } from '../systems/conditions';
import { plan } from './plan';
import { updateSpaceEffects } from './model';
import { commsDelay } from '../galaxy/colonies';

const { CANCEL_REFUND, findMissionType } = spaceData;

const OK: CommandResult = { ok: true };
const SPACE_COMMANDS = new Set<string>(['mission.launch', 'mission.cancel', 'settlement.supply', 'settlement.abandon']);

export function isSpaceCommand(cmd: { type: string }): cmd is SpaceCommand {
  return SPACE_COMMANDS.has(cmd.type);
}

function launch(state: GameState, civ: CivState, cmd: Extract<SpaceCommand, { type: 'mission.launch' }>): CommandResult {
  const p = plan(state, civ.id, cmd.mission, cmd.target, { payload: cmd.payload, settlers: cmd.settlers });
  if (!p.feasible) return { ok: false, error: p.reasons[0] ?? 'The mission cannot be launched.' };
  const def = findMissionType(cmd.mission)!;
  const m: MissionState = {
    id: state.space.nextMissionId++, civId: civ.id, type: def.id, target: { systemId: cmd.target.systemId, bodyId: cmd.target.bodyId },
    status: 'planned', createdAge: state.age, launchAge: p.launchWindow.launchAge, arriveAge: p.arriveAge, endAge: null,
    costPaid: p.cost.treasury, crew: p.crew, payload: { infrastructure: p.payload, settlers: p.settlers }, successChance: p.successChance,
    outcome: null, failure: null,
  };
  if (p.transfer?.leg && p.transfer.leg.fromSystemId !== civ.homeBodyId.split(':')[0]) m.fromSystemId = p.transfer.leg.fromSystemId;
  civ.treasury -= p.cost.treasury;
  // Settlers leave the home world with the ship (they come back if it is cancelled or an abort saves them).
  civ.population -= p.settlers;
  state.space.missions.push(m);
  refreshDerived(civ);
  return OK;
}

export function applySpaceCommand(state: GameState, civ: CivState, cmd: SpaceCommand): CommandResult {
  switch (cmd.type) {
    case 'mission.launch':
      return launch(state, civ, cmd);
    case 'mission.cancel': {
      const m = state.space.missions.find((x) => x.id === cmd.missionId && x.civId === civ.id);
      if (!m) return { ok: false, error: 'Unknown mission.' };
      if (m.status !== 'planned') return { ok: false, error: 'Only a mission that has not launched yet can be cancelled.' };
      const refund = m.costPaid * CANCEL_REFUND;
      civ.treasury += refund;
      civ.population += m.payload.settlers;
      state.space.missions = state.space.missions.filter((x) => x !== m);
      refreshDerived(civ);
      return OK;
    }
    case 'settlement.supply': {
      const s = state.space.settlements.find((x) => x.id === cmd.settlementId && x.civId === civ.id);
      if (!s || s.status !== 'active') return { ok: false, error: 'Unknown or inactive settlement.' };
      if (!['minimal', 'normal', 'high'].includes(cmd.priority)) return { ok: false, error: `Unknown supply priority "${cmd.priority}".` };
      // Phase 7: a colony in another star system gets the order after the light delay.
      const delay = commsDelay(state, s);
      if (delay > 0) {
        (s.pendingOrders ??= []).push({ kind: 'supply', value: cmd.priority, sentAge: state.age, arriveAge: state.age + delay });
        return OK;
      }
      s.supply = cmd.priority;
      updateSpaceEffects(state, civ, true);
      refreshDerived(civ);
      return OK;
    }
    case 'settlement.abandon': {
      const s = state.space.settlements.find((x) => x.id === cmd.settlementId && x.civId === civ.id);
      if (!s || s.status !== 'active') return { ok: false, error: 'Unknown or inactive settlement.' };
      const people = Math.round(s.population);
      civ.population += people;
      s.status = 'abandoned';
      s.endAge = state.age;
      s.population = 0;
      updateSpaceEffects(state, civ, true);
      refreshDerived(civ);
      return OK;
    }
  }
}
