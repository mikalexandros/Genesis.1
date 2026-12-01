import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeTopology, matchFeatures, rasterizeTerritories, territoryAt, type MapFeature, type TerritoryRaster } from '../../src/core/worldMap';
import { sim } from '../../src/sim';
import type { TerritoryView } from '../../src/sim/types';

const topo = JSON.parse(readFileSync(new URL('../../public/assets/world/countries-50m.json', import.meta.url), 'utf8'));

describe('TopoJSON decoder', () => {
  it('decodes quantised arcs, reversed arcs and shared joints', () => {
    const t = {
      type: 'Topology',
      transform: { scale: [0.5, 0.5], translate: [10, 20] },
      // A square (10,20)-(12,22) split into two arcs; the second is referenced reversed.
      arcs: [
        [[0, 0], [4, 0], [0, 4]],          // (10,20) → (12,20) → (12,22)
        [[0, 0], [0, 4], [4, 0]],          // (10,20) → (10,22) → (12,22)
      ],
      objects: { countries: { type: 'GeometryCollection', geometries: [{ type: 'Polygon', id: 7, properties: { name: 'Square' }, arcs: [[0, ~1]] }] } },
    };
    const [f] = decodeTopology(t);
    expect(f.id).toBe('7');
    expect(f.name).toBe('Square');
    expect(f.polygons).toEqual([[[[10, 20], [12, 20], [12, 22], [10, 22], [10, 20]]]]);
  });

  it('rejects things that are not topologies', () => {
    expect(() => decodeTopology({})).toThrow();
    expect(() => decodeTopology({ type: 'Topology', arcs: [], objects: {} })).toThrow();
  });

  it('reads the Natural Earth map', () => {
    const features = decodeTopology(topo);
    expect(features.length).toBe(241);
    for (const f of features) for (const p of f.polygons) for (const r of p) {
      expect(r.length).toBeGreaterThanOrEqual(4);
      expect(r[0]).toEqual(r[r.length - 1]);
    }
  });
});

describe('territory raster', () => {
  const state = sim.createGame({ scenarioId: 'modern' });
  const territories: TerritoryView[] = sim.territories(state);
  const features: MapFeature[] = decodeTopology(topo);
  const t0 = performance.now();
  const raster: TerritoryRaster = rasterizeTerritories(features, territories, 2048, 1024);
  const ms = performance.now() - t0;
  const at = (lat: number, lon: number): string | null => territories[territoryAt(raster, lat, lon)]?.id ?? null;

  it('every territory of the simulation is on the map', () => {
    const owner = matchFeatures(features, territories);
    const found = new Set(owner.filter((i) => i >= 0));
    expect(territories.filter((_, i) => !found.has(i)).map((t) => t.id)).toEqual([]);
    expect(territories.filter((_, i) => raster.cells[i] === 0).map((t) => t.id)).toEqual([]);
  });

  it('is fast enough to run at load', () => {
    expect(ms).toBeLessThan(1000);
  });

  it('finds known places', () => {
    expect(at(48.86, 2.35)).toBe('FRA');      // Paris
    expect(at(-15.79, -47.88)).toBe('BRA');   // Brasília
    expect(at(-35.28, 149.13)).toBe('AUS');   // Canberra
    expect(at(38.9, -77.04)).toBe('USA');     // Washington
    expect(at(64.8, -147.7)).toBe('USA');     // Fairbanks, Alaska
    expect(at(39.9, 116.4)).toBe('CHN');      // Beijing
    expect(at(-1.29, 36.82)).toBe('KEN');     // Nairobi
    expect(at(64.15, -21.94)).toBe('ISL');    // Reykjavík
    expect(at(-41.29, 174.78)).toBe('NZL');   // Wellington
    expect(at(-29.6, 28.2)).toBe('LSO');      // Lesotho: a hole in South Africa
    expect(at(-30.5, 24.0)).toBe('ZAF');
  });

  it('keeps east and west the right way round', () => {
    expect(at(35.68, 139.69)).toBe('JPN');    // Tokyo is east
    expect(at(19.43, -99.13)).toBe('MEX');    // Mexico City is west
    expect(at(-33.45, -70.67)).toBe('CHL');
  });

  it('handles the antimeridian', () => {
    expect(at(66.5, 175)).toBe('RUS');        // Chukotka, west of the line
    expect(at(66.5, -175)).toBe('RUS');       // Chukotka, east of the line
    expect(at(-17.8, 178.0)).toBe('FJI');     // Viti Levu
    expect(at(-16.6, 179.2)).toBe('FJI');     // Vanua Levu
    expect(at(-16.85, -179.97)).toBe('FJI');  // Taveuni, across the line
  });

  it('leaves the oceans empty', () => {
    expect(territoryAt(raster, 0, -30)).toBe(-1);     // mid-Atlantic
    expect(territoryAt(raster, 0, 180)).toBe(-1);     // Pacific at the date line
    expect(territoryAt(raster, 0, -180)).toBe(-1);
    expect(territoryAt(raster, -40, 90)).toBe(-1);    // Indian Ocean
    expect(territoryAt(raster, 89.9, 0)).toBe(-1);    // Arctic Ocean
  });

  it('fills a polygon that crosses the antimeridian without being cut', () => {
    const square: MapFeature = { id: '1', name: 'X', polygons: [[[[170, -10], [-170, -10], [-170, 10], [170, 10], [170, -10]]]] };
    const r = rasterizeTerritories([square], [{ featureId: '1', featureName: 'X' }], 360, 180);
    expect(territoryAt(r, 0, 175)).toBe(0);
    expect(territoryAt(r, 0, -175)).toBe(0);
    expect(territoryAt(r, 0, 179.9)).toBe(0);
    expect(territoryAt(r, 0, 0)).toBe(-1);
    expect(territoryAt(r, 0, 160)).toBe(-1);
    expect(r.cells[0]).toBe(20 * 20);
  });

  it('respects holes and gives sub-cell polygons a cell', () => {
    const ringed: MapFeature = {
      id: '1', name: 'Ring',
      polygons: [[[[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]], [[5, 5], [5, 15], [15, 15], [15, 5], [5, 5]]]],
    };
    const dot: MapFeature = { id: '2', name: 'Dot', polygons: [[[[40.1, 40.1], [40.2, 40.1], [40.2, 40.2], [40.1, 40.2], [40.1, 40.1]]]] };
    const r = rasterizeTerritories([ringed, dot], [{ featureId: '1', featureName: '' }, { featureId: '2', featureName: '' }], 360, 180);
    expect(territoryAt(r, 2, 2)).toBe(0);
    expect(territoryAt(r, 10, 10)).toBe(-1);
    expect(territoryAt(r, 40.15, 40.15)).toBe(1);
    expect(r.cells[1]).toBe(1);
  });

  it('the cultures phase uses the same cells', () => {
    const early = sim.createGame({ scenarioId: sim.scenarios.find((s) => s.available && sim.geoStatus(sim.createGame({ scenarioId: s.id })).phase === 'cultures')?.id ?? 'modern' });
    const list = sim.territories(early);
    expect(list.map((t) => t.featureId + '|' + t.featureName)).toEqual(territories.map((t) => t.featureId + '|' + t.featureName));
  });
});
