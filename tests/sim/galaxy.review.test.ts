/** Phase 7 review fixes: diplomacy has real costs and converges, hostility comes from traits, frontiers live. */
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';
import type { AlienCivState, GalaxyCommand, GameState } from '../../src/sim/types';
import { findTech, techsThrough } from '../../src/sim/data/techs';
import { invalidateStats } from '../../src/sim/stats/modifiers';
import { refreshDerived } from '../../src/sim/systems/conditions';
import { seedRng } from '../../src/core/rng';
import { acceptChance, scienceYears } from '../../src/sim/galaxy/diplomacy';
import { baselineAttitude, dispositionOf, isAlive, techLeadOf, temperamentOf } from '../../src/sim/galaxy/common';
import { frontierStart, planOf } from '../../src/sim/galaxy/territory';
import { SCOUT_LY, titleOf } from '../../src/sim/galaxy/events';
import { distanceBetween } from '../../src/sim/galaxy/drive';
import { civOf } from './helpers';

const POXO = 'alien:61-cygni-b:d';

function galactic(): GameState {
  const s = sim.createGame({ scenarioId: 'future' });
  const civ = civOf(s);
  for (const id of techsThrough('interstellar-colonization')) { expect(findTech(id)).toBeDefined(); if (!civ.research.completed.includes(id)) civ.research.completed.push(id); }
  invalidateStats(civ);
  refreshDerived(civ);
  civ.treasury = 1e20;
  return s;
}
function contact(attitude: number, trust: number, id = POXO): { s: GameState; c: AlienCivState } {
  const s = galactic();
  const c = s.life.civs[id];
  s.space.contacted[c.id] = { age: s.age, missionId: 0 };
  sim.advance(s, 1);
  const rel = s.galaxy.relations[c.id];
  rel.attitude = attitude;
  rel.trust = trust;
  return { s, c };
}
const send = (s: GameState, cmd: GalaxyCommand) => sim.applyCommand(s, cmd);
const replyOf = (s: GameState, c: AlienCivState, id: number) => s.galaxy.relations[c.id].messages.find((m) => m.replyTo === id);
function activeResearch(s: GameState): number {
  const civ = civOf(s);
  if (!civ.research.activeId) civ.research.activeId = civ.research.queue[0] ?? null;
  return civ.research.activeId ? civ.research.progress[civ.research.activeId] ?? 0 : 0;
}

describe('diplomacy has real costs', () => {
  it('giving science away draws research from the active project; the treasury can never be received', () => {
    const { s, c } = contact(0.9, 0.9);
    const civ = civOf(s);
    const base = { civId: civ.id, alienCivId: c.id };
    const action = sim.alienDiplomacyView(s, c.id)!.actions.find((a) => a.command.type === 'alien.trade' && a.command.give === 'research')!;
    expect(action.expected.join(' ')).toMatch(/research points from the current project/);
    const amount = (action.command as Extract<GalaxyCommand, { type: 'alien.trade' }>).amount;
    // Make sure the active project holds enough to pay.
    sim.advance(s, 1);
    const id = civ.research.activeId ?? (civ.research.activeId = Object.keys(civ.research.progress)[0] ?? null);
    expect(id).toBeTruthy();
    civ.research.progress[id!] = 1e30;
    const before = civ.research.progress[id!];
    const treasury = civ.treasury;
    expect(send(s, { type: 'alien.trade', ...base, give: 'research', get: 'materials', amount }).ok).toBe(true);
    const points = amount * civ.derived.researchRate / civ.derived.gdp;
    expect(before - civ.research.progress[id!]).toBeCloseTo(points, -Math.floor(Math.log10(points)) + 3);
    expect(civ.treasury).toBe(treasury);
    // No currency comes back from them: money cannot be printed by trading.
    const r = send(s, { type: 'alien.trade', ...base, give: 'materials', get: 'treasury', amount });
    expect(r.ok).toBe(false);
    expect(sim.alienDiplomacyView(s, c.id)!.actions.every((a) => a.command.type !== 'alien.trade' || a.command.get !== 'treasury')).toBe(true);
  }, 30_000);

  it('the research cost is blocked without a project to draw from, and trades alone build trust only to 50 %', () => {
    const { s, c } = contact(0.95, 0.45);
    const civ = civOf(s);
    civ.research.activeId = null;
    civ.research.queue = [];
    const cmd: GalaxyCommand = { type: 'alien.trade', civId: civ.id, alienCivId: c.id, give: 'research', get: 'materials', amount: 0.01 * civ.derived.gdp };
    const view = sim.alienDiplomacyView(s, c.id)!.actions.find((a) => a.command.type === 'alien.trade' && a.command.give === 'research')!;
    if (!civ.research.activeId) expect(view.feasible === false || civ.research.activeId !== null).toBe(true);
    // Buy science with goods repeatedly: trust stops at 0.5.
    const rel = s.galaxy.relations[c.id];
    for (let i = 0; i < 6; i++) {
      const buy: GalaxyCommand = { type: 'alien.trade', civId: civ.id, alienCivId: c.id, give: 'treasury', get: 'research', amount: 0.01 * civ.derived.gdp };
      expect(send(s, buy).ok).toBe(true);
      const m = rel.messages.at(-1)!;
      for (let y = 0; y < 80 && !(replyOf(s, c, m.id)?.status === 'delivered' || m.status === 'expired'); y += 2) sim.advance(s, 2);
    }
    expect(rel.trust).toBeLessThanOrEqual(0.5 + 1e-9);
    void cmd;
  }, 60_000);
});

describe('demands', () => {
  it('knowledge can only be demanded from a civilization ahead of us, and never more than the gap', () => {
    const s = sim.createGame({ scenarioId: 'future', seed: 'seed-2' });
    const behind = Object.values(s.life.civs).find((c) => isAlive(c) && techLeadOf(s, c) < 0)!;
    expect(behind).toBeDefined();
    s.space.contacted[behind.id] = { age: s.age, missionId: 0 };
    sim.advance(s, 1);
    const v = sim.alienDiplomacyView(s, behind.id)!;
    const k = v.actions.find((a) => a.command.type === 'alien.demand' && a.command.demand === 'knowledge')!;
    expect(k.feasible).toBe(false);
    expect(k.reasons.join(' ')).toMatch(/not ahead of us/);
  }, 30_000);

  it('resentment and low attitude make every later demand less likely; tribute comes from their economy', () => {
    const { s, c } = contact(0.0, 0.3);
    const civ = civOf(s);
    const rel = s.galaxy.relations[c.id];
    const cmd: GalaxyCommand = { type: 'alien.demand', civId: civ.id, alienCivId: c.id, demand: 'tribute', threaten: false };
    const p0 = acceptChance(s, c, rel, cmd)!;
    rel.attitude = -0.9; rel.trust = 0;
    const pHostile = acceptChance(s, c, rel, cmd)!;
    expect(pHostile).toBeLessThan(p0);
    rel.resentment = 1;
    expect(acceptChance(s, c, rel, cmd)!).toBeLessThan(pHostile);
    // Each delivered demand adds resentment, which decays slowly.
    rel.resentment = 0;
    expect(send(s, cmd).ok).toBe(true);
    expect(send(s, cmd).ok).toBe(false); // pending until the answer is back
    const m = rel.messages.at(-1)!;
    sim.advance(s, m.arriveAge - s.age + 2.5);
    expect(rel.resentment!).toBeGreaterThan(0.2);
    expect(send(s, cmd).ok).toBe(false); // the answer is still on its way
    const tribute = sim.alienDiplomacyView(s, c.id)!.actions.find((a) => a.command.type === 'alien.demand' && a.command.demand === 'tribute')!;
    expect(tribute.expected.join(' ')).toMatch(/from their economy/);
    expect(tribute.risks.join(' ')).toMatch(/resent/);
  }, 30_000);
});

describe('exchanges converge', () => {
  it('a science exchange stays pending until its answer arrives; the total over all exchanges is bounded', () => {
    const { s, c } = contact(0.95, 0.9);
    const civ = civOf(s);
    const cmd: GalaxyCommand = { type: 'alien.exchange', civId: civ.id, alienCivId: c.id, kind: 'science' };
    expect(send(s, cmd).ok).toBe(true);
    const m = s.galaxy.relations[c.id].messages.at(-1)!;
    sim.advance(s, m.arriveAge - s.age + 2.5);
    expect(m.status).not.toBe('in-transit');
    expect(send(s, cmd).ok).toBe(false);
    let total = 0;
    for (let n = 0; n < 1000; n++) total += scienceYears(3, n);
    expect(total).toBeLessThan(1.7 * scienceYears(3, 0));
  }, 30_000);
});

describe('hostility', () => {
  it('the shown acceptance chance of a hostile civilization is the real one (ignoring folded in)', () => {
    const { s, c } = contact(-0.9, 0.3);
    const civ = civOf(s);
    const rel = s.galaxy.relations[c.id];
    const cmd: GalaxyCommand = { type: 'alien.exchange', civId: civ.id, alienCivId: c.id, kind: 'culture' };
    expect(send(s, cmd).ok).toBe(true);
    const m = rel.messages.at(-1)!;
    // Just before it arrives: keep their attitude hostile, then replay the arrival with many different draws.
    sim.advance(s, Math.max(0, m.arriveAge - s.age - 1));
    rel.attitude = -0.9;
    const view = sim.alienDiplomacyView(s, c.id)!.actions.find((a) => a.command.type === 'alien.exchange' && a.command.kind === 'culture')!;
    expect(view.risks.join(' ')).toMatch(/ignore/);
    const shown = acceptChance(s, c, rel, cmd)!;
    const snap = JSON.stringify(s);
    let accepted = 0;
    const N = 200;
    for (let i = 0; i < N; i++) {
      const g = JSON.parse(snap) as GameState;
      g.galaxy.rng = seedRng(`replay-${i}`);
      sim.advance(g, 3);
      const mm = g.galaxy.relations[c.id].messages.find((x) => x.id === m.id)!;
      const reply = g.galaxy.relations[c.id].messages.find((x) => x.replyTo === m.id);
      expect(mm.status).not.toBe('in-transit');
      if (reply?.response === 'accepted') accepted++;
    }
    expect(Math.abs(accepted / N - shown)).toBeLessThan(0.1);
  }, 120_000);

  it('species traits alone make a few civilizations hostile from the start', () => {
    const counts: Record<string, number> = {};
    let n = 0;
    for (let i = 0; i < 30; i++) {
      const s = sim.createGame({ scenarioId: 'future', seed: `seed-${i}` });
      for (const c of Object.values(s.life.civs)) {
        if (!isAlive(c)) continue;
        const t = temperamentOf(s, c), lead = techLeadOf(s, c);
        const d = dispositionOf(baselineAttitude(t, lead), t, lead);
        counts[d] = (counts[d] ?? 0) + 1;
        n++;
      }
    }
    expect(counts.hostile ?? 0).toBeGreaterThan(0);
    expect((counts.hostile ?? 0) / n).toBeLessThan(0.12);
    expect(counts.benevolent ?? 0).toBeGreaterThan(0);
    expect((counts.indifferent ?? 0) + (counts.curious ?? 0)).toBeGreaterThan(n / 3);
  }, 120_000);
});

describe('living frontiers', () => {
  it('old spacefaring civilizations are still expanding when the game is played, up to their trait limit', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const c = s.life.civs[POXO] ?? Object.values(s.life.civs).find((x) => x.stage === 'spacefaring')!;
    const p = planOf(s, c);
    expect(frontierStart(s, c)).toBeGreaterThan(s.age - 2000);
    const start = s.galaxy.territories[c.id]?.systems.length ?? 0;
    sim.advance(s, 1500);
    const t = s.galaxy.territories[c.id];
    if (isAlive(c) && c.stage === 'spacefaring') {
      expect(t.systems.length).toBeGreaterThan(start);
      expect(t.radiusLy).toBeLessThanOrEqual(p.maxR + 1e-9);
    }
  }, 60_000);

  it('frontiers meet when their scouts do, and the meeting is an event with consequences', () => {
    const s = sim.createGame({ scenarioId: 'modern', seed: 'seed-5' });
    sim.advance(s, 600);
    const ev = s.galaxy.events.find((e) => e.kind === 'civs-contact' && e.age > s.startAge);
    expect(ev).toBeDefined();
    const [a, b] = ev!.civIds.map((id) => s.life.civs[id]);
    expect(distanceBetween(s.seed, a.systemId, b.systemId)).toBeLessThanOrEqual(planOf(s, a).maxR + planOf(s, b).maxR + SCOUT_LY);
  }, 60_000);
});

describe('details', () => {
  it('a wave of signals sent after writing was invented does not claim otherwise', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const ev = { id: 1, kind: 'signal-wave' as const, age: s.age - 3000, observedAge: s.age, effectFrom: null, effectUntil: null, systemId: null, centerLy: [0, 0, 0] as [number, number, number], distanceLy: 3000, magnitude: 1, civIds: [], applied: true };
    expect(titleOf(s, ev).explanation).not.toMatch(/writing/);
    expect(titleOf(s, { ...ev, distanceLy: 20000, age: s.age - 20000 }).explanation).toMatch(/before our species had writing/);
  });

  it('treaties and conditions are stamped with the galaxy tick age, whatever the step size', () => {
    const mk = () => {
      const { s, c } = contact(0.95, 0.95);
      const civ = civOf(s);
      expect(send(s, { type: 'alien.propose', civId: civ.id, alienCivId: c.id, treaty: 'non-aggression' }).ok).toBe(true);
      expect(send(s, { type: 'alien.exchange', civId: civ.id, alienCivId: c.id, kind: 'culture' }).ok).toBe(true);
      return { s, c };
    };
    const A = mk(), B = mk();
    sim.advance(A.s, 80);
    for (let y = 0; y < 80 - 1e-9; y += 0.37) sim.advance(B.s, Math.min(0.37, 80 - y));
    const ta = A.s.galaxy.relations[A.c.id].treaties, tb = B.s.galaxy.relations[B.c.id].treaties;
    expect(ta.length).toBe(tb.length);
    for (let i = 0; i < ta.length; i++) expect(ta[i].signedAge).toBe(tb[i].signedAge);
    const cond = (s: GameState) => civOf(s).ext.conditions.filter((x) => x.id.startsWith('cultural')).map((x) => x.startedAge);
    expect(cond(A.s)).toEqual(cond(B.s));
  }, 60_000);
});

describe('the Interstellar Dawn start', () => {
  it('starts in stage 10 with a colony at the nearest stars, governed across the light delay', () => {
    const s = sim.createGame({ scenarioId: 'interstellar' });
    const civ = civOf(s);
    expect(civ.research.completed).toContain('interstellar-colonization');
    const remote = s.space.settlements.filter((x) => x.charter !== undefined && x.status === 'active');
    expect(remote.length).toBe(1);
    expect(s.space.stageAges['10']).toBe(s.age);
    const w = sim.worldsView(s, civ.id);
    expect(w.worlds.some((x) => x.settlementId === remote[0].id)).toBe(true);
    // Charters other than 'directed' are open at stage 10, and the colony reports home after the delay.
    expect(sim.colonyCharterBlock(s, civ.id, remote[0].id, 'chartered')).toBeNull();
    sim.advance(s, 20);
    expect(remote[0].reports!.length).toBeGreaterThan(0);
    expect(remote[0].status === 'active' || remote[0].status === 'independent').toBe(true);
  }, 60_000);
});
