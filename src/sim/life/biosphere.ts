/**
 * Ecosystem summaries (pure: seed + body + age). The biosphere follows from where the solvent is
 * (open water, an ocean under ice, hydrocarbon seas), the stage reached and the body's habitability;
 * an intelligent species or its ruins do not change the biosphere's own description.
 */
import { clamp01 } from '../../core/math';
import type { BiosphereDescriptor, BiosphereDomain, LifeStage, Years } from '../types';
import { greensLand, preStageAt } from './prehistory';
import type { FullHistory } from './history';
import { stageOf } from './history';
import { biochemistryOf } from './species';

const BIOMASS = [0, 1e-4, 0.01, 0.12, 0.6];
const COMPLEXITY = [0, 0.02, 0.08, 0.4, 0.8];

/** Pre-intelligent stage index 0..4 of the biosphere (an intelligent species counts as 4). */
export function bioStageIndex(f: FullHistory, age: Years): number {
  const s: LifeStage = stageOf(f, age);
  if (s === 'none') return 0;
  if (!f.pre) return 4; // Earth
  return Math.min(4, Math.max(1, preStageAt(f.pre, age)));
}

/** Whether life there has changed the air (consistent with the descriptor's present composition). */
export function atmosphereModified(f: FullHistory, k: number): boolean {
  const b = f.basis;
  return !!b && b.solvent === 'water' && f.body.atmosphere !== null && k >= 2;
}

export function biosphereOf(f: FullHistory, age: Years): BiosphereDescriptor | null {
  const b = f.basis;
  if (!b) return null;
  const k = bioStageIndex(f, age);
  if (k === 0) return null;
  const h = b.habitability;
  const area = (f.body.radiusKm / 6371) ** 2;
  const domains: { domain: BiosphereDomain; share: number }[] = [];
  if (b.solvent === 'subsurface') {
    domains.push({ domain: 'subsurface', share: k >= 4 ? 0.6 : 0.85 }, { domain: 'ice-shell', share: k >= 4 ? 0.4 : 0.15 });
  } else if (b.solvent === 'hydrocarbon') {
    domains.push({ domain: 'aquatic', share: 0.7 }, { domain: 'subsurface', share: 0.3 });
  } else {
    const land = k >= 4 ? clamp01(b.landShare * 1.4) * 0.7 : 0;
    const aerial = k >= 4 && b.pressureBar > 3 ? 0.04 : 0;
    const sub = 0.08;
    const aquatic = Math.max(0.05, 1 - land - aerial - sub);
    const total = land + aerial + sub + aquatic;
    domains.push({ domain: 'aquatic', share: aquatic / total }, { domain: 'subsurface', share: sub / total });
    if (land > 0) domains.push({ domain: 'land', share: land / total });
    if (aerial > 0) domains.push({ domain: 'aerial', share: aerial / total });
  }
  domains.sort((x, y) => y.share - x.share);
  for (const d of domains) d.share = Math.round(d.share * 1000) / 1000;
  const solventScale = b.solvent === 'water' ? 1 : b.solvent === 'subsurface' ? 0.05 : 0.02;
  const biomassEarth = Number((BIOMASS[k] * area * (0.3 + 0.7 * h) * solventScale).toPrecision(3));
  const complexity = Number((COMPLEXITY[k] * (0.6 + 0.4 * h)).toPrecision(3));
  const diversity = Number(clamp01(complexity * (0.5 + 0.5 * h) * (b.solvent === 'water' ? 1 : 0.4)).toPrecision(3));
  const photosynthesis = b.solvent === 'water' && k >= 2;
  const modified = atmosphereModified(f, k);
  const where = b.solvent === 'subsurface' ? 'in an ocean beneath the ice, living on chemical energy from the rock'
    : b.solvent === 'hydrocarbon' ? 'in cold hydrocarbon seas, with a chemistry unlike Earth\'s'
      : k >= 4 && greensLand(b) ? 'in the seas and across the land' : k >= 4 ? 'throughout its oceans' : 'in its seas';
  const what = ['', 'Self-copying organic chemistry and the first simple cells', 'Single-celled life and microbial mats', 'Complex multicellular organisms', 'A rich web of complex organisms'][k];
  const air = modified ? (k >= 4 && greensLand(b) ? '; photosynthesis has filled the air with oxygen' : '; microbes keep methane in the air') : '';
  return {
    bodyId: f.body.id, biochemistry: biochemistryOf(b), domains, biomassEarth, complexity, diversity, photosynthesis, atmosphereModified: modified,
    summary: `${what} ${where}${air}.`,
  };
}
