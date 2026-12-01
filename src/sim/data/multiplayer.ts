/**
 * Phase 8 catalogs: player treaties, victory conditions, rule presets per mode.
 * Ids are part of the contract (types.ts "multiplayer"); NUMBERS are first placeholders the sim builder calibrates.
 */
import { add, mul } from './stats';
import type {
  MultiplayerMode, MultiplayerRules, PlayerTreatyDef, PlayerTreatyId, VictoryConditionDef, VictoryConditionId,
} from '../types';

/** Grid of the multiplayer step (proposal expiry, wars, catch-up, victory), game years. */
export const MP_TICK_YEARS = 1;
/** Slots a world can have ('p1'..'p8'). */
export const MP_MAX_SLOTS = 8;
export const slotIdOf = (index: number): string => `p${index + 1}`;

const ALL: MultiplayerMode[] = ['shared', 'competitive', 'cooperative', 'persistent'];

export const PLAYER_TREATY_DEFS: readonly PlayerTreatyDef[] = [
  { id: 'non-aggression', name: 'Non-aggression pact', icon: 'shield', description: 'Neither side may declare war while it is in force; tension grows far more slowly.', requires: [], effects: [add('security', 0.01)], tensionFactor: 0.3, modes: ['shared', 'competitive', 'persistent'] },
  { id: 'trade-pact', name: 'Trade pact', icon: 'trade', description: 'Open markets between the two civilizations.', requires: [], effects: [mul('productivity', 0.03), mul('treasury', 0.02)], tensionFactor: 0.8, modes: ALL },
  { id: 'research-pact', name: 'Research pact', icon: 'flask', description: 'Joint institutes and shared journals.', requires: [], effects: [mul('research', 0.05)], tensionFactor: 0.8, modes: ALL },
  { id: 'alliance', name: 'Alliance', icon: 'diplomacy', description: 'Mutual defence: an ally at war is supported, and the allies cannot fight each other.', requires: ['non-aggression'], effects: [add('security', 0.03), add('stability', 0.01)], tensionFactor: 0.1, modes: ['shared', 'competitive', 'persistent'] },
];

export const VICTORY_CONDITION_DEFS: readonly VictoryConditionDef[] = [
  { id: 'score-at-year', name: 'Highest score', description: 'The civilization with the highest score when the calendar reaches the target year wins.', targetLabel: 'calendar year', modes: ['competitive'] },
  { id: 'first-interstellar-colony', name: 'First among the stars', description: 'The first civilization to found a colony in another star system wins.', targetLabel: 'colonies in other systems', modes: ['competitive'] },
  { id: 'kardashev', name: 'Energy mastery', description: 'The first civilization to reach the target Kardashev level wins.', targetLabel: 'Kardashev level', modes: ['competitive'] },
  { id: 'cooperative-goals', name: 'Shared future', description: 'Everyone wins together when every player civilization reaches the target space stage.', targetLabel: 'space stage of every civilization', modes: ['cooperative'] },
];

/** Rule presets per mode (the host may adjust them in the lobby within the server's limits). */
export function defaultRules(mode: MultiplayerMode): MultiplayerRules {
  const persistent = mode === 'persistent';
  return {
    mode,
    maxPlayers: 4,
    speed: { policy: persistent ? 'fixed' : 'vote', level: persistent ? 1 : 2, maxLevel: 3, pauseWhenEmpty: !persistent },
    caretaker: { research: true, maxSpendShare: 0.2, idleMinutes: 10, releaseAfterHours: persistent ? 72 : 168 },
    catchUp: { enabled: mode !== 'cooperative', maxBonus: 0.25, fullBelowShare: 0.4 },
    budget: { commandsPerMinute: 60, burst: 20, chatPerMinute: 12, maxOpenProposals: 5 },
    pvpConflict: mode !== 'cooperative',
    sharedKnowledge: true,
    lateJoin: 'weakest-era',
    proposalTtlYears: 5,
    proposalMinRealSeconds: 180,
    transferCap: mode === 'competitive' ? 0.1 : null,
    victory: mode === 'competitive' ? [{ id: 'score-at-year', target: 2200 }, { id: 'first-interstellar-colony', target: 1 }]
      : mode === 'cooperative' ? [{ id: 'cooperative-goals', target: 8 }] : [],
    saveIntervalSec: persistent ? 60 : 300,
  };
}

const TREATY = new Map(PLAYER_TREATY_DEFS.map((t) => [t.id, t]));
export const findPlayerTreaty = (id: string): PlayerTreatyDef | undefined => TREATY.get(id as PlayerTreatyId);
const VICTORY = new Map(VICTORY_CONDITION_DEFS.map((v) => [v.id, v]));
export const findVictoryCondition = (id: string): VictoryConditionDef | undefined => VICTORY.get(id as VictoryConditionId);
export const MULTIPLAYER_MODES: readonly MultiplayerMode[] = ALL;
