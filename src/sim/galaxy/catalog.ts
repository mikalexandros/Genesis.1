/**
 * Phase 7: the stellar neighbourhood as cheap descriptors regenerated from the seed (never stored).
 *
 * Sol, the catalogue stars and PROCEDURAL_SYSTEMS procedural stars `gx-0 … gx-<n−1>` (universe/generator.ts
 * `proceduralStarSpec`: a red-dwarf dominated main-sequence mix, uniform in volume between 10 and 200 ly — the galactic
 * disc's scale height of ~1,000 ly makes the neighbourhood isotropic). The real neighbourhood holds about
 * STAR_DENSITY × volume stars (~0.1 per cubic parsec: main-sequence stars, white dwarfs and brown dwarfs), far too many
 * to list, so the procedural systems are a uniform SAMPLE: `GalaxyInfo.starsPerSystem` says how many real stars one
 * listed system stands for. Planets are generated lazily through the existing generator (`getSystem`).
 */
import type { GalaxyInfo, GalaxySystemDescriptor, SystemId } from '../types';
import { getSystem, HOME_SYSTEM_ID, NEARBY_SYSTEM_IDS } from '../universe';
import { NEIGHBOURHOOD_MIN_LY, NEIGHBOURHOOD_RADIUS_LY, neighbourhoodPosition, proceduralStarSpec, starColor } from '../universe/generator';

/** Procedural systems listed per seed (ids gx-0 … gx-3999). */
export const PROCEDURAL_SYSTEMS = 4000;
/** Real stars per cubic light-year near the Sun (≈ 0.1 per pc³; 1 pc³ = 34.7 ly³). */
const STAR_DENSITY = 0.1 / 34.7;
/** Sol's position in the galactic frame (SystemDescriptor.positionLy of Sol; the core lies toward −X). */
const CORE_DIRECTION: [number, number, number] = [-1, 0, 0];

/**
 * Per seed: the CORE (ids, offsets from Sol, distances, in listing order — cheap: positions are hashed) is built on first
 * use; the full descriptors (spectral class, colour, brightness: one star spec each) only when a view asks for them.
 */
interface Core {
  info: GalaxyInfo;
  ids: SystemId[];
  /** Offsets from Sol, 3 per listed system (listing order: Sol, then nearest first). */
  offsets: Float64Array;
  index: Map<SystemId, number>;
}
interface SeedGalaxy { core: Core; list: GalaxySystemDescriptor[] | null; byId: Map<SystemId, GalaxySystemDescriptor> | null }
const CACHE = new Map<string, SeedGalaxy>();

const absMagOf = (lum: number): number => 4.83 - 2.5 * Math.log10(Math.max(1e-6, lum));

function buildCore(seed: string): Core {
  const sol = getSystem(seed, HOME_SYSTEM_ID).positionLy;
  const n = 1 + NEARBY_SYSTEM_IDS.length + PROCEDURAL_SYSTEMS;
  const raw = new Float64Array(n * 3);
  const rawIds: SystemId[] = new Array(n);
  rawIds[0] = HOME_SYSTEM_ID;
  NEARBY_SYSTEM_IDS.forEach((id, k) => {
    const p = getSystem(seed, id).positionLy;
    rawIds[1 + k] = id;
    raw[3 * (1 + k)] = p[0] - sol[0]; raw[3 * (1 + k) + 1] = p[1] - sol[1]; raw[3 * (1 + k) + 2] = p[2] - sol[2];
  });
  const off = 1 + NEARBY_SYSTEM_IDS.length;
  for (let i = 0; i < PROCEDURAL_SYSTEMS; i++) {
    const p = neighbourhoodPosition(seed, i, sol);
    rawIds[off + i] = `gx-${i}`;
    raw[3 * (off + i)] = p[0] - sol[0]; raw[3 * (off + i) + 1] = p[1] - sol[1]; raw[3 * (off + i) + 2] = p[2] - sol[2];
  }
  const dist = new Float64Array(n);
  for (let i = 0; i < n; i++) dist[i] = Math.hypot(raw[3 * i], raw[3 * i + 1], raw[3 * i + 2]);
  const order = Array.from({ length: n }, (_, i) => i);
  order.sort((a, b) => (a === 0 ? -1 : b === 0 ? 1 : dist[a] - dist[b] || (rawIds[a] < rawIds[b] ? -1 : 1)));
  const offsets = new Float64Array(n * 3);
  const ids: SystemId[] = new Array(n);
  order.forEach((src, i) => { ids[i] = rawIds[src]; offsets[3 * i] = raw[3 * src]; offsets[3 * i + 1] = raw[3 * src + 1]; offsets[3 * i + 2] = raw[3 * src + 2]; });
  const radiusLy = NEIGHBOURHOOD_RADIUS_LY;
  const realStars = (4 / 3) * Math.PI * (radiusLy ** 3 - NEIGHBOURHOOD_MIN_LY ** 3) * STAR_DENSITY;
  const info: GalaxyInfo = {
    name: 'Milky Way', solRadiusLy: Math.hypot(sol[0], sol[2]), armName: 'Orion Spur', coreDirection: CORE_DIRECTION,
    radiusLy, systemCount: n, starsPerSystem: Math.max(1, Math.round(realStars / PROCEDURAL_SYSTEMS)),
  };
  return { info, ids, offsets, index: new Map(ids.map((id, i) => [id, i])) };
}

function buildList(seed: string, core: Core): GalaxySystemDescriptor[] {
  const sol = getSystem(seed, HOME_SYSTEM_ID).positionLy;
  const colors = new Map<number, [number, number, number]>();
  return core.ids.map((id, i) => {
    const offsetLy: [number, number, number] = [core.offsets[3 * i], core.offsets[3 * i + 1], core.offsets[3 * i + 2]];
    const distanceLy = Math.hypot(...offsetLy);
    const m = /^gx-(\d+)$/.exec(id);
    if (m) {
      const spec = proceduralStarSpec(seed, Number(m[1]), sol);
      let color = colors.get(spec.temperatureK);
      if (!color) { color = starColor(spec.temperatureK); colors.set(spec.temperatureK, color); }
      return {
        id, name: spec.name, positionLy: spec.positionLy, offsetLy, distanceLy, spectralClass: spec.spectralClass, temperatureK: spec.temperatureK,
        luminositySolar: spec.luminositySolar, massSolar: spec.massSolar, color, absMag: absMagOf(spec.luminositySolar), origin: 'procedural',
      } satisfies GalaxySystemDescriptor;
    }
    const sys = getSystem(seed, id);
    const s = sys.star;
    return {
      id, name: sys.name, positionLy: sys.positionLy, offsetLy, distanceLy, spectralClass: s.spectralClass, temperatureK: s.temperatureK,
      luminositySolar: s.luminositySolar, massSolar: s.massSolar, color: s.color, absMag: absMagOf(s.luminositySolar), origin: id === HOME_SYSTEM_ID ? 'home' : 'catalog',
    } satisfies GalaxySystemDescriptor;
  });
}

function galaxyOf(seed: string): SeedGalaxy {
  let g = CACHE.get(seed);
  if (!g) {
    if (CACHE.size >= 4) CACHE.delete(CACHE.keys().next().value as string);
    g = { core: buildCore(seed), list: null, byId: null };
    CACHE.set(seed, g);
  }
  return g;
}

function fullOf(seed: string): { list: GalaxySystemDescriptor[]; byId: Map<SystemId, GalaxySystemDescriptor> } {
  const g = galaxyOf(seed);
  if (!g.list) { g.list = buildList(seed, g.core); g.byId = new Map(g.list.map((d) => [d.id, d])); }
  return { list: g.list, byId: g.byId! };
}

/** Offset from Sol of a listed system (cheap; null for an unknown id). */
export function offsetOf(seed: string, id: SystemId): [number, number, number] | null {
  const c = galaxyOf(seed).core;
  const i = c.index.get(id);
  return i === undefined ? null : [c.offsets[3 * i], c.offsets[3 * i + 1], c.offsets[3 * i + 2]];
}

/** Name of a listed system without building the full list (procedural stars: their catalogue designation). */
export function systemName(seed: string, id: SystemId): string {
  const m = /^gx-(\d+)$/.exec(id);
  if (m) return `GX-${m[1].padStart(4, '0')}`;
  try { return getSystem(seed, id).name; } catch { return id; }
}

/** Ids of every listed system in listing order (Sol first, then nearest first). Cheap. */
export const galaxyIds = (seed: string): readonly SystemId[] => galaxyOf(seed).core.ids;

export const galaxyInfo = (seed: string): GalaxyInfo => galaxyOf(seed).core.info;
/** Every listed system, nearest first (Sol first). */
export const galaxySystems = (seed: string): readonly GalaxySystemDescriptor[] => fullOf(seed).list;
export const galaxyDescriptor = (seed: string, id: SystemId): GalaxySystemDescriptor | null => (galaxyOf(seed).core.index.has(id) ? fullOf(seed).byId.get(id) ?? null : null);
/** Whether `id` is a listed system of the neighbourhood. */
export const isListed = (seed: string, id: SystemId): boolean => galaxyOf(seed).core.index.has(id);

/** Light-years between two listed systems (null when either is unknown). */
export function galaxyDistance(seed: string, a: SystemId, b: SystemId): number | null {
  if (a === b) return 0;
  const c = galaxyOf(seed).core;
  const i = c.index.get(a), j = c.index.get(b);
  if (i === undefined || j === undefined) return null;
  const o = c.offsets;
  return Math.hypot(o[3 * i] - o[3 * j], o[3 * i + 1] - o[3 * j + 1], o[3 * i + 2] - o[3 * j + 2]);
}

/**
 * Listed systems within `radiusLy` of a point (offset from Sol), nearest first, as indices into `galaxyIds` / `galaxySystems`.
 * A linear scan over a flat array (a few thousand entries: microseconds).
 */
export function systemsWithin(seed: string, center: readonly [number, number, number], radiusLy: number): { index: number; d: number }[] {
  const c = galaxyOf(seed).core;
  const o = c.offsets, r2 = radiusLy * radiusLy;
  const out: { index: number; d: number }[] = [];
  for (let i = 0, n = c.ids.length; i < n; i++) {
    const dx = o[3 * i] - center[0], dy = o[3 * i + 1] - center[1], dz = o[3 * i + 2] - center[2];
    const q = dx * dx + dy * dy + dz * dz;
    if (q <= r2) out.push({ index: i, d: Math.sqrt(q) });
  }
  out.sort((a, b) => a.d - b.d || a.index - b.index);
  return out;
}
