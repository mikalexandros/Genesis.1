/**
 * Phase 6 renderer: the player's spaceflight visuals (pure TS / CPU-side three.js, no GPU).
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { transferArcPosition } from '@/core/orbits';
import type { RenderContext, SpaceTrafficFrame } from '@/render/internal';
import { colonyPoints, colonySite } from '@/render/planet/colonies';
import { TRAFFIC_MAX, satelliteCount } from '@/render/planet/orbitals';
import { STATION_MAX, createStationGeometry, stationOrbits, stationPose } from '@/render/planet/stations';
import { MAX_CRAFT, TrafficView } from '@/render/space/traffic/trafficView';
import type { BodyId, CraftVisual } from '@/sim/types';
import { SOL_SYSTEM } from '@/sim/universe/sol';
import { DEMO_CRAFTS } from '../../dev/spaceSamples';

const body = (id: string) => SOL_SYSTEM.bodies.find((b) => b.id === id)!;
const AU = 149_597_870.7;

describe('satellites and stations', () => {
  it('satellite glints grow on a log scale and never take the station belt', () => {
    expect(satelliteCount(0)).toBe(0);
    expect(satelliteCount(1)).toBeGreaterThan(50);
    expect(satelliteCount(11)).toBeGreaterThan(satelliteCount(4));
    expect(satelliteCount(4) / satelliteCount(1)).toBeLessThan(4);
    expect(satelliteCount(1e9)).toBeLessThan(TRAFFIC_MAX);
  });

  it('stations fly low, right-handed attitude frames', () => {
    const orbits = stationOrbits(1234);
    expect(orbits).toHaveLength(STATION_MAX);
    const p = new THREE.Vector3(), a = new THREE.Vector3(), n = new THREE.Vector3();
    for (const o of orbits) {
      expect(o.r).toBeGreaterThan(1.03);
      expect(o.r).toBeLessThan(1.12);
      stationPose(o, 17, p, a, n);
      expect(p.length()).toBeCloseTo(o.r, 6);
      expect(Math.abs(a.dot(p))).toBeLessThan(1e-9);
      const y = p.clone().normalize();
      const det = new THREE.Matrix4().makeBasis(a, y, n).determinant();
      expect(det).toBeCloseTo(1, 6);
    }
  });

  it('the station mesh is one merged buffer with a material id per vertex', () => {
    const g = createStationGeometry('high');
    const pos = g.getAttribute('position');
    const mat = g.getAttribute('aMat');
    expect(pos.count).toBe(mat.count);
    expect(new Set(Array.from(mat.array as Float32Array)).size).toBe(5);
    g.computeBoundingBox();
    expect(g.boundingBox!.max.z - g.boundingBox!.min.z).toBeCloseTo(1, 1);
    expect(createStationGeometry('low').getAttribute('position').count).toBeLessThan(pos.count);
  });
});

describe('settlements', () => {
  it('Sol sites are hand-placed (Moon near side, Mars Jezero) and points sit on the unit sphere', () => {
    const moon = colonySite(body('sol:earth:moon'));
    expect(moon[0]).toBeGreaterThan(0.85); // near side faces +X at lon 0
    const mars = colonySite(body('sol:mars'));
    expect(Math.asin(mars[1]) * 180 / Math.PI).toBeCloseTo(18.4, 1);
    const { site, kind, count } = colonyPoints(body('sol:mars'), 'medium');
    for (let i = 0; i < count; i++) {
      expect(Math.hypot(site[i * 4]!, site[i * 4 + 1]!, site[i * 4 + 2]!)).toBeCloseTo(1, 5);
      expect(site[i * 4 + 3]).toBeGreaterThanOrEqual(0);
      expect(site[i * 4 + 3]).toBeLessThanOrEqual(1);
    }
    expect(new Set(Array.from(kind)).size).toBe(3);
  });

  it('a small outpost is a tight knot; a large colony spreads hundreds of kilometres', () => {
    const mars = body('sol:mars');
    const c = new THREE.Vector3(...colonySite(mars));
    const { site, kind, count } = colonyPoints(mars, 'medium');
    const spread = (amount: number): number => {
      let max = 0;
      for (let i = 0; i < count; i++) {
        if (kind[i] !== 0 || site[i * 4 + 3]! > amount) continue;
        const d = c.angleTo(new THREE.Vector3(site[i * 4]!, site[i * 4 + 1]!, site[i * 4 + 2]!)) * mars.radiusKm;
        max = Math.max(max, d);
      }
      return max;
    };
    expect(spread(0.1)).toBeLessThan(30);
    expect(spread(1)).toBeGreaterThan(200);
  });
});

describe('craft traffic (SYSTEM pass)', () => {
  const ctx = { renderer: { getPixelRatio: () => 1 }, quality: 'medium', assetBase: '/' } as unknown as RenderContext;
  // Bodies at fixed "visual" positions (km, star-relative).
  const where = new Map<BodyId, THREE.Vector3>([
    ['sol:earth', new THREE.Vector3(AU, 0, 0)],
    ['sol:earth:moon', new THREE.Vector3(AU + 384_400, 0, 0)],
    ['sol:mars', new THREE.Vector3(0, 0.02 * AU, -1.52 * AU)],
    ['sol:venus', new THREE.Vector3(-0.72 * AU, 0, 0)],
    ['sol:jupiter', new THREE.Vector3(0, 0, 5.2 * AU)],
    ['sol:saturn', new THREE.Vector3(9.5 * AU, 0, 0)],
  ]);
  const shared = new THREE.Vector3();
  const frame = (crafts: CraftVisual[]): SpaceTrafficFrame => ({
    dtReal: 1 / 60, time: 3, crafts, kmPerUnit: 1e6, cameraPosKm: new THREE.Vector3(0, 3 * AU, 0),
    bodyPositionKm: (id) => (where.has(id) ? shared.copy(where.get(id)!) : null),
  });
  const pointAttr = (v: TrafficView) => (v.object.children[1] as THREE.Points).geometry;
  const lineAttr = (v: TrafficView) => (v.object.children[0] as THREE.LineSegments).geometry;

  it('an arc ends on the target and the craft sits on it at its progress', () => {
    const v = new TrafficView(ctx, SOL_SYSTEM);
    const craft: CraftVisual = {
      missionId: 1, type: 'colony-ship', kind: 'ship', status: 'in-transit', fromBodyId: 'sol:earth', toBodyId: 'sol:mars', progress: 1,
      arc: { centralId: SOL_SYSTEM.star.id, r1Km: AU, r2Km: 1.52 * AU, sweepRad: Math.PI }, direction: null,
    };
    v.update(frame([craft]));
    const p = pointAttr(v).getAttribute('position');
    const mars = where.get('sol:mars')!;
    expect(Math.hypot(p.getX(0) * 1e6 - mars.x, p.getY(0) * 1e6 - mars.y, p.getZ(0) * 1e6 - mars.z)).toBeLessThan(1000);
    // Halfway: on the transfer ellipse (r between r1 and r2), not on a straight line.
    v.update(frame([{ ...craft, progress: 0.5 }]));
    const r = Math.hypot(p.getX(0), p.getZ(0)) * 1e6;
    const mid = transferArcPosition(AU, 1.52 * AU, 0, 0.5);
    expect(r).toBeGreaterThan(AU);
    expect(Math.abs(r - Math.hypot(mid[0], mid[2]))).toBeLessThan(0.05 * AU);
    expect(lineAttr(v).drawRange.count).toBeGreaterThan(50);
    v.dispose();
  });

  it('draws every demo craft, skips craft whose bodies are not drawn, caps at MAX_CRAFT', () => {
    const v = new TrafficView(ctx, SOL_SYSTEM);
    v.update(frame(DEMO_CRAFTS));
    expect(pointAttr(v).drawRange.count).toBeGreaterThanOrEqual(DEMO_CRAFTS.length);
    v.update(frame([{ ...DEMO_CRAFTS[0]!, toBodyId: 'sol:nowhere', arc: { ...DEMO_CRAFTS[0]!.arc!, centralId: 'sol:nowhere' } }]));
    expect(pointAttr(v).drawRange.count).toBe(0);
    expect(v.object.children.every((c) => !c.visible)).toBe(true);
    const many = Array.from({ length: MAX_CRAFT + 20 }, (_, i) => ({ ...DEMO_CRAFTS[0]!, missionId: i }));
    v.update(frame(many));
    expect(pointAttr(v).drawRange.count).toBe(MAX_CRAFT);
    v.dispose();
  });

  it('an interstellar probe leaves along its direction and lingers at the system edge', () => {
    const v = new TrafficView(ctx, SOL_SYSTEM);
    const probe = DEMO_CRAFTS.find((c) => c.kind === 'interstellar')!;
    const d = probe.direction!;
    const at = (progress: number): THREE.Vector3 => {
      v.update(frame([{ ...probe, progress }]));
      const p = pointAttr(v).getAttribute('position');
      return new THREE.Vector3(p.getX(0), p.getY(0), p.getZ(0)).multiplyScalar(1e6).sub(where.get('sol:earth')!);
    };
    const early = at(0.001), late = at(0.5);
    expect(late.length()).toBeGreaterThan(early.length());
    expect(late.clone().normalize().dot(new THREE.Vector3(...d))).toBeCloseTo(1, 5);
    expect(late.length()).toBeGreaterThan(30 * AU);
    expect(late.length()).toBeLessThan(45 * AU);
    v.dispose();
  });
});
