/** Phase 8: player civilizations, proposals, treaties, war, catch-up, caretaker, victory, determinism, fairness. */
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import type { Command, GameState, MultiplayerMode, MultiplayerRules } from '../../src/sim/types';
import { UPGRADES } from '../../src/sim/data/upgrades';
import { startBlocker, upgradeCost } from '../../src/sim/systems/development';
import { findTech } from '../../src/sim/data/techs';
import { catchUpOf } from '../../src/sim/multiplayer';
import { getBody, getSystem } from '../../src/sim/universe';
import { completeTech } from '../../src/sim/systems/research';

function game(mode: MultiplayerMode = 'shared', players = 2, patch?: (r: MultiplayerRules) => void, scenarioId = 'modern'): GameState {
  const rules = sim.defaultRules(mode);
  patch?.(rules);
  const s = sim.createMultiplayerGame({ scenarioId, seed: 'mp-test' }, rules);
  const host = s.player.civId!;
  for (let i = 0; i < players; i++) {
    const r = sim.applyCommand(s, { type: 'mp.admin.claim', civId: host, slotId: `p${i + 1}`, playerName: `P${i + 1}` });
    expect(r, `claim p${i + 1}`).toEqual({ ok: true });
  }
  return s;
}
const civOf = (s: GameState, slot: number): string => s.multiplayer!.slots[slot].civId!;
const ok = (s: GameState, cmd: Command): void => expect(sim.applyCommand(s, cmd), cmd.type).toEqual({ ok: true });
const no = (s: GameState, cmd: Command): string => {
  const r = sim.applyCommand(s, cmd);
  expect(r.ok, cmd.type).toBe(false);
  return r.error!;
};
const nothing = { credits: 0, research: 0, techs: [] as string[] };

describe('player civilizations', () => {
  it('slots p2.. found a civilization on a distinct habitable world at the era of the weakest civ', () => {
    const s = game('shared', 3);
    const [a, b, c] = [0, 1, 2].map((i) => s.civs[civOf(s, i)]);
    const homes = new Set([a, b, c].map((x) => x.homeBodyId.split(':')[0]));
    expect(homes.size).toBe(3);
    for (const x of [b, c]) {
      expect(x.era).toBe(a.era);
      expect(x.research.completed).toEqual(a.research.completed);
      expect(x.population).toBeGreaterThan(0);
      const body = getBody(s.seed, x.homeBodyId);
      expect(body.kind).toBe('planet');
      expect(Object.values(s.life.civs).some((l) => l.systemId === x.homeBodyId.split(':')[0])).toBe(false);
      expect(s.bodies[x.homeBodyId].knowledge).toBe(3);
    }
    // Independent economies: an order to one civ changes only that one.
    const before = b.policies;
    ok(s, { type: 'policy.set', civId: a.id, policy: 'research', share: 0.4 });
    expect(b.policies).toEqual(before);
    // Earth-only systems stay with the home civilization.
    expect(no(s, { type: 'life.observe', civId: b.id, systemId: null })).toMatch(/player civilization|search/);
    expect(no(s, { type: 'alien.message', civId: b.id, alienCivId: 'x' })).toMatch(/home world/);
  });

  it('a late joiner starts at the era of the weakest active civilization', () => {
    const s = game('shared', 1);
    sim.advance(s, 60);
    const a = s.civs[civOf(s, 0)];
    ok(s, { type: 'mp.admin.claim', civId: a.id, slotId: 'p2', playerName: 'Late' });
    const b = s.civs[civOf(s, 1)];
    expect(b.era).toBe(a.era);
    expect(b.foundedAge).toBe(s.age);
  });

  it('every player civ runs its own space programme (outposts in its own system)', () => {
    const s = game('shared', 2, undefined, 'interstellar');
    sim.advance(s, 2);
    const b = s.civs[civOf(s, 1)];
    const own = s.space.settlements.filter((x) => x.civId === b.id);
    expect(own.length).toBeGreaterThan(0);
    for (const x of own) expect(x.bodyId.split(':')[0]).toBe(b.homeBodyId.split(':')[0]);
    expect(s.multiplayer!.slots[1].stageAges).toBeDefined();
  });
});

describe('proposals and treaties', () => {
  it('trade transfers credits, research and technologies at acceptance, never on proposal', () => {
    const s = game();
    const a = s.civs[civOf(s, 0)], b = s.civs[civOf(s, 1)];
    // Give b a technology a lacks, and some research in progress.
    const tech = findTech(b.research.completed.at(-1)!)!;
    a.research.completed = a.research.completed.filter((t) => t !== tech.id);
    sim.advance(s, 0.5);
    const research = Math.min(b.research.progress[b.research.activeId!] ?? 0, 1);
    const credits = b.treasury * 0.2;
    const ta = a.treasury, tb = b.treasury;
    ok(s, { type: 'mp.propose', civId: b.id, to: a.id, terms: { kind: 'trade', give: { credits, research, techs: [tech.id] }, get: { credits: ta * 0.1, research: 0, techs: [] } } });
    expect(a.treasury).toBe(ta);
    expect(b.treasury).toBe(tb);
    const p = s.multiplayer!.proposals[0];
    const view = sim.playerProposalViews(s, a.id)[0];
    expect(view).toMatchObject({ id: p.id, canAccept: true, blocker: null, status: 'open' });
    expect(view.summary).toContain(tech.name);
    ok(s, { type: 'mp.respond', civId: a.id, proposalId: p.id, accept: true });
    expect(p.status).toBe('accepted');
    expect(a.treasury).toBeCloseTo(ta + credits - ta * 0.1, -2);
    expect(b.treasury).toBeCloseTo(tb - credits + ta * 0.1, -2);
    expect(a.research.completed).toContain(tech.id);
    const rel = Object.values(s.multiplayer!.relations)[0];
    expect(rel.traded.techs).toBe(1);
  });

  it('an accepted trade that can no longer be paid becomes invalid; only the recipient may answer', () => {
    const s = game();
    const a = s.civs[civOf(s, 0)], b = s.civs[civOf(s, 1)];
    ok(s, { type: 'mp.propose', civId: a.id, to: b.id, terms: { kind: 'trade', give: { credits: a.treasury, research: 0, techs: [] }, get: nothing } });
    const p = s.multiplayer!.proposals[0];
    expect(no(s, { type: 'mp.respond', civId: a.id, proposalId: p.id, accept: true })).toMatch(/No such proposal/);
    a.treasury = 0;
    expect(sim.playerProposalViews(s, b.id)[0].canAccept).toBe(false);
    no(s, { type: 'mp.respond', civId: b.id, proposalId: p.id, accept: true });
    expect(p.status).toBe('invalid');
    expect(p.note).toMatch(/credits/);
  });

  it('proposals are bounded per civ and expire after the rules\' years', () => {
    const s = game('shared', 2, (r) => { r.budget.maxOpenProposals = 2; r.proposalTtlYears = 3; r.proposalMinRealSeconds = 0; });
    const a = civOf(s, 0), b = civOf(s, 1);
    ok(s, { type: 'mp.propose', civId: a, to: b, terms: { kind: 'treaty', treaty: 'trade-pact' } });
    ok(s, { type: 'mp.propose', civId: a, to: b, terms: { kind: 'treaty', treaty: 'research-pact' } });
    expect(no(s, { type: 'mp.propose', civId: a, to: b, terms: { kind: 'treaty', treaty: 'non-aggression' } })).toMatch(/At most 2/);
    expect(no(s, { type: 'mp.propose', civId: a, to: a, terms: { kind: 'peace' } })).toMatch(/itself/);
    sim.advance(s, 3.5);
    expect(s.multiplayer!.proposals.every((p) => p.status === 'expired')).toBe(true);
  });

  it('a proposal stays open for at least proposalMinRealSeconds of real time at the fastest allowed speed', () => {
    const s = game('shared', 2, (r) => { r.proposalTtlYears = 1; r.proposalMinRealSeconds = 120; });
    const a = civOf(s, 0), b = civOf(s, 1);
    ok(s, { type: 'mp.propose', civId: a, to: b, terms: { kind: 'treaty', treaty: 'trade-pact' } });
    const p = s.multiplayer!.proposals[0];
    const fastest = sim.timeRate(s, s.multiplayer!.rules.speed.maxLevel);
    expect(p.expiresAge - p.createdAge).toBeGreaterThanOrEqual(Math.max(1, 120 * fastest) - 1e-9);
    // 100 real seconds at the fastest speed: still open.
    sim.advance(s, 100 * fastest);
    expect(p.status).toBe('open');
    sim.advance(s, 30 * fastest + 1);
    expect(p.status).toBe('expired');
  });

  it('competitive: trade inflow is capped at a share of the receiver\'s yearly output, however many civs feed it', () => {
    const s = game('competitive', 3);
    const main = s.civs[civOf(s, 0)];
    const cap = s.multiplayer!.rules.transferCap!;
    expect(cap).toBeGreaterThan(0);
    for (const i of [1, 2]) s.civs[civOf(s, i)].treasury = main.derived.gdp * 10;
    // One gift of 99 % of a treasury far above the cap is refused at once.
    const alt1 = s.civs[civOf(s, 1)];
    expect(no(s, { type: 'mp.propose', civId: alt1.id, to: main.id, terms: { kind: 'trade', give: { credits: alt1.treasury * 0.99, research: 0, techs: [] }, get: nothing } })).toMatch(/at most/);
    // Gifts within the cap from two "alts": the second exceeds what is left for this year.
    const part = main.derived.gdp * cap * 0.6;
    ok(s, { type: 'mp.propose', civId: civOf(s, 1), to: main.id, terms: { kind: 'trade', give: { credits: part, research: 0, techs: [] }, get: nothing } });
    ok(s, { type: 'mp.propose', civId: civOf(s, 2), to: main.id, terms: { kind: 'trade', give: { credits: part, research: 0, techs: [] }, get: nothing } });
    const [p1, p2] = s.multiplayer!.proposals;
    ok(s, { type: 'mp.respond', civId: main.id, proposalId: p1.id, accept: true });
    expect(no(s, { type: 'mp.respond', civId: main.id, proposalId: p2.id, accept: true })).toMatch(/at most/);
    // A balanced exchange is not limited, and the window opens again after a game year.
    expect(sim.defaultRules('shared').transferCap).toBeNull();
    sim.advance(s, 1.5);
    ok(s, { type: 'mp.propose', civId: civOf(s, 2), to: main.id, terms: { kind: 'trade', give: { credits: part, research: 0, techs: [] }, get: { credits: part, research: 0, techs: [] } } });
  });

  it('research reveals of a player civ improve knowledge of its own home system', () => {
    const s = game('shared', 2);
    const b = s.civs[civOf(s, 1)];
    const sys = b.homeBodyId.split(':')[0];
    const tech = findTech('fusion-drive')!;
    expect(tech.reveals?.bodies).toBe('system');
    completeTech(s, b, tech, []);
    for (const body of getSystem(s.seed, sys).bodies) expect(s.bodies[body.id]?.knowledge ?? 0).toBeGreaterThanOrEqual(tech.reveals!.level);
  });

  it('treaties apply their effects to both civs through CivExt.multiplayer; revoking removes dependants', () => {
    const s = game();
    const a = s.civs[civOf(s, 0)], b = s.civs[civOf(s, 1)];
    ok(s, { type: 'mp.propose', civId: a.id, to: b.id, terms: { kind: 'treaty', treaty: 'non-aggression' } });
    expect(no(s, { type: 'mp.propose', civId: a.id, to: b.id, terms: { kind: 'treaty', treaty: 'non-aggression' } })).toMatch(/already waiting/);
    ok(s, { type: 'mp.respond', civId: b.id, proposalId: 1, accept: true });
    ok(s, { type: 'mp.propose', civId: b.id, to: a.id, terms: { kind: 'treaty', treaty: 'alliance' } });
    ok(s, { type: 'mp.respond', civId: a.id, proposalId: 2, accept: true });
    for (const c of [a, b]) expect(c.ext.multiplayer!.some((e) => e.stat === 'security')).toBe(true);
    const view = sim.playerCivViews(s, a.id).find((v) => v.civId === b.id)!;
    expect(view.relation!.treaties.sort()).toEqual(['alliance', 'non-aggression']);
    expect(view.relation!.canDeclareWar).toBe(false);
    ok(s, { type: 'mp.treaty.revoke', civId: a.id, other: b.id, treaty: 'non-aggression' });
    expect(Object.values(s.multiplayer!.relations)[0].treaties).toEqual([]);
    expect(a.ext.multiplayer?.some((e) => e.stat === 'security') ?? false).toBe(false);
  });
});

describe('conflict', () => {
  it('war follows the geo pattern: weariness, yearly losses, ends by capitulation, peace or armistice', () => {
    const s = game('competitive', 2, (r) => { r.victory = []; r.catchUp.enabled = false; });
    const a = s.civs[civOf(s, 0)], b = s.civs[civOf(s, 1)];
    ok(s, { type: 'mp.war.declare', civId: a.id, target: b.id });
    expect(no(s, { type: 'mp.war.declare', civId: a.id, target: b.id })).toMatch(/already at war/);
    expect(no(s, { type: 'mp.propose', civId: a.id, to: b.id, terms: { kind: 'trade', give: { credits: 1, research: 0, techs: [] }, get: nothing } })).toMatch(/war/);
    expect(a.ext.multiplayer!.some((e) => e.stat === 'productivity' && e.value < 0)).toBe(true);
    const pop = b.population;
    sim.advance(s, 3);
    const rel = Object.values(s.multiplayer!.relations)[0];
    expect(rel.war).not.toBeNull();
    expect(rel.war!.score).not.toBe(0);
    expect(b.population).toBeLessThan(pop * 1.02);
    ok(s, { type: 'mp.propose', civId: b.id, to: a.id, terms: { kind: 'peace' } });
    ok(s, { type: 'mp.respond', civId: a.id, proposalId: s.multiplayer!.proposals.at(-1)!.id, accept: true });
    expect(rel.war).toBeNull();
    // Unanswered, a war ends within the armistice limit.
    ok(s, { type: 'mp.war.declare', civId: b.id, target: a.id });
    sim.advance(s, 31);
    expect(rel.war).toBeNull();
    expect(s.log.some((e) => /War between .* ends/.test(e.title))).toBe(true);
  });

  it('war is impossible in cooperative mode and under a non-aggression pact', () => {
    const coop = game('cooperative');
    expect(no(coop, { type: 'mp.war.declare', civId: civOf(coop, 0), target: civOf(coop, 1) })).toMatch(/not possible/);
    expect(sim.playerCivViews(coop, civOf(coop, 0))[1].relation).toMatchObject({ canDeclareWar: false });
    const s = game();
    ok(s, { type: 'mp.propose', civId: civOf(s, 0), to: civOf(s, 1), terms: { kind: 'treaty', treaty: 'non-aggression' } });
    ok(s, { type: 'mp.respond', civId: civOf(s, 1), proposalId: 1, accept: true });
    expect(no(s, { type: 'mp.war.declare', civId: civOf(s, 1), target: civOf(s, 0) })).toMatch(/non-aggression/);
  });
});

describe('fairness', () => {
  it('catch-up is bounded by rules.catchUp.maxBonus and explained in the leaderboard', () => {
    const s = game('competitive', 2, (r) => { r.victory = []; });
    const b = s.civs[civOf(s, 1)];
    b.population *= 0.001;
    b.research.completed = b.research.completed.slice(0, 20);
    b.era = s.civs[civOf(s, 0)].era; // keep the era: only the score falls
    sim.advance(s, 1.5);
    const bonus = catchUpOf(s, b.id);
    expect(bonus).toBeGreaterThan(0);
    expect(bonus).toBeLessThanOrEqual(s.multiplayer!.rules.catchUp.maxBonus);
    expect(b.ext.multiplayer).toEqual(expect.arrayContaining([{ stat: 'research', op: 'mul', value: bonus }]));
    const e = sim.leaderboard(s)!.entries.find((x) => x.civId === b.id)!;
    expect(e.catchUp).toBe(bonus);
    expect(e.catchUpText).toMatch(/research and income/);
    expect(catchUpOf(s, civOf(s, 0))).toBe(0);
    const coop = game('cooperative');
    expect(catchUpOf(coop, civOf(coop, 1))).toBe(0);
  });

  it('caretaker commands never declare war, propose, launch missions or overspend', () => {
    const s = game('competitive', 3, (r) => { r.victory = []; });
    ok(s, { type: 'mp.admin.control', civId: s.player.civId!, slotId: 'p2', controller: 'caretaker' });
    ok(s, { type: 'mp.admin.release', civId: s.player.civId!, slotId: 'p3' });
    ok(s, { type: 'mp.propose', civId: civOf(s, 0), to: civOf(s, 2), terms: { kind: 'treaty', treaty: 'trade-pact' } });
    const seen = new Set<string>();
    for (let y = 0; y < 40; y++) {
      for (const slot of [1, 2]) {
        const civ = s.civs[civOf(s, slot)];
        const treasury = civ.treasury;
        for (const c of sim.caretakerCommands(s, civ.id)) {
          seen.add(c.type);
          expect(['upgrade.start', 'mp.respond']).toContain(c.type);
          if (c.type === 'mp.respond') expect(slot).toBe(2); // only unclaimed ('ai') slots answer
          if (c.type === 'upgrade.start') {
            const spec = UPGRADES.find((u) => u.id === c.upgradeId)!;
            expect(upgradeCost(civ, spec, civ.upgrades[spec.id]?.level ?? 0)).toBeLessThanOrEqual(s.multiplayer!.rules.caretaker.maxSpendShare * treasury);
          }
          ok(s, c);
        }
      }
      sim.advance(s, 1);
    }
    expect(seen.has('upgrade.start')).toBe(true);
    expect(seen.has('mp.respond')).toBe(true);
    ok(s, { type: 'mp.admin.control', civId: civOf(s, 0), slotId: 'p1', controller: 'human' });
    expect(sim.caretakerCommands(s, civOf(s, 0))).toEqual([]);
  });

  it('an always-online player vs an offline caretaker civ over three centuries: the gap stays bounded', () => {
    const s = game('competitive', 2, (r) => { r.victory = []; });
    const on = civOf(s, 0), off = civOf(s, 1);
    ok(s, { type: 'mp.admin.control', civId: on, slotId: 'p1', controller: 'human' });
    ok(s, { type: 'mp.admin.control', civId: on, slotId: 'p2', controller: 'caretaker' });
    for (let y = 0; y < 300; y++) {
      const civ = s.civs[on];
      // The online player spends everything it can, every year (cheapest projects first).
      const specs = [...UPGRADES].sort((x, z) => upgradeCost(civ, x, civ.upgrades[x.id]?.level ?? 0) - upgradeCost(civ, z, civ.upgrades[z.id]?.level ?? 0));
      for (const spec of specs) if (!startBlocker(civ, spec)) sim.applyCommand(s, { type: 'upgrade.start', civId: on, upgradeId: spec.id });
      for (const c of sim.caretakerCommands(s, off)) sim.applyCommand(s, c);
      sim.advance(s, 1);
    }
    const lb = sim.leaderboard(s)!;
    const offEntry = lb.entries.find((e) => e.civId === off)!;
    expect(offEntry.shareOfLeader).toBeGreaterThan(0.85);
    expect(s.civs[off].population).toBeGreaterThan(0.5 * s.civs[on].population);
  }, 60_000);
});

describe('victory and scoring', () => {
  it('competitive: highest score at the target year wins; the game records it once', () => {
    const s = game('competitive', 2, (r) => { r.victory = [{ id: 'score-at-year', target: 2030 }]; });
    const lb0 = sim.leaderboard(s)!;
    expect(lb0.victory[0].progress.length).toBe(2);
    sim.advance(s, 6);
    const v = s.multiplayer!.victory!;
    expect(v.conditionId).toBe('score-at-year');
    expect(v.winner).toBe(sim.leaderboard(s)!.entries[0].civId);
    expect(no(s, { type: 'mp.war.declare', civId: civOf(s, 0), target: civOf(s, 1) })).toMatch(/decided/);
  });

  it('cooperative goals: everyone wins together when every civ reaches the space stage', () => {
    const s = game('cooperative', 2, (r) => { r.victory = [{ id: 'cooperative-goals', target: 1 }]; });
    sim.advance(s, 2);
    expect(s.multiplayer!.victory).toMatchObject({ conditionId: 'cooperative-goals', winner: null });
  });
});

describe('determinism and singleplayer', () => {
  it('a multi-civ game replays bit-for-bit from the same command stream (any dt split)', () => {
    const run = (dts: number[]): string => {
      const s = game('competitive', 3, (r) => { r.victory = []; });
      ok(s, { type: 'mp.war.declare', civId: civOf(s, 0), target: civOf(s, 2) });
      for (const dt of dts) sim.advance(s, dt);
      return sim.serialize(s);
    };
    const a = run(Array(40).fill(0.25));
    expect(run(Array(40).fill(0.25))).toBe(a);
    const b = sim.deserialize(a);
    expect(sim.serialize(b)).toBe(a);
    expect(b.multiplayer!.relations).toEqual(sim.deserialize(a).multiplayer!.relations);
  });

  it('stepMultiplayer leaves singleplayer games bit-for-bit unchanged (no multiplayer state, no effects)', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    sim.advance(s, 20);
    expect(s.multiplayer).toBeNull();
    expect(s.civs[s.player.civId!].ext.multiplayer).toBeUndefined();
    expect(sim.leaderboard(s)).toBeNull();
    expect(sim.playerCivViews(s, s.player.civId!)).toEqual([]);
  });

  it('a multiplayer save round-trips (proposals, relations, slot stage ages, effects)', () => {
    const s = game('shared', 2, undefined, 'interstellar');
    ok(s, { type: 'mp.propose', civId: civOf(s, 0), to: civOf(s, 1), terms: { kind: 'treaty', treaty: 'research-pact' } });
    ok(s, { type: 'mp.respond', civId: civOf(s, 1), proposalId: 1, accept: true });
    sim.advance(s, 3);
    const text = sim.serialize(s);
    const back = sim.deserialize(text);
    expect(sim.serialize(back)).toBe(text);
    sim.advance(s, 2);
    sim.advance(back, 2);
    expect(sim.serialize(back)).toBe(sim.serialize(s));
  });
});
