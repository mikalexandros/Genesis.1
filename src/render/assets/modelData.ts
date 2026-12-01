/**
 * Phase 8: a loaded GLB flattened into ONE indexed geometry for the model shader (modelBatch.ts), so a model is a
 * single instanced draw however many nodes / materials it has.
 *
 *   attributes  position, normal, uv (texture-transform applied), aMat (material index), aSpin (1 on `spin*` nodes),
 *               uv1 (baked ambient-occlusion layout, texture-transform applied; −2 = no AO for that part)
 *   ao          the asset's baked ambient-occlusion map (glTF occlusionTexture on TEXCOORD_1, Blender Cycles bake in
 *               tools/blender/genesis_kit.py bake_ao); null when the asset has none.
 *   materials   ≤ MODEL_MAX_MATERIALS entries: linear base colour, texture slot (≤ MODEL_MAX_TEXTURES distinct maps),
 *               metalness, roughness, emissive colour × strength and a render-hint kind from the material NAME
 *               (tools/blender/genesis_kit.py): window → night glow, nav_* → blink, strobe → flash, engine → throttle,
 *               glass → glossy dome.
 *   spin        `spin*` nodes keep their local frame; `spinPivot` is the node origin (model frame). They turn about
 *               the model's X axis in the shader.
 *   engines     centroids of each engine-glow part (model frame): where the renderer puts engine flares.
 *
 * ModelData is cached per URL for the life of the page (shared by every layer that draws the model; layers never
 * dispose it).
 */
import * as THREE from 'three';

export const MODEL_MAX_MATERIALS = 16;
export const MODEL_MAX_TEXTURES = 6;

/** Emissive / shading hint per material (modelBatch.ts shader). */
export const MAT_KIND = { plain: 0, window: 1, nav: 2, strobe: 3, engine: 4, glass: 5, glow: 6 } as const;

export interface ModelData {
  geometry: THREE.BufferGeometry;
  textures: THREE.Texture[];
  /** Baked ambient occlusion (red channel) sampled with uv1, or null. */
  ao: THREE.Texture | null;
  /** Per material: rgb linear albedo, w texture slot (−1 none). */
  matA: Float32Array;
  /** Per material: x metalness, y roughness, z MAT_KIND, w 0. */
  matB: Float32Array;
  /** Per material: rgb emissive × strength (linear), w 0. */
  matE: Float32Array;
  spinPivot: THREE.Vector3;
  engines: THREE.Vector3[];
  /** Model-frame bounds (longest side ≈ 1). */
  bounds: THREE.Box3;
}

export function kindOf(name: string): number {
  const n = name.toLowerCase();
  if (n.startsWith('window')) return MAT_KIND.window;
  if (n.startsWith('nav')) return MAT_KIND.nav;
  if (n.startsWith('strobe')) return MAT_KIND.strobe;
  if (n.startsWith('engine')) return MAT_KIND.engine;
  if (n.startsWith('glass')) return MAT_KIND.glass;
  return MAT_KIND.plain;
}

function spinAncestor(o: THREE.Object3D): THREE.Object3D | null {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p.name.toLowerCase().startsWith('spin')) return p;
  return null;
}

/** Flattens a GLTF scene (as GLTFLoader returns it). Never throws for well-formed scenes; empty → null. */
export function buildModelData(scene: THREE.Object3D): ModelData | null {
  scene.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
  if (!meshes.length) return null;

  const matIndex = new Map<THREE.Material, number>();
  const texSlot = new Map<unknown, number>();
  const textures: THREE.Texture[] = [];
  const matA = new Float32Array(MODEL_MAX_MATERIALS * 4);
  const matB = new Float32Array(MODEL_MAX_MATERIALS * 4);
  const matE = new Float32Array(MODEL_MAX_MATERIALS * 4);
  const spinPivot = new THREE.Vector3();
  const engineSums = new Map<THREE.Mesh, { s: THREE.Vector3; n: number }>();
  let ao: THREE.Texture | null = null;

  const materialOf = (m: THREE.Material): number => {
    const known = matIndex.get(m);
    if (known !== undefined) return known;
    const i = Math.min(matIndex.size, MODEL_MAX_MATERIALS - 1);
    matIndex.set(m, i);
    const sm = m as THREE.MeshStandardMaterial;
    const c = sm.color ?? new THREE.Color(1, 1, 1);
    let slot = -1;
    if (sm.map) {
      const key = sm.map.source;
      slot = texSlot.get(key) ?? -1;
      if (slot < 0 && textures.length < MODEL_MAX_TEXTURES) {
        slot = textures.length;
        texSlot.set(key, slot);
        const t = sm.map;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 4;
        t.needsUpdate = true;
        textures.push(t);
      }
    }
    if (!ao && sm.aoMap) {
      ao = sm.aoMap;
      ao.wrapS = ao.wrapT = THREE.ClampToEdgeWrapping;
      ao.colorSpace = THREE.NoColorSpace;
      ao.needsUpdate = true;
    }
    matA.set([c.r, c.g, c.b, slot], i * 4);
    matB.set([sm.metalness ?? 0, sm.roughness ?? 0.6, kindOf(m.name), 0], i * 4);
    const e = sm.emissive ?? new THREE.Color(0, 0, 0);
    const k = sm.emissiveIntensity ?? 1;
    matE.set([e.r * k, e.g * k, e.b * k, 0], i * 4);
    return i;
  };

  let vCount = 0;
  let iCount = 0;
  for (const m of meshes) {
    const g = m.geometry;
    vCount += g.getAttribute('position').count;
    iCount += g.index ? g.index.count : g.getAttribute('position').count;
  }
  const pos = new Float32Array(vCount * 3);
  const nor = new Float32Array(vCount * 3);
  const uv = new Float32Array(vCount * 2);
  const uv1 = new Float32Array(vCount * 2).fill(-2);
  const mat = new Float32Array(vCount);
  const spin = new Float32Array(vCount);
  const index = vCount > 65535 ? new Uint32Array(iCount) : new Uint16Array(iCount);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const t = new THREE.Vector2();
  const nm = new THREE.Matrix3();
  let vo = 0;
  let io = 0;
  for (const mesh of meshes) {
    const g = mesh.geometry;
    const material = Array.isArray(mesh.material) ? mesh.material[0]! : mesh.material;
    const mi = materialOf(material);
    const spinNode = spinAncestor(mesh);
    const pivot = new THREE.Vector3();
    if (spinNode) {
      spinNode.getWorldPosition(pivot);
      spinPivot.copy(pivot);
    }
    const world = mesh.matrixWorld;
    nm.getNormalMatrix(world);
    const P = g.getAttribute('position');
    const N = g.getAttribute('normal');
    const U = g.getAttribute('uv');
    const map = (material as THREE.MeshStandardMaterial).map;
    const aoMap = (material as THREE.MeshStandardMaterial).aoMap;
    const U1 = aoMap ? g.getAttribute('uv1') : undefined;
    const isEngine = kindOf(material.name) === MAT_KIND.engine;
    const eng = { s: new THREE.Vector3(), n: 0 };
    for (let k = 0; k < P.count; k++) {
      p.fromBufferAttribute(P, k).applyMatrix4(world);
      if (isEngine) { eng.s.add(p); eng.n++; }
      if (spinNode) p.sub(pivot);
      pos[(vo + k) * 3] = p.x; pos[(vo + k) * 3 + 1] = p.y; pos[(vo + k) * 3 + 2] = p.z;
      if (N) n.fromBufferAttribute(N, k).applyMatrix3(nm).normalize();
      else n.set(0, 1, 0);
      nor[(vo + k) * 3] = n.x; nor[(vo + k) * 3 + 1] = n.y; nor[(vo + k) * 3 + 2] = n.z;
      if (U) {
        t.set(U.getX(k), U.getY(k));
        if (map) t.multiply(map.repeat).add(map.offset);
        uv[(vo + k) * 2] = t.x; uv[(vo + k) * 2 + 1] = t.y;
      }
      if (U1 && aoMap) {
        t.set(U1.getX(k), U1.getY(k)).multiply(aoMap.repeat).add(aoMap.offset);
        uv1[(vo + k) * 2] = t.x; uv1[(vo + k) * 2 + 1] = t.y;
      }
      mat[vo + k] = mi;
      spin[vo + k] = spinNode ? 1 : 0;
    }
    if (isEngine && eng.n) engineSums.set(mesh, eng);
    if (g.index) {
      for (let k = 0; k < g.index.count; k++) index[io + k] = g.index.getX(k) + vo;
      io += g.index.count;
    } else {
      for (let k = 0; k < P.count; k++) index[io + k] = vo + k;
      io += P.count;
    }
    vo += P.count;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
  geometry.setAttribute('aMat', new THREE.BufferAttribute(mat, 1));
  geometry.setAttribute('aSpin', new THREE.BufferAttribute(spin, 1));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.9);
  const engines = [...engineSums.values()].map((e) => e.s.divideScalar(e.n));
  // Spin parts sit in their pivot frame: bounds put them back in place.
  return { geometry, textures, ao, matA, matB, matE, spinPivot, engines, bounds: modelBounds(pos, spin, spinPivot) };
}

function modelBounds(pos: Float32Array, spin: Float32Array, pivot: THREE.Vector3): THREE.Box3 {
  const b = new THREE.Box3();
  const p = new THREE.Vector3();
  for (let i = 0; i < spin.length; i++) {
    p.set(pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!);
    if (spin[i]! > 0.5) p.add(pivot);
    b.expandByPoint(p);
  }
  return b;
}
