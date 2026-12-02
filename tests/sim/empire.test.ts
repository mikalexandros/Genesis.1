import { describe, expect, it } from 'vitest';
import { sim } from '@/sim';
import type { GameState } from '@/sim/types';

const DAY = 1 / 365.25;

function newEmpire(seed = 'empire-test'): GameState {
  return sim.createGame({ scenarioId: 'modern', seed, mode: 'empire' });
}

function days(s: GameState, n: number): void {
  for (let i = 0; i < n; i++) sim.advance(s, DAY);
}

describe('Empire mode', () => {
  it('is only created when asked for', () => {
    expect(sim.createGame({ scenarioId: 'modern', seed: 'x' }).empire).toBeUndefined();
    const s = newEmpire();
    expect(s.empire).toBeDefined();
    expect(s.empire!.planets['sol:earth'].owner).toBe('player');
  });

  it('runs slowly: the fastest speed is about a week per real second, never a year', () => {
    const s = newEmpire();
    const daysPerSecond = sim.timeRate(s, 4) * 365.25;
    expect(daysPerSecond).toBeGreaterThan(5);
    expect(daysPerSecond).toBeLessThan(10);
    expect(sim.timeRate(s, 0)).toBe(0);
    expect(sim.clock(s, 0).primary).toBe('1 Jan 2026');
  });

  it('travel takes realistic time and better rockets are faster', () => {
    const s = newEmpire();
    const e = s.empire!;
    e.research.done.push('s-tel0', 's-rkt2');
    days(s, 40); // the telescope finds Mars
    const mars = (): number => sim.empire.planetView(s, 'sol:mars')!.travelDays;
    const slow = mars();
    expect(slow).toBeGreaterThan(150); // about 7 months with a chemical rocket
    expect(sim.empire.planetView(s, 'sol:earth:moon')!.travelDays).toBeLessThan(5); // Apollo: 3 days
    e.research.done.push('s-rkt3', 's-rkt4');
    expect(mars()).toBeLessThan(slow / 3);
  });

  it('steps whole days independently of the frame size', () => {
    const a = newEmpire('same');
    const b = newEmpire('same');
    days(a, 200);
    for (let i = 0; i < 20; i++) sim.advance(b, 10 * DAY);
    expect(b.empire!.day).toBe(a.empire!.day);
    expect(b.empire!.money).toBeCloseTo(a.empire!.money, 6);
    expect(Object.keys(b.empire!.planets).sort()).toEqual(Object.keys(a.empire!.planets).sort());
  });

  it('starts with only Earth and the Moon; a telescope is needed for anything else', () => {
    const s = newEmpire();
    const found = sim.empire.planetViews(s).map((v) => v.info.id).sort();
    expect(found).toEqual(['sol:earth', 'sol:earth:moon']);
    expect(sim.empire.knowledge(s, 'sol:jupiter')).toBe(0);
    expect(sim.empire.knowledge(s, 'sol:mars')).toBe(0);
    expect(sim.empire.viewableSystems(s)).toEqual(['sol']);
    days(s, 100);
    expect(s.empire!.planets['sol:mars']).toBeUndefined(); // no telescope, no discoveries
    s.empire!.xp = 1000;
    expect(sim.empire.startResearch(s, 's-tel0').ok).toBe(true);
    days(s, 40);
    expect(s.empire!.planets['sol:mars']).toBeDefined();
    expect(s.empire!.planets['sol:venus']).toBeDefined();
    expect(s.empire!.planets['sol:mercury']).toBeUndefined();
    expect(sim.empire.knowledge(s, 'sol:mars')).toBe(3);
  });

  it('every world shows its environment and the survival gear it needs', () => {
    const s = newEmpire();
    const env = (id: string) => sim.empire.planetInfo(s.seed, id)!.env;
    expect(env('sol:earth')).toMatchObject({ habitabilityText: 'Like Earth', suitLevel: 0 });
    expect(env('sol:earth:moon').suitLevel).toBe(1);
    expect(env('sol:mars').tempC).toBeLessThan(-40);
    expect(env('sol:mars').suitLevel).toBe(2);
    expect(env('sol:mercury').suitLevel).toBe(3);
    expect(env('sol:venus').suitLevel).toBe(4);
    expect(env('sol:venus').hazards.map((h) => h.id)).toEqual(expect.arrayContaining(['pressure', 'greatHeat']));
    expect(env('sol:saturn:titan').suitLevel).toBe(4);
    expect(env('sol:jupiter:ganymede').suitLevel).toBe(3);
    for (const id of ['sol:mars', 'sol:venus', 'sol:earth:moon']) expect(env(id).habitability).toBeLessThan(env('sol:earth').habitability);
  });

  it('a planet in reach cannot be colonized or attacked without strong enough suits', () => {
    const s = newEmpire();
    const e = s.empire!;
    e.money = 1e6;
    e.resources = { metals: 1e4, fuel: 1e4, water: 1e4, helium3: 1e4, rare: 1e4, exotics: 0 };
    e.research.done.push('s-tel0', 's-tel1', 's-tel2', 's-rkt2', 's-rkt3');
    days(s, 150);
    const mars = sim.empire.planetView(s, 'sol:mars')!;
    expect(mars.reachable).toBe(true);
    expect(mars.survivable).toBe(false);
    expect(sim.empire.colonize(s, 'sol:mars').error).toMatch(/Heated suits/);
    e.soldiers = 2_000_000;
    expect(sim.empire.attack(s, 'sol:jupiter:ganymede').error).toMatch(/Radiation shielding/);
    e.research.done.push('l-suit2');
    expect(sim.empire.colonize(s, 'sol:mars').ok).toBe(true);
    expect(sim.empire.attack(s, 'sol:jupiter:ganymede').ok).toBe(false);
    e.research.done.push('l-suit3');
    expect(sim.empire.attack(s, 'sol:jupiter:ganymede').ok).toBe(true);
  });

  it('buys upgrades with money and costs rise per level', () => {
    const s = newEmpire();
    const before = s.empire!.money;
    const c1 = sim.empire.buildingViews(s).find((b) => b.def.id === 'factory')!.cost;
    expect(sim.empire.build(s, 'factory').ok).toBe(true);
    expect(s.empire!.money).toBe(before - c1);
    const c2 = sim.empire.buildingViews(s).find((b) => b.def.id === 'factory')!.cost;
    expect(c2).toBeGreaterThan(c1);
    expect(sim.empire.build(s, 'shipyard').ok).toBe(false); // needs research
    s.empire!.money = 0;
    expect(sim.empire.build(s, 'houses').ok).toBe(false);
  });

  it('research costs XP, takes days and a better telescope finds new planets one by one', () => {
    const s = newEmpire();
    s.empire!.xp = 1000;
    expect(sim.empire.startResearch(s, 's-rkt3').ok).toBe(false); // needs Mk II first
    expect(sim.empire.startResearch(s, 's-tel1').ok).toBe(false); // needs the observatory first
    s.empire!.research.done.push('s-tel0');
    const r = sim.empire.startResearch(s, 's-tel1');
    expect(r.ok).toBe(true);
    expect(sim.empire.startResearch(s, 'e-automation').ok).toBe(false); // one at a time
    days(s, 60);
    expect(s.empire!.research.done).toContain('s-tel1');
    days(s, 30);
    expect(s.empire!.planets['sol:mercury']).toBeDefined();
    expect(s.empire!.planets['sol:jupiter']).toBeDefined();
    expect(s.empire!.planets['sol:saturn']).toBeUndefined();
  });

  it('rockets gate travel: Mars needs the Mk II rocket, which needs resources', () => {
    const s = newEmpire();
    s.empire!.money = 1e6;
    s.empire!.research.done.push('s-tel0', 'l-suit2');
    days(s, 20);
    expect(sim.empire.colonize(s, 'sol:mars').ok).toBe(false);
    expect(sim.empire.planetView(s, 'sol:mars')!.reachNote).toMatch(/Mk II/);
    s.empire!.xp = 1e4;
    s.empire!.resources.metals = 0;
    expect(sim.empire.startResearch(s, 's-rkt2').error).toMatch(/Metals/);
    s.empire!.resources.metals = 1000;
    s.empire!.resources.fuel = 1000;
    expect(sim.empire.startResearch(s, 's-rkt2').ok).toBe(true);
    days(s, 80);
    expect(sim.empire.colonize(s, 'sol:mars').ok).toBe(true);
    const travel = s.empire!.missions[0].arriveDay - s.empire!.day;
    days(s, travel);
    expect(s.empire!.planets['sol:mars'].owner).toBe('player');
    expect(sim.empire.economyView(s)!.resourcesPerDay.water).toBeGreaterThan(0);
  });

  it('a strong army conquers an enemy planet; a weak one loses', () => {
    const win = newEmpire();
    const e = win.empire!;
    e.research.done.push('s-tel0', 's-tel1', 's-tel2', 's-rkt2', 's-rkt3', 'l-suit2', 'l-suit3');
    days(win, 120);
    expect(e.planets['sol:jupiter:ganymede']?.owner).toBe('outlaws');
    e.soldiers = 2_000_000;
    expect(sim.empire.attack(win, 'sol:jupiter:ganymede').ok).toBe(true);
    expect(e.soldiers).toBe(0);
    days(win, e.missions[0].arriveDay - e.day);
    expect(e.planets['sol:jupiter:ganymede'].owner).toBe('player');
    expect(e.soldiers).toBeGreaterThan(0);

    const lose = newEmpire();
    const l = lose.empire!;
    l.research.done.push('s-tel0', 's-tel1', 's-tel2', 's-rkt2', 's-rkt3', 'l-suit2', 'l-suit3');
    days(lose, 120);
    l.soldiers = 1000;
    const def = l.planets['sol:jupiter:ganymede'].defense;
    expect(sim.empire.planetView(lose, 'sol:jupiter:ganymede')!.attack!.chance).toBeLessThan(0.05);
    // The outcome is random, but with ~0 chance it is a defeat.
    sim.empire.attack(lose, 'sol:jupiter:ganymede');
    days(lose, l.missions[0].arriveDay - l.day);
    expect(l.planets['sol:jupiter:ganymede'].owner).toBe('outlaws');
    expect(l.planets['sol:jupiter:ganymede'].defense).toBeLessThan(def * 1.1);
  });

  it('barracks train soldiers only up to their capacity', () => {
    const s = newEmpire();
    const e = s.empire!;
    e.money = 1e9;
    sim.empire.build(s, 'barracks');
    e.soldiers = 0;
    days(s, 200);
    expect(e.soldiers).toBe(20_000);
  });

  it('round-trips through a save', () => {
    const s = newEmpire();
    sim.empire.build(s, 'factory');
    days(s, 40);
    const back = sim.deserialize(sim.serialize(s));
    expect(back.empire).toEqual(s.empire);
    days(back, 10);
    expect(back.empire!.day).toBe(50);
  });

  it('a long game stays sane: progress over years, no runaway numbers', () => {
    const s = newEmpire('long');
    const E = sim.empire;
    const order = ['s-tel0', 'l-suit2', 's-tel1', 's-rkt2', 'e-automation', 'm-training', 's-tel2', 'm-warships', 's-rkt3', 'l-suit3', 'e-urban', 'e-mining', 'm-armor', 's-tel3', 'e-science', 'm-lasers', 's-rkt4'];
    for (let d = 0; d < 365 * 3; d++) {
      sim.advance(s, DAY);
      const e = s.empire!;
      const cheapest = E.buildingViews(s).filter((b) => !b.blocked).sort((a, b) => a.cost - b.cost)[0];
      if (cheapest && e.money > cheapest.cost * 1.2) E.build(s, cheapest.def.id);
      if (!e.research.active) for (const r of order) if (E.startResearch(s, r).ok) break;
      for (const v of E.planetViews(s)) {
        if (v.colonize?.ok) E.colonize(s, v.info.id);
        else if (v.survey?.ok) E.survey(s, v.info.id);
        else if (v.startMining?.ok) E.startMining(s, v.info.id);
        if (v.attack?.ok && v.attack.chance > 0.85) E.attack(s, v.info.id);
      }
    }
    const e = s.empire!;
    expect(Number.isFinite(e.money) && e.money >= 0).toBe(true);
    expect(e.research.done).toContain('s-rkt3');
    // Even a perfect player has not left the solar system after three years.
    expect(e.research.done).not.toContain('s-rkt5');
    expect(Object.values(e.planets).filter((p) => p.owner === 'player').length).toBeGreaterThanOrEqual(5);
  });

  it('never draws planets of other stars that were not discovered (tracked or not)', () => {
    for (const seed of ['a', 'x', 'empire-test']) {
      const s = newEmpire(seed);
      for (const id of ['barnards-star', 'proxima-centauri', 'epsilon-eridani', 'tau-ceti']) {
        const sys = sim.system(s, id);
        expect(sim.empire.knowledge(s, sys.star.id)).toBe(3);
        for (const b of sys.bodies) expect(sim.empire.knowledge(s, b.id)).toBe(0);
      }
    }
  });

  it('gives every faction its own name', () => {
    for (const seed of ['a', 'x', 'b', 'c', 'empire-test']) {
      const names = Object.values(newEmpire(seed).empire!.factions).map((f) => f.name);
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it('rejects incomplete saves and repairs optional parts', () => {
    const s = newEmpire();
    const drop = (k: string): string => { const j = JSON.parse(sim.serialize(s)); delete j.empire[k]; return JSON.stringify(j); };
    expect(() => sim.deserialize(drop('population'))).toThrow(/Invalid save/);
    expect(() => sim.deserialize(drop('missions'))).toThrow(/Invalid save/);
    const repaired = sim.deserialize(drop('factions'));
    expect(Object.keys(repaired.empire!.factions).length).toBe(Object.keys(s.empire!.factions).length);
    days(repaired, 5);
    expect(Number.isFinite(repaired.empire!.money)).toBe(true);
  });

  it('an enemy planet under attack is still shown as an enemy with its strength', () => {
    const s = newEmpire();
    const e = s.empire!;
    e.research.done.push('s-tel0', 's-tel1', 's-tel2', 's-rkt2', 's-rkt3', 'l-suit2', 'l-suit3');
    days(s, 120);
    e.soldiers = 100_000;
    expect(sim.empire.attack(s, 'sol:jupiter:ganymede').ok).toBe(true);
    const v = sim.empire.planetView(s, 'sol:jupiter:ganymede')!;
    expect(v.status).toBe('enemy');
    expect(v.mission?.kind).toBe('attack');
  });

  it('reports no soldier training once the barracks are full', () => {
    const s = newEmpire();
    s.empire!.money = 1e9;
    sim.empire.build(s, 'barracks');
    s.empire!.soldiers = 20_000;
    expect(sim.empire.economyView(s)!.soldiersPerDay).toBe(0);
  });

  it('resources are unknown until a survey ship gets there; then you choose to mine', () => {
    const s = newEmpire();
    const E = sim.empire;
    const moon = 'sol:earth:moon';
    let v = E.planetView(s, moon)!;
    expect(v.surveyed).toBe(false);
    expect(v.startMining).toBeNull();
    expect(E.startMining(s, moon).ok).toBe(false);
    expect(E.survey(s, moon).ok).toBe(true);
    expect(E.survey(s, moon).ok).toBe(false); // already on its way
    days(s, 5);
    v = E.planetView(s, moon)!;
    expect(v.surveyed).toBe(true);
    expect(v.startMining?.ok).toBe(true);
    const he3 = s.empire!.resources.helium3;
    expect(E.startMining(s, moon).ok).toBe(true);
    expect(E.planetView(s, moon)!.mining).not.toBeNull();
    days(s, 30);
    // The cargo ship flies back and forth and brings Helium-3 home.
    expect(s.empire!.resources.helium3).toBeGreaterThan(he3 + 5);
    expect(s.empire!.planets[moon].mining!.trips).toBeGreaterThan(2);
    expect(E.economyView(s)!.miningPerDay.helium3).toBeGreaterThan(0);
    expect(E.stopMining(s, moon).ok).toBe(true);
    expect(s.empire!.planets[moon].mining).toBeUndefined();
  });

  it('a cargo ship only carries so much per trip', () => {
    const s = newEmpire();
    const E = sim.empire;
    const e = s.empire!;
    e.research.done.push('s-tel0', 's-rkt2');
    e.money = 1e6;
    e.resources = { metals: 1e4, fuel: 1e4, water: 1e4, helium3: 1e4, rare: 1e4, exotics: 0 };
    days(s, 40);
    e.planets['sol:mars'].surveyed = true;
    expect(E.startMining(s, 'sol:mars').ok).toBe(true);
    const m = E.planetView(s, 'sol:mars')!.mining!;
    expect(m.capacity).toBe(60);
    // Mars is months away: the ship brings home much less than the mine digs.
    expect(m.deliveredPerDay).toBeLessThan(E.planetView(s, 'sol:mars')!.info.yields.metals!);
    expect(m.deliveredPerDay).toBeCloseTo(60 / m.roundTripDays, 5);
    days(s, m.roundTripDays + 2);
    const after = E.planetView(s, 'sol:mars')!.mining!;
    expect(after.trips).toBe(1);
    // The rest piles up at the mine.
    const waiting = Object.values(after.stock).reduce((n, x) => n + x, 0);
    expect(waiting).toBeGreaterThan(100);
  });

  it('higher upgrade levels need rarer resources', () => {
    const s = newEmpire();
    const E = sim.empire;
    const e = s.empire!;
    e.money = 1e7;
    e.resources = { metals: 0, fuel: 0, water: 0, helium3: 0, rare: 0, exotics: 0 };
    for (let i = 0; i < 8; i++) expect(E.build(s, 'factory').ok).toBe(true);
    const r = E.build(s, 'factory');
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Metals/);
    e.resources.metals = 1e4;
    for (let i = 0; i < 4; i++) expect(E.build(s, 'factory').ok).toBe(true);
    expect(E.build(s, 'factory').error).toMatch(/Helium-3|Rare elements/);
    expect(E.buildingViews(s).find((b) => b.def.id === 'factory')!.resources.rare).toBeGreaterThan(0);
  });

  it('old saves get surveyed flags for worlds they hold and keep mining across a save', () => {
    const s = newEmpire();
    sim.empire.survey(s, 'sol:earth:moon');
    days(s, 4);
    sim.empire.startMining(s, 'sol:earth:moon');
    days(s, 7);
    const back = sim.deserialize(sim.serialize(s));
    expect(back.empire).toEqual(s.empire);
    expect(back.empire!.planets['sol:earth'].surveyed).toBe(true);
  });
});
