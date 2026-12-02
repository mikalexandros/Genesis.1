import { describe, expect, it } from 'vitest';
import { sim } from '@/sim';
import type { GameState } from '@/sim/types';

function newEmpire(seed = 'sites-test'): GameState {
  return sim.createGame({ scenarioId: 'modern', seed, mode: 'empire' });
}

function own(s: GameState, id: string): void {
  const e = s.empire!;
  e.planets[id] ??= { discoveredDay: 0, owner: 'none', defense: 0 };
  e.planets[id].owner = 'player';
}

describe('Empire buildings on other worlds', () => {
  it('can only build on worlds we hold', () => {
    const s = newEmpire();
    const r = sim.empire.buildSite(s, 'sol:earth:moon', 'mine');
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/not ours/);
  });

  it('builds and upgrades in levels on the Moon, with harder resources for higher levels', () => {
    const s = newEmpire();
    const e = s.empire!;
    own(s, 'sol:earth:moon');
    e.money = 1e6;
    e.resources.metals = 1000; e.resources.water = 1000;
    const site = sim.empire.siteView(s, 'sol:earth:moon')!;
    expect(site.use).toBe('livable');
    expect(site.buildings.map((b) => b.def.id)).toContain('habitat');
    const xp0 = sim.empire.economyView(s)!.xpPerDay;
    for (let i = 0; i < 3; i++) expect(sim.empire.buildSite(s, 'sol:earth:moon', 'lab').ok).toBe(true);
    expect(e.sites['sol:earth:moon'].lab).toBe(3);
    expect(sim.empire.economyView(s)!.xpPerDay).toBeGreaterThan(xp0);
    // Level 4 needs Helium-3.
    const r = sim.empire.buildSite(s, 'sol:earth:moon', 'lab');
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Helium-3/);
    e.resources.helium3 = 100;
    expect(sim.empire.buildSite(s, 'sol:earth:moon', 'lab').ok).toBe(true);
  });

  it('mines raise that world\'s own resources', () => {
    const s = newEmpire();
    const e = s.empire!;
    own(s, 'sol:earth:moon');
    e.money = 1e6; e.resources.metals = 1000;
    const before = sim.empire.economyView(s)!.resourcesPerDay.helium3;
    expect(sim.empire.buildSite(s, 'sol:earth:moon', 'mine').ok).toBe(true);
    expect(sim.empire.economyView(s)!.resourcesPerDay.helium3).toBeCloseTo(before * 1.5, 5);
  });

  it('gas giants and Earth take no buildings here; most worlds are only for resources', () => {
    const s = newEmpire();
    const e = s.empire!;
    e.money = 1e6; e.resources.metals = 1000; e.resources.water = 1000;
    own(s, 'sol:jupiter');
    expect(sim.empire.siteView(s, 'sol:jupiter')!.use).toBe('none');
    expect(sim.empire.buildSite(s, 'sol:jupiter', 'mine').ok).toBe(false);
    expect(sim.empire.siteView(s, 'sol:earth')!.use).toBe('home');
    own(s, 'sol:mercury');
    const merc = sim.empire.siteView(s, 'sol:mercury')!;
    expect(merc.use).toBe('resources');
    expect(merc.buildings.map((b) => b.def.id)).not.toContain('habitat');
    expect(sim.empire.buildSite(s, 'sol:mercury', 'habitat').ok).toBe(false);
    expect(sim.empire.buildSite(s, 'sol:mercury', 'mine').ok).toBe(true);
  });

  it('old saves without buildings on other worlds still load', () => {
    const s = newEmpire();
    const raw = JSON.parse(sim.serialize(s)) as { empire: Record<string, unknown> };
    delete raw.empire.sites;
    const back = sim.deserialize(JSON.stringify(raw));
    expect(back.empire!.sites).toEqual({});
  });
});
