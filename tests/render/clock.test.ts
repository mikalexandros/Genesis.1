import { describe, expect, it } from 'vitest';
import { VisualClock } from '@/render/engine/clock';

describe('VisualClock', () => {
  it('in real-time mode Earth turns once per game day, at every speed', () => {
    for (const daysPerSec of [0.25, 1, 7]) {
      const c = new VisualClock();
      const rate = daysPerSec / 365.25; // years per real second
      for (let i = 0; i < 600; i++) c.advance(1 / 60, rate, { orbitCapYearsPerSec: 1e-9, spinReferenceHours: 24, realTime: true });
      c.spinHours = 0;
      for (let i = 0; i < 60; i++) c.advance(1 / 60, rate, { orbitCapYearsPerSec: 1e-9, spinReferenceHours: 24, realTime: true });
      expect(c.spinHours / 24).toBeCloseTo(daysPerSec, 2); // turns per real second = days per real second
    }
  });

  it('without real-time the spin stays capped', () => {
    const c = new VisualClock();
    for (let i = 0; i < 600; i++) c.advance(1 / 60, 7 / 365.25, { orbitCapYearsPerSec: 1, spinReferenceHours: 24 });
    expect(c.spinRate / 24).toBeLessThan(0.05);
  });
});
