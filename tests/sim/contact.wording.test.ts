/** Phase 8 leftover: contact wording matches the actual contact state (colonists who met them vs a first contact). */
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';

describe('contact wording', () => {
  it('a probe reaching a civilization our colonists already met is not called a first contact', () => {
    const s = sim.createGame({ scenarioId: 'interstellar' });
    sim.advance(s, 1);
    const met = Object.values(s.galaxy.relations).find((r) => r.via === 'border');
    expect(met, 'the interstellar start meets a frontier').toBeDefined();
    expect(s.log.some((e) => e.title.startsWith('Our colonists meet'))).toBe(true);
    const alien = s.life.civs[met!.civId];
    const civ = s.civs[s.player.civId!];
    const plan = sim.missionPlan(s, civ.id, 'interstellar-probe', { systemId: alien.systemId, bodyId: null });
    expect(plan.feasible, plan.reasons.join('; ')).toBe(true);
    expect(plan.expected.text.join(' ')).not.toMatch(/first contact/i);
    expect(sim.applyCommand(s, { type: 'mission.launch', civId: civ.id, mission: 'interstellar-probe', target: { systemId: alien.systemId, bodyId: null } }).ok).toBe(true);
    const m = s.space.missions.at(-1)!;
    m.successChance = 1;
    for (let y = 0; y < 300 && !s.space.contacted[alien.id]; y += 1) sim.advance(s, 1);
    expect(s.space.contacted[alien.id]).toBeDefined();
    const titles = s.log.filter((e) => e.ref?.alienCivId === alien.id && e.kind === 'space').map((e) => e.title);
    expect(titles.some((t) => t.startsWith('Our probe reaches'))).toBe(true);
    expect(titles.some((t) => t.startsWith('First contact'))).toBe(false);
  });
});
