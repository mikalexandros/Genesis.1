/**
 * Phase 8 views: leaderboard (score from sim stats only, catch-up, victory progress), other players, proposals.
 * Cheap: the UI reads them at ~1 Hz.
 */
import { formatPercent } from '../../core/format';
import type {
  CivId, GameState, LeaderboardView, PlayerCivView, PlayerProposalView, VictoryProgressView,
} from '../types';
import { findPlayerTreaty, findVictoryCondition } from '../data/multiplayer';
import { catchUpOf, foundedSlots, scoreOf } from './score';
import { victoryProgress } from './model';
import { acceptBlocker, hasTreaty, nameOf, proposableTreaties, relationOf, warBlocker } from './rules';
import { bundleText } from './commands';

export { scoreOf };

function catchUpText(state: GameState, bonus: number, share: number): string {
  const r = state.multiplayer!.rules.catchUp;
  if (!r.enabled) return 'Catch-up is off in this world.';
  if (bonus <= 0) return share >= 1 ? 'Leading: no catch-up bonus.' : 'Close to the leader: no catch-up bonus.';
  return `${formatPercent(share)} of the leader's score: +${formatPercent(bonus)} research and income (at most +${formatPercent(r.maxBonus)}, full at or below ${formatPercent(r.fullBelowShare)}).`;
}

export function leaderboard(state: GameState): LeaderboardView | null {
  const mp = state.multiplayer;
  if (!mp) return null;
  const rows = foundedSlots(state).map((s) => ({ slot: s, score: scoreOf(state, s.civId!) }));
  rows.sort((a, b) => b.score.total - a.score.total || (a.slot.id < b.slot.id ? -1 : 1));
  const best = rows[0]?.score.total ?? 0;
  const scores = new Map(rows.map((r) => [r.slot.civId!, r.score.total]));
  const victory: VictoryProgressView[] = mp.rules.victory.map((v) => {
    const def = findVictoryCondition(v.id)!;
    return { id: v.id, name: def.name, description: def.description, target: v.target, targetLabel: def.targetLabel, progress: victoryProgress(state, v.id, v.target) };
  });
  return {
    mode: mp.rules.mode,
    entries: rows.map((r, i) => {
      const share = best > 0 ? r.score.total / best : 1;
      const catchUp = catchUpOf(state, r.slot.civId!, scores);
      return {
        slotId: r.slot.id, civId: r.slot.civId!, civName: state.civs[r.slot.civId!].name, playerName: r.slot.playerName,
        controller: r.slot.controller, rank: i + 1, score: r.score, shareOfLeader: share, catchUp, catchUpText: catchUpText(state, catchUp, share),
      };
    }),
    victory,
    winner: mp.victory,
  };
}

/** Every founded player civilization as `viewer` sees it (its own entry has relation null). */
export function playerCivViews(state: GameState, viewer: CivId): PlayerCivView[] {
  if (!state.multiplayer) return [];
  const out: PlayerCivView[] = [];
  for (const s of foundedSlots(state)) {
    const civ = state.civs[s.civId!];
    let relation: PlayerCivView['relation'] = null;
    if (civ.id !== viewer) {
      const rel = relationOf(state, viewer, civ.id);
      const why = warBlocker(state, viewer, civ.id);
      relation = {
        tension: rel?.tension ?? 0, trust: rel?.trust ?? 0, treaties: rel?.treaties.map((t) => t.id) ?? [], atWar: !!rel?.war,
        proposable: state.civs[viewer] ? proposableTreaties(state, viewer, civ.id) : [], canDeclareWar: why === null, warBlocker: why,
      };
    }
    out.push({
      slotId: s.id, civId: civ.id, civName: civ.name, playerName: s.playerName, controller: s.controller,
      homeSystemId: s.homeSystemId ?? state.player.homeSystemId, homeBodyId: s.homeBodyId ?? civ.homeBodyId,
      era: civ.era, population: civ.population, gdp: civ.derived.gdp, relation,
    });
  }
  return out;
}

/** Proposals sent or received by `civId`, newest first. */
export function playerProposalViews(state: GameState, civId: CivId): PlayerProposalView[] {
  const mp = state.multiplayer;
  if (!mp) return [];
  const out: PlayerProposalView[] = [];
  for (let i = mp.proposals.length - 1; i >= 0; i--) {
    const p = mp.proposals[i];
    if (p.from !== civId && p.to !== civId) continue;
    const t = p.terms;
    const summary = t.kind === 'trade' ? `${nameOf(state, p.from)} gives ${bundleText(t.give)}; ${nameOf(state, p.to)} gives ${bundleText(t.get)}.`
      : t.kind === 'treaty' ? `${findPlayerTreaty(t.treaty)?.name ?? t.treaty}: ${findPlayerTreaty(t.treaty)?.description ?? ''}`.trim()
        : `Peace between ${nameOf(state, p.from)} and ${nameOf(state, p.to)}.`;
    const blocker = p.to === civId && p.status === 'open' ? acceptBlocker(state, p) : p.status === 'invalid' ? p.note ?? 'No longer valid.' : null;
    out.push({
      id: p.id, from: p.from, fromName: nameOf(state, p.from), to: p.to, toName: nameOf(state, p.to), terms: structuredClone(t), summary,
      status: p.status, createdAge: p.createdAge, expiresAge: p.expiresAge, canAccept: p.to === civId && p.status === 'open' && blocker === null, blocker,
    });
  }
  return out;
}

/** Whether two player civilizations are allied (for renderers / UI colouring). */
export const allied = (state: GameState, a: CivId, b: CivId): boolean => hasTreaty(relationOf(state, a, b), 'alliance');
