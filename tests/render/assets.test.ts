/**
 * Phase 8: Blender model assets (public/models, tools/blender) and their render plumbing — the files exist, are
 * valid quantized GLBs within budget, the registry maps craft to models, a GLTF-like scene flattens into the model
 * shader's single geometry (materials, render hints, spin parts, engines), loading never throws without a DOM, and
 * galaxy territories are drawn from settled systems.
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MODEL_ASSETS, craftModel, modelAllowed, type ModelAssetId } from '@/render/assets/registry';
import { MAT_KIND, buildModelData, kindOf } from '@/render/assets/modelData';
import { getModelData, modelStatus } from '@/render/assets/loader';
import { TERRITORY_REACH_LY, territoryBlobs } from '@/render/space/galaxy/galaxyView';
import { outpostLayout } from '@/render/planet/outpost';
import { trafficPose } from '@/render/planet/satelliteModels';
import { trafficOrbits } from '@/render/planet/orbitals';
import type { RenderContext } from '@/render/internal';
import { makeDemoGalaxyMap } from '../../dev/galaxySamples';

const ROOT = resolve(__dirname, '../..');

function glbJson(buf: Buffer): { json: Record<string, unknown>; total: number } {
  expect(buf.readUInt32LE(0)).toBe(0x46546c67); // 'glTF'
  expect(buf.readUInt32LE(4)).toBe(2);
  const len = buf.readUInt32LE(12);
  expect(buf.readUInt32LE(16)).toBe(0x4e4f534a); // JSON chunk
  return { json: JSON.parse(buf.subarray(20, 20 + len).toString('utf8')), total: buf.readUInt32LE(8) };
}

describe('model assets (public/models)', () => {
  for (const def of Object.values(MODEL_ASSETS)) {
    it(`${def.id}: a valid quantized GLB from its Blender script, within budget`, () => {
      expect(existsSync(resolve(ROOT, def.source))).toBe(true);
      const path = resolve(ROOT, 'public/models', def.file);
      expect(existsSync(path)).toBe(true);
      const buf = readFileSync(path);
      expect(buf.length / 1024).toBeLessThanOrEqual(def.budgetKb);
      const { json, total } = glbJson(buf);
      expect(total).toBe(buf.length);
      expect(json.extensionsRequired).toContain('KHR_mesh_quantization');
      const meshes = json.meshes as { primitives: unknown[] }[];
      expect(meshes.length).toBeGreaterThan(0);
      const mats = (json.materials as { name: string }[]).map((m) => m.name);
      expect(mats.length).toBeLessThanOrEqual(16);
      expect(((json.images as unknown[]) ?? []).length).toBeLessThanOrEqual(6);
    });
  }

  it('the large hulls carry a Blender-baked ambient-occlusion map (occlusionTexture on TEXCOORD_1)', () => {
    for (const id of ['space-station', 'colony-ship', 'survey-ship', 'outpost-ship', 'habitat-dome'] as ModelAssetId[]) {
      const { json } = glbJson(readFileSync(resolve(ROOT, 'public/models', MODEL_ASSETS[id].file)));
      const mats = json.materials as { occlusionTexture?: { index: number; texCoord?: number } }[];
      expect(mats.every((m) => m.occlusionTexture?.texCoord === 1), id).toBe(true);
      const prims = (json.meshes as { primitives: { attributes: Record<string, number> }[] }[]).flatMap((m) => m.primitives);
      expect(prims.every((p) => p.attributes.TEXCOORD_1 !== undefined), id).toBe(true);
      expect((json.images as { name: string }[]).some((i) => i.name === `${id}_ao`), id).toBe(true);
    }
  });

  it('spin nodes only where something turns (station ring, colony drum)', () => {
    const spinning = (id: ModelAssetId): boolean => {
      const { json } = glbJson(readFileSync(resolve(ROOT, 'public/models', MODEL_ASSETS[id].file)));
      return (json.nodes as { name: string }[]).some((n) => n.name.startsWith('spin'));
    };
    expect(spinning('space-station')).toBe(true);
    expect(spinning('colony-ship')).toBe(true);
    expect(spinning('probe')).toBe(false);
  });

  it('craft map to models by kind and mission type; quality gates loading', () => {
    expect(craftModel('rocket')).toBe('rocket');
    expect(craftModel('crewed')).toBe('crewed-capsule');
    expect(craftModel('ship', 'colony-ship')).toBe('colony-ship');
    expect(craftModel('ship', 'survey')).toBe('survey-ship');
    expect(craftModel('ship', 'outpost')).toBe('outpost-ship');
    expect(craftModel('interstellar', 'interstellar-probe')).toBe('interstellar-probe');
    expect(modelAllowed('space-station', 'low')).toBe(false);
    expect(modelAllowed('space-station', 'medium')).toBe(true);
  });

  it('loading without a DOM fails quietly → procedural fallback', () => {
    const ctx = { renderer: {}, quality: 'high', assetBase: '/' } as unknown as RenderContext;
    expect(() => getModelData(ctx, 'probe')).not.toThrow();
    expect(getModelData(ctx, 'probe')).toBeNull();
    expect(modelStatus(ctx, 'probe')).toBe('failed');
    expect(getModelData({ ...ctx, quality: 'low' }, 'satellite')).toBeNull();
  });
});

describe('buildModelData (model shader geometry)', () => {
  const mat = (name: string, emissive = 0): THREE.MeshStandardMaterial => {
    const m = new THREE.MeshStandardMaterial({ color: 0x808080, metalness: 0.5, roughness: 0.4, emissive: new THREE.Color(emissive, emissive, emissive) });
    m.name = name;
    return m;
  };

  it('flattens nodes into one indexed geometry with material slots, hints, spin parts and engines', () => {
    const scene = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 0.2), mat('hull_white'));
    const engine = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.02), mat('engine_glow', 1));
    engine.position.set(-0.5, 0, 0);
    const spin = new THREE.Group();
    spin.name = 'spin';
    spin.position.set(0.2, 0, 0);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.03, 4, 12), mat('window_warm', 2));
    spin.add(ring);
    scene.add(hull, engine, spin);
    const d = buildModelData(scene)!;
    expect(d).not.toBeNull();
    const n = hull.geometry.getAttribute('position').count + engine.geometry.getAttribute('position').count + ring.geometry.getAttribute('position').count;
    expect(d.geometry.getAttribute('position').count).toBe(n);
    expect(d.geometry.index!.count).toBe(hull.geometry.index!.count + engine.geometry.index!.count + ring.geometry.index!.count);
    const aMat = d.geometry.getAttribute('aMat').array as Float32Array;
    const aSpin = d.geometry.getAttribute('aSpin').array as Float32Array;
    expect(new Set(aMat)).toEqual(new Set([0, 1, 2]));
    expect(aSpin.filter((x) => x > 0.5).length).toBe(ring.geometry.getAttribute('position').count);
    expect(d.matB[1 * 4 + 2]).toBe(MAT_KIND.engine);
    expect(d.matB[2 * 4 + 2]).toBe(MAT_KIND.window);
    expect(d.spinPivot.x).toBeCloseTo(0.2);
    expect(d.engines).toHaveLength(1);
    expect(d.engines[0]!.x).toBeCloseTo(-0.5);
    // Bounds put the spin part back in place (ring reaches 0.2 ± 0.03 in x, ±0.33 in y).
    expect(d.bounds.max.y).toBeCloseTo(0.33, 2);
    expect(d.bounds.min.x).toBeCloseTo(-0.6, 2); // engine disc (radius 0.1) at x = −0.5
  });

  it('carries the baked AO map and its uv1 layout (texture transform applied); parts without AO are marked', () => {
    const ao = new THREE.Texture();
    ao.repeat.set(4, 4);
    const withAo = mat('hull_white');
    withAo.aoMap = ao;
    const g = new THREE.BoxGeometry(1, 1, 1);
    g.setAttribute('uv1', g.getAttribute('uv').clone());
    const scene = new THREE.Group();
    scene.add(new THREE.Mesh(g, withAo), new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), mat('hull_grey')));
    const d = buildModelData(scene)!;
    expect(d.ao).toBe(ao);
    const uv1 = d.geometry.getAttribute('uv1').array as Float32Array;
    const n = g.getAttribute('position').count;
    const src = g.getAttribute('uv1');
    expect(uv1[0]).toBeCloseTo(src.getX(0) * 4);
    expect(uv1[n * 2]).toBe(-2);
    expect(buildModelData(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat('hull_white')))!.ao).toBeNull();
  });

  it('material names carry render hints', () => {
    expect(kindOf('window_warm')).toBe(MAT_KIND.window);
    expect(kindOf('nav_red')).toBe(MAT_KIND.nav);
    expect(kindOf('strobe_white')).toBe(MAT_KIND.strobe);
    expect(kindOf('glass_dome')).toBe(MAT_KIND.glass);
    expect(kindOf('hull_white')).toBe(MAT_KIND.plain);
  });
});

describe('planet-view placement', () => {
  it('outpost layout: a central dome with neighbours around it and pads further out, seeded', () => {
    const a = outpostLayout(42), b = outpostLayout(42);
    expect(a).toEqual(b);
    expect(a.domes[0]).toMatchObject({ u: 0, v: 0 });
    for (const d of a.domes.slice(1)) expect(Math.hypot(d.u, d.v)).toBeGreaterThan(1);
    for (const p of a.pads) expect(Math.hypot(p.u, p.v)).toBeGreaterThan(2.5);
  });

  it('satellite models ride the traffic orbits (same formula as the swarm shader)', () => {
    const { orbit } = trafficOrbits(7);
    const p = new THREE.Vector3(), t = new THREE.Vector3();
    trafficPose(orbit, 0, 12.5, p, t);
    expect(p.length()).toBeCloseTo(orbit[0]!, 5);
    expect(t.length()).toBeCloseTo(1, 5);
    expect(Math.abs(p.dot(t))).toBeLessThan(1e-6);
  });
});

describe('galaxy territories from settled systems', () => {
  it('one blob of local reach per settled system; never the full sphere radius', () => {
    const m = makeDemoGalaxyMap(400, 7);
    const index = new Map(m.ids.map((id, i) => [id, i] as const));
    const blobs = territoryBlobs(m, index);
    const settled = m.territories.reduce((s, t) => s + t.systemIds.filter((id) => index.has(id)).length, 0);
    expect(blobs.length).toBe(settled);
    for (const b of blobs) expect(b.radiusLy).toBeLessThanOrEqual(TERRITORY_REACH_LY);
    // No alien territory swallows Sol (the demo's Vaelor sphere has a 38-ly radius around one settled system).
    expect(m.territories.some((t) => t.owner === 'alien' && t.radiusLy > 30)).toBe(true);
    for (const b of territoryBlobs({ ...m, territories: m.territories.filter((t) => t.owner === 'alien') }, index)) {
      expect(Math.hypot(...b.centerLy)).toBeGreaterThan(b.radiusLy);
    }
    const unknown = territoryBlobs({ ...m, territories: [{ ...m.territories[2]!, systemIds: ['nowhere'] }] }, index);
    expect(unknown).toHaveLength(1);
    expect(unknown[0]!.radiusLy).toBe(Math.min(m.territories[2]!.radiusLy, TERRITORY_REACH_LY));
  });
});
