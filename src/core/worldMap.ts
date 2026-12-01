/**
 * World map data: a small TopoJSON decoder and a scanline rasteriser that turns the map's
 * features into an equirectangular grid of territory indices (see core/geo.ts for the
 * conventions: u = (lon + 180) / 360, v = (90 − lat) / 180, row 0 = north).
 *
 * Pure and DOM-free, so the renderer, picking and the unit tests share one implementation.
 */

/** One decoded feature. `polygons[p][r]` is a ring of [lon, lat] degrees; ring 0 is the outline, the rest are holes. */
export interface MapFeature {
  id: string | null;
  name: string;
  polygons: number[][][][];
}

interface TopoGeometry {
  type: string;
  id?: string | number;
  properties?: { name?: string };
  arcs?: unknown;
}
interface Topology {
  type: 'Topology';
  transform?: { scale: [number, number]; translate: [number, number] };
  arcs: number[][][];
  objects: Record<string, { type: string; geometries?: TopoGeometry[] }>;
}

/**
 * Decode one object of a TopoJSON topology into plain polygons. Handles quantised
 * (delta-encoded, transformed) and unquantised topologies, reversed arcs (~i) and
 * Polygon / MultiPolygon geometries; other geometry types are ignored.
 */
export function decodeTopology(topology: unknown, objectName = 'countries'): MapFeature[] {
  const topo = topology as Topology;
  if (!topo || topo.type !== 'Topology' || !Array.isArray(topo.arcs)) throw new Error('Not a TopoJSON topology.');
  const object = topo.objects?.[objectName];
  if (!object || !Array.isArray(object.geometries)) throw new Error(`The topology has no "${objectName}" collection.`);

  const tf = topo.transform;
  const arcs: number[][][] = topo.arcs.map((arc) => {
    const out: number[][] = new Array(arc.length);
    if (tf) {
      let x = 0;
      let y = 0;
      for (let i = 0; i < arc.length; i++) {
        x += arc[i][0];
        y += arc[i][1];
        out[i] = [x * tf.scale[0] + tf.translate[0], y * tf.scale[1] + tf.translate[1]];
      }
    } else {
      for (let i = 0; i < arc.length; i++) out[i] = [arc[i][0], arc[i][1]];
    }
    return out;
  });

  const ring = (indices: number[]): number[][] => {
    const pts: number[][] = [];
    for (const index of indices) {
      const arc = arcs[index < 0 ? ~index : index];
      if (!arc) throw new Error(`TopoJSON arc ${index} does not exist.`);
      // Consecutive arcs share their joint: skip the first point of every arc but the first.
      const skip = pts.length > 0 ? 1 : 0;
      if (index < 0) for (let i = arc.length - 1 - skip; i >= 0; i--) pts.push(arc[i]);
      else for (let i = skip; i < arc.length; i++) pts.push(arc[i]);
    }
    return pts;
  };

  const features: MapFeature[] = [];
  for (const g of object.geometries) {
    let polygons: number[][][][];
    if (g.type === 'Polygon') polygons = [(g.arcs as number[][]).map(ring)];
    else if (g.type === 'MultiPolygon') polygons = (g.arcs as number[][][]).map((poly) => poly.map(ring));
    else continue;
    features.push({ id: g.id === undefined || g.id === null ? null : String(g.id), name: g.properties?.name ?? '', polygons });
  }
  return features;
}

/** How a territory is found on the map: by feature id, or by feature name when the id is null. */
export interface TerritoryKey {
  featureId: string | null;
  featureName: string;
}

/** For every feature, the index of the territory it belongs to in `keys`, or -1. */
export function matchFeatures(features: readonly MapFeature[], keys: readonly TerritoryKey[]): number[] {
  const byId = new Map<string, number>();
  const byName = new Map<string, number>();
  keys.forEach((k, i) => {
    if (k.featureId !== null) byId.set(k.featureId, i);
    else byName.set(k.featureName, i);
  });
  return features.map((f) => {
    if (f.id !== null) {
      const hit = byId.get(f.id);
      if (hit !== undefined) return hit;
    }
    // Features without an id (Kosovo, N. Cyprus, Somaliland) are matched by name only.
    return f.id === null ? byName.get(f.name) ?? -1 : -1;
  });
}

/** Equirectangular grid of territory indices + 1 (0 = no territory: ocean or unmatched land). */
export interface TerritoryRaster {
  width: number;
  height: number;
  ids: Uint8Array;
  /** Cells written per territory index. */
  cells: Uint32Array;
}

export const MAX_TERRITORIES = 255;

/**
 * Rasterise the features that match `keys`. Even-odd scanline fill sampled at cell centres, so
 * every cell holds exactly one id (no antialiasing to corrupt them). Rings are unwrapped in
 * longitude first and written modulo the width, so polygons that cross the antimeridian are
 * filled correctly whether the data cuts them at ±180° or not. A polygon too small to cover a
 * cell centre still claims the cell it lies in, when no larger territory has it.
 */
export function rasterizeTerritories(features: readonly MapFeature[], keys: readonly TerritoryKey[], width: number, height: number): TerritoryRaster {
  if (keys.length > MAX_TERRITORIES) throw new Error(`At most ${MAX_TERRITORIES} territories fit the map (got ${keys.length}).`);
  const ids = new Uint8Array(width * height);
  const cells = new Uint32Array(keys.length);
  const owner = matchFeatures(features, keys);
  const tiny: { x: number; y: number; t: number }[] = [];
  const sx = width / 360;
  const sy = height / 180;

  for (let f = 0; f < features.length; f++) {
    const t = owner[f];
    if (t < 0) continue;
    const value = t + 1;
    for (const polygon of features[f].polygons) {
      // Edge crossings per row for this polygon.
      const rows = new Map<number, number[]>();
      let cx = 0;
      let cy = 0;
      let n = 0;
      for (const ring of polygon) {
        if (ring.length < 3) continue;
        let offset = 0;
        let px = (ring[0][0] + 180) * sx;
        let py = (90 - ring[0][1]) * sy;
        let prevLon = ring[0][0];
        for (let i = 1; i <= ring.length; i++) {
          const p = ring[i % ring.length];
          // Unwrap: a jump of more than half a turn is the antimeridian, not an edge across the world.
          const d = p[0] - prevLon;
          if (d > 180) offset -= 360;
          else if (d < -180) offset += 360;
          prevLon = p[0];
          const x = (p[0] + offset + 180) * sx;
          const y = (90 - p[1]) * sy;
          cx += x;
          cy += y;
          n++;
          if (y !== py) {
            const top = Math.min(py, y);
            const bottom = Math.max(py, y);
            // Rows whose centre (r + 0.5) lies in [top, bottom).
            const r0 = Math.max(0, Math.ceil(top - 0.5));
            const r1 = Math.min(height - 1, Math.ceil(bottom - 0.5) - 1);
            const slope = (x - px) / (y - py);
            for (let r = r0; r <= r1; r++) {
              const cross = px + (r + 0.5 - py) * slope;
              const list = rows.get(r);
              if (list) list.push(cross);
              else rows.set(r, [cross]);
            }
          }
          px = x;
          py = y;
        }
      }
      let written = 0;
      for (const [r, list] of rows) {
        list.sort((a, b) => a - b);
        const base = r * width;
        for (let i = 0; i + 1 < list.length; i += 2) {
          const c0 = Math.ceil(list[i] - 0.5);
          const c1 = Math.min(Math.ceil(list[i + 1] - 0.5) - 1, c0 + width - 1);
          for (let c = c0; c <= c1; c++) {
            ids[base + (((c % width) + width) % width)] = value;
            written++;
          }
        }
      }
      cells[t] += written;
      if (written === 0 && n > 0) tiny.push({ x: cx / n, y: cy / n, t });
    }
  }

  for (const p of tiny) {
    const c = ((Math.floor(p.x) % width) + width) % width;
    const r = Math.min(height - 1, Math.max(0, Math.floor(p.y)));
    const at = r * width + c;
    // Never take a cell from a territory that owns it properly, unless this one has nothing at all.
    if (ids[at] === 0 || cells[p.t] === 0) {
      if (ids[at] !== 0) cells[ids[at] - 1]--;
      ids[at] = p.t + 1;
      cells[p.t]++;
    }
  }
  return { width, height, ids, cells };
}

/** Index of the territory at a latitude / longitude (degrees), or -1. */
export function territoryAt(raster: TerritoryRaster, latDeg: number, lonDeg: number): number {
  const { width, height } = raster;
  const u = (((lonDeg + 180) / 360) % 1 + 1) % 1;
  const c = Math.min(width - 1, Math.floor(u * width));
  const r = Math.min(height - 1, Math.max(0, Math.floor(((90 - latDeg) / 180) * height)));
  return raster.ids[r * width + c] - 1;
}
