/**
 * Seeded anomalies (Phase 6): a pure function of (seed, system), never stored — only discoveries are
 * (SpaceState.anomalies). Rare: most bodies have none. Some come from the life histories (Phase 5):
 * ruins of extinct civilizations, microfossils of biospheres that died out, derelict probes of
 * spacefaring civilizations (in the catalogue system nearest to theirs). Each carries a concrete reward.
 */
import * as rngLib from '../../core/rng';
import type { AnomalyDescriptor, AnomalyId, AnomalyKind, AnomalyReward, BodyDescriptor, ResourceKind, SystemId, TechId } from '../types';
import { getSystem, NEARBY_SYSTEM_IDS, NOW_AGE } from '../universe';
import { fullHistory } from '../life/history';
import { civBodies } from '../life/registry';
import { isGiant } from '../planetary/model';
import { systemDistanceLy } from '../planetary/knowledge';

const { nextFloat, nextInt, seedRng } = rngLib;

const HOME_SYSTEM = 'sol';
const HOME_BODY = 'sol:earth';
/** Chance that a body carries a random (not life-related) anomaly. */
const BODY_CHANCE_HOME = 0.14;
const BODY_CHANCE_OTHER = 0.06;

/** Technologies whose progress an investigation can advance, per kind (the first not yet known is used; see model.ts). */
export const REWARD_TECHS: Readonly<Record<AnomalyKind, readonly TechId[]>> = {
  signal: ['technosignature-spectroscopy', 'interferometers', 'gravity-lens'],
  ruins: ['molecular', 'digital-minds', 'megastructures', 'antimatter'],
  'exotic-geology': ['materials', 'isru', 'asteroid-mining', 'orbital-industry'],
  'derelict-probe': ['fusion-drive', 'antimatter', 'interstellar-probes', 'generation-ships'],
  'volatile-reservoir': [],
  microfossils: ['synbio', 'genomics', 'terraforming'],
};

const pick = <T>(rng: rngLib.RngState, list: readonly T[]): T => list[nextInt(rng, list.length)];

function describe(kind: AnomalyKind, place: string, rng: rngLib.RngState, civName: string | null): { title: string; hint: string; explanation: string } {
  switch (kind) {
    case 'signal': return {
      title: `Repeating narrow-band pulse near ${place}`,
      hint: 'A faint emission repeats with a period no rotation or orbit explains.',
      explanation: pick(rng, [
        `The pulse comes from a magnetised core spinning inside ${place}'s crust: a natural maser never seen before, and a new probe of deep interiors.`,
        `Charged dust in a resonance around ${place} focuses its radio noise into a beam that sweeps past us — a natural lighthouse.`,
      ]),
    };
    case 'ruins': return {
      title: `Geometric structures on ${place}`,
      hint: 'Straight lines and right angles that erosion does not make.',
      explanation: `The ${civName ?? 'vanished'} civilization built here. Its cities are dust, but its archives in stone, alloy and crystal can still be read in part — engineering that is not ours.`,
    };
    case 'exotic-geology': return {
      title: `Unexplained formations on ${place}`,
      hint: 'Spectra show minerals in proportions that should not exist together.',
      explanation: pick(rng, [
        `A body of high-pressure minerals brought up by an ancient impact: a natural laboratory for materials science, and a rich deposit.`,
        `Columns of crystalline ore grown from hot brines over a billion years — a deposit richer than any on the home world.`,
      ]),
    };
    case 'derelict-probe': return {
      title: `Dead spacecraft near ${place}`,
      hint: 'A small object on an orbit no natural body could have, cold and silent.',
      explanation: `A probe sent by the ${civName ?? 'unknown'} civilization long ago. Its drive and its power source are beyond our designs; taking it apart teaches more than decades of research.`,
    };
    case 'volatile-reservoir': return {
      title: `Buried ice sheet on ${place}`,
      hint: 'Radar returns from beneath the surface look like a large body of ice.',
      explanation: `Billions of tonnes of ice and frozen gases under a thin crust: water, air and propellant for anyone who settles ${place}.`,
    };
    case 'microfossils': return {
      title: `Possible microfossils on ${place}`,
      hint: 'Tiny mineral shapes in old sediments look like the remains of cells.',
      explanation: `They are fossils. ${place} had microbial life long ago, chemically unrelated to ours: life is not unique to the home world.`,
    };
  }
}

function rewardOf(kind: AnomalyKind, body: BodyDescriptor | null, rng: rngLib.RngState): AnomalyReward {
  const r: AnomalyReward = {};
  const techs = REWARD_TECHS[kind];
  const share = { signal: 0.25, ruins: 0.45, 'exotic-geology': 0.2, 'derelict-probe': 0.5, 'volatile-reservoir': 0, microfossils: 0.3 }[kind];
  if (techs.length) r.tech = { techId: techs[nextInt(rng, techs.length)], share: Math.round((share * (0.8 + 0.4 * nextFloat(rng))) * 100) / 100 };
  if (body && (kind === 'signal' || kind === 'ruins' || kind === 'microfossils' || kind === 'derelict-probe')) r.knowledge = [{ bodyId: body.id, level: 3 }];
  if (body && kind === 'exotic-geology') {
    const res: ResourceKind = nextFloat(rng) < 0.5 ? 'exotics' : 'rareElements';
    r.deposit = { resource: res, richness: Math.round((0.5 + 0.4 * nextFloat(rng)) * 100) / 100 };
  }
  if (body && kind === 'volatile-reservoir') {
    r.deposit = { resource: nextFloat(rng) < 0.6 ? 'water' : 'volatiles', richness: Math.round((0.6 + 0.4 * nextFloat(rng)) * 100) / 100 };
    r.treasury = Math.round(2 + 6 * nextFloat(rng)) * 1e11;
  }
  return r;
}

/** Derelict probes: for every civilization that reached spaceflight before now, the catalogue system nearest to its own. */
const DERELICTS = new Map<string, Map<SystemId, string[]>>();
function derelictSites(seed: string): Map<SystemId, string[]> {
  let m = DERELICTS.get(seed);
  if (m) return m;
  m = new Map();
  for (const c of civBodies(seed)) {
    const plan = fullHistory(seed, c.bodyId).civ;
    if (!plan || !(plan.t[4] <= NOW_AGE)) continue;
    const own = c.bodyId.split(':')[0];
    let best: SystemId | null = null, bestD = Infinity;
    for (const id of [HOME_SYSTEM, ...NEARBY_SYSTEM_IDS]) {
      if (id === own) continue;
      const d = systemDistanceLy(seed, own, id);
      if (d < bestD) { bestD = d; best = id; }
    }
    if (best) m.set(best, [...(m.get(best) ?? []), c.civId]);
  }
  if (DERELICTS.size > 6) DERELICTS.clear();
  DERELICTS.set(seed, m);
  return m;
}

const CACHE = new Map<string, readonly AnomalyDescriptor[]>();

export function anomaliesOfSystem(seed: string, systemId: SystemId): readonly AnomalyDescriptor[] {
  const key = `${seed}|${systemId}`;
  const hit = CACHE.get(key);
  if (hit) return hit;
  const sys = getSystem(seed, systemId);
  const rng = seedRng(`${seed}|anomalies|${systemId}`);
  const out: AnomalyDescriptor[] = [];
  let n = 0;
  const add = (kind: AnomalyKind, body: BodyDescriptor | null, alienCivId?: string): void => {
    const place = body ? body.name : sys.name;
    const civBody = alienCivId ? getSystemBodyName(seed, alienCivId.slice('alien:'.length)) : null;
    const text = describe(kind, place, rng, civBody);
    const d: AnomalyDescriptor = {
      id: `anom:${body ? body.id : systemId}:${n++}`, kind, systemId, bodyId: body ? body.id : null,
      ...text, reward: rewardOf(kind, body, rng),
    };
    if (alienCivId) d.alienCivId = alienCivId;
    out.push(d);
  };
  for (const body of sys.bodies) {
    if (body.id === HOME_BODY) continue;
    // Life-related (Phase 5 histories): ruins of a civilization that ended, fossils of a biosphere that died.
    const f = fullHistory(seed, body.id);
    if (f.civ && f.civ.endAt <= NOW_AGE && f.civ.ruinsUntil > NOW_AGE) add('ruins', body, `alien:${body.id}`);
    else if (f.pre && f.pre.abiogenesisAt !== null && f.basis && f.basis.habitableUntil <= NOW_AGE && nextFloat(rng) < 0.6) add('microfossils', body);
    const u = nextFloat(rng);
    if (u >= (systemId === HOME_SYSTEM ? BODY_CHANCE_HOME : BODY_CHANCE_OTHER)) continue;
    add(randomKind(body, rng), body);
  }
  // The home system always offers at least one, so that its exploration can find something.
  if (systemId === HOME_SYSTEM && out.length === 0) {
    const solid = sys.bodies.filter((b) => b.id !== HOME_BODY && !isGiant(b));
    if (solid.length) add('exotic-geology', solid[nextInt(rng, solid.length)]);
  }
  for (const civId of derelictSites(seed).get(systemId) ?? []) add('derelict-probe', null, civId);
  if (CACHE.size > 200) CACHE.clear();
  CACHE.set(key, out);
  return out;
}

function getSystemBodyName(seed: string, bodyId: string): string | null {
  const sys = getSystem(seed, bodyId.split(':')[0]);
  const b = sys.bodies.find((x) => x.id === bodyId);
  return b ? b.name : null;
}

function randomKind(body: BodyDescriptor, rng: rngLib.RngState): AnomalyKind {
  const giant = isGiant(body);
  const icy = (body.resources.water ?? 0) + (body.resources.volatiles ?? 0) > 0.4;
  const kinds: AnomalyKind[] = giant ? ['signal', 'signal', 'derelict-probe'] : icy ? ['signal', 'exotic-geology', 'volatile-reservoir', 'volatile-reservoir'] : ['signal', 'exotic-geology', 'exotic-geology', 'volatile-reservoir'];
  const k = pick(rng, kinds);
  return k === 'volatile-reservoir' && !icy && (body.resources.water ?? 0) < 0.05 ? 'exotic-geology' : k;
}

/** The descriptor of an anomaly id (null for unknown ids). */
export function anomalyDescriptor(seed: string, id: AnomalyId): AnomalyDescriptor | null {
  const m = /^anom:([^:]+)/.exec(id);
  if (!m) return null;
  try {
    return anomaliesOfSystem(seed, m[1]).find((a) => a.id === id) ?? null;
  } catch {
    return null;
  }
}
