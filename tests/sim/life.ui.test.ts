/** Phase 5 integration contracts used by the UI: observed-view honesty and the detection-context invariant. */
import { describe, expect, it } from 'vitest';
import { sim } from '../../src/sim';

const KEY_STATS = new Set(['detectRadioLy', 'detectOpticalLy', 'detectSpectraLy', 'detectInfraredLy', 'observeDetectLy', 'observeSurveyLy', 'observeExploreLy']);

/** Every `stat` id reachable inside a value (catalog objects, arrays, effect lists). */
function statIds(v: unknown, out: Set<string>, seen = new Set<unknown>()): Set<string> {
  if (!v || typeof v !== 'object' || seen.has(v)) return out;
  seen.add(v);
  if (Array.isArray(v)) { for (const x of v) statIds(x, out, seen); return out; }
  const o = v as Record<string, unknown>;
  if (typeof o.stat === 'string') out.add(o.stat);
  for (const k of Object.keys(o)) statIds(o[k], out, seen);
  return out;
}

describe('alien life — UI-facing contracts', () => {
  it('detection / observation reach is changed only by technologies (detectCtx fast path relies on it)', () => {
    const mods = import.meta.glob('../../src/sim/data/*.ts', { eager: true }) as Record<string, Record<string, unknown>>;
    for (const [file, exports] of Object.entries(mods)) {
      if (/\/(techs|techsLife|techsPlanetary|techCosts|stats|life)\.ts$/.test(file)) continue;
      const hit = [...statIds(Object.values(exports), new Set())].filter((s) => KEY_STATS.has(s));
      expect(hit, file).toEqual([]);
    }
    // World-state effects of geopolitics (built at run time) do not touch them either.
    const s = sim.createGame({ scenarioId: 'modern' });
    for (let i = 0; i < 40; i++) {
      sim.advance(s, 2);
      const civ = sim.playerCiv(s)!;
      expect([...statIds(civ.ext.world ?? [], new Set())].filter((x) => KEY_STATS.has(x))).toEqual([]);
    }
  });

  it('an undecoded species exposes neither its own name nor its profile name; decoding reveals them', () => {
    const s = sim.createGame({ scenarioId: 'modern' });
    const civ = sim.playerCiv(s)!;
    sim.applyCommand(s, { type: 'research.queue', civId: civ.id, queue: ['radio-arrays'] });
    for (let y = 0; y < 30 && !sim.speciesView(s, 'species:alpha-centauri-a:f'); y++) sim.advance(s, 1);
    const v = sim.speciesView(s, 'species:alpha-centauri-a:f');
    expect(v).not.toBeNull();
    expect(v!.insight).toBe('detected');
    expect(v!.name).toBeNull();
    expect(v!.portrait).toBeNull();
    if (v!.profile) expect(v!.profile.name).toBe(v!.designation);
    expect(sim.applyCommand(s, { type: 'life.observe', civId: civ.id, systemId: 'alpha-centauri-a' }).ok).toBe(true);
    for (let y = 0; y < 15 && sim.speciesView(s, v!.id)!.insight !== 'decoded'; y++) sim.advance(s, 1);
    const d = sim.speciesView(s, v!.id)!;
    expect(d.insight).toBe('decoded');
    expect(d.name).not.toBeNull();
    if (d.profile) expect(d.profile.name).toBe(d.name);
    const cv = sim.alienCivView(s, d.civId!)!;
    expect(cv.milestones.length).toBeGreaterThan(0);
    for (const m of cv.milestones) expect(m.kind === 'stage').toBe(m.stage !== undefined);
  });

  it('lifeProgramme describes the real life.observe requirement and effect', () => {
    expect(sim.techs.some((t) => t.id === sim.lifeProgramme.techId)).toBe(true);
    expect(sim.lifeProgramme.reachFactor).toBeGreaterThan(1);
    expect(sim.lifeProgramme.effect).toContain(`×${sim.lifeProgramme.reachFactor}`);
  });
});
