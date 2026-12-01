import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TECH_COSTS } from '../../src/sim/data/techCosts';
import { calibrate, renderCostsFile } from './calibration';

describe('technology cost calibration', () => {
  const rows = calibrate();

  if (process.env.GENESIS_CALIBRATE) {
    it('regenerates src/sim/data/techCosts.ts', () => {
      writeFileSync(fileURLToPath(new URL('../../src/sim/data/techCosts.ts', import.meta.url)), renderCostsFile(rows));
      for (const r of rows) {
        console.log(`${r.id.padEnd(18)} ${String(r.year).padStart(8)}  cost ${r.cost.toExponential(3)}  pop ${r.population.toExponential(2)}  gdp ${r.gdp.toExponential(2)}`);
      }
    });
    return;
  }

  it('stored costs match a fresh calibration of the current model', () => {
    for (const r of rows) {
      expect(TECH_COSTS[r.id], `${r.id}: re-run the calibration (see tests/sim/calibration.ts)`).toBeDefined();
      expect(Math.abs(TECH_COSTS[r.id] / r.cost - 1), `${r.id}: re-run the calibration`).toBeLessThan(0.01);
    }
  });

  it('every cost is positive and finite', () => {
    for (const r of rows) expect(r.cost > 0 && Number.isFinite(r.cost)).toBe(true);
  });
});
