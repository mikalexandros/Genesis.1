/**
 * Descriptor lookup. Sol is hand-authored; the nearby catalogue stars and any number of further
 * procedural stars (`gx-<index>`) get systems generated from the universe seed on first use and
 * cached per seed. Every access goes through here.
 */
import type { BodyDescriptor, BodyId, SystemDescriptor, SystemId } from '../types';
import { generateSystem, NOW_AGE, proceduralStarSpec, type StarSpec } from './generator';
import { SOL_SYSTEM } from './sol';
import { NEARBY_STARS, type CatalogStar } from './stars';

export const HOME_SYSTEM_ID: SystemId = SOL_SYSTEM.id;
const SOL_BODIES = new Map<BodyId, BodyDescriptor>(SOL_SYSTEM.bodies.map((b) => [b.id, b]));
const DEG = Math.PI / 180;

function catalogSpec(c: CatalogStar): StarSpec {
  const ra = c.raDeg * DEG, dec = c.decDeg * DEG;
  const sol = SOL_SYSTEM.positionLy;
  const d = c.distanceLy;
  return {
    id: c.id, name: c.name, spectralClass: c.spectralClass, distanceLy: d,
    positionLy: [sol[0] + d * Math.cos(dec) * Math.cos(ra), sol[1] + d * Math.sin(dec), sol[2] + d * Math.cos(dec) * Math.sin(ra)],
    massSolar: c.massSolar, luminositySolar: c.luminositySolar, radiusSolar: c.radiusSolar, temperatureK: c.temperatureK,
    ageYears: c.ageGyr * 1e9, metallicity: c.metallicity, maxOrbitAu: c.maxOrbitAu ?? 1e9, origin: 'catalog',
  };
}

const CATALOG_SPECS = new Map<SystemId, StarSpec>(NEARBY_STARS.map((c) => [c.id, catalogSpec(c)]));

/** Ids of the nearby systems the game offers (catalogue stars), in catalogue order (nearest first). */
export const NEARBY_SYSTEM_IDS: readonly SystemId[] = NEARBY_STARS.map((c) => c.id);

interface SeedCache { systems: Map<SystemId, SystemDescriptor>; bodies: Map<BodyId, BodyDescriptor> }
const CACHES = new Map<string, SeedCache>();
const MAX_SEEDS = 6;

function cacheFor(seed: string): SeedCache {
  let c = CACHES.get(seed);
  if (!c) {
    if (CACHES.size >= MAX_SEEDS) CACHES.delete(CACHES.keys().next().value as string);
    c = { systems: new Map(), bodies: new Map() };
    CACHES.set(seed, c);
  }
  return c;
}

function specFor(seed: string, id: SystemId): StarSpec | null {
  const cat = CATALOG_SPECS.get(id);
  if (cat) return cat;
  const m = /^gx-(\d{1,9})$/.exec(id);
  return m ? proceduralStarSpec(seed, Number(m[1]), SOL_SYSTEM.positionLy) : null;
}

function lookupSystem(seed: string, id: SystemId): SystemDescriptor | null {
  if (id === SOL_SYSTEM.id) return SOL_SYSTEM;
  const cache = cacheFor(seed);
  let sys = cache.systems.get(id);
  if (!sys) {
    const spec = specFor(seed, id);
    if (!spec) return null;
    sys = generateSystem(seed, spec);
    cache.systems.set(id, sys);
    for (const b of sys.bodies) cache.bodies.set(b.id, b);
  }
  return sys;
}

export function getSystem(seed: string, id: SystemId): SystemDescriptor {
  const system = lookupSystem(seed, id);
  if (!system) throw new Error(`Unknown star system "${id}".`);
  return system;
}

export function findBodyDescriptor(seed: string, id: BodyId): BodyDescriptor | undefined {
  const sol = SOL_BODIES.get(id);
  if (sol) return sol;
  const sysId = id.split(':')[0];
  if (sysId === SOL_SYSTEM.id) return undefined;
  const sys = lookupSystem(seed, sysId);
  if (!sys) return undefined;
  return cacheFor(seed).bodies.get(id) ?? sys.bodies.find((b) => b.id === id);
}

export function getBody(seed: string, id: BodyId): BodyDescriptor {
  const body = findBodyDescriptor(seed, id);
  if (!body) throw new Error(`Unknown celestial body "${id}".`);
  return body;
}

export function systemOfBody(seed: string, id: BodyId): SystemDescriptor {
  return getSystem(seed, id.split(':')[0]);
}

/** The procedural system `gx-<index>` (later phases: thousands of systems from the seed). */
export function proceduralSystem(seed: string, index: number): SystemDescriptor {
  return getSystem(seed, `gx-${index}`);
}

/** Generate a procedural system without caching it (bulk generation, tests). */
export function generateProceduralSystem(seed: string, index: number): SystemDescriptor {
  return generateSystem(seed, proceduralStarSpec(seed, index, SOL_SYSTEM.positionLy));
}

export { NOW_AGE };
