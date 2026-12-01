/**
 * Shared geometry for planet layers. Shading is analytic (ray / sphere in the fragment shader),
 * so meshes only need positions and enough tessellation for a tight silhouette.
 */
import * as THREE from 'three';

/**
 * Unit cube-sphere (normalised cube): near-uniform triangles, no pole pinching.
 * `segments` = quads per cube-face edge.
 */
export function createCubeSphereGeometry(segments: number): THREE.BufferGeometry {
  const n = Math.max(2, Math.floor(segments));
  const vertsPerFace = (n + 1) * (n + 1);
  const positions = new Float32Array(vertsPerFace * 6 * 3);
  const indices = new Uint32Array(n * n * 6 * 6);
  // Face bases: (right, up, forward) with right x up = forward so triangles wind counter-clockwise outside.
  const faces: [number[], number[], number[]][] = [
    [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
    [[0, 0, 1], [0, 1, 0], [-1, 0, 0]],
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
    [[1, 0, 0], [0, 0, 1], [0, -1, 0]],
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
  ];
  let p = 0;
  let k = 0;
  for (let f = 0; f < 6; f++) {
    const [r, u, w] = faces[f]!;
    const base = f * vertsPerFace;
    for (let j = 0; j <= n; j++) {
      // tan() warp equalises the angular size of the quads across the face.
      const b = Math.tan(((j / n) * 2 - 1) * (Math.PI / 4));
      for (let i = 0; i <= n; i++) {
        const a = Math.tan(((i / n) * 2 - 1) * (Math.PI / 4));
        const x = w[0]! + a * r[0]! + b * u[0]!;
        const y = w[1]! + a * r[1]! + b * u[1]!;
        const z = w[2]! + a * r[2]! + b * u[2]!;
        const inv = 1 / Math.hypot(x, y, z);
        positions[p++] = x * inv;
        positions[p++] = y * inv;
        positions[p++] = z * inv;
      }
    }
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const a = base + j * (n + 1) + i;
        const b = a + 1;
        const c = a + (n + 1);
        const d = c + 1;
        indices[k++] = a; indices[k++] = b; indices[k++] = d;
        indices[k++] = a; indices[k++] = d; indices[k++] = c;
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  g.boundingBox = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
  return g;
}

/**
 * How far a mesh with `segments` quads per 90 degrees must be inflated so the faceted hull still
 * contains the true unit sphere (the fragment shader then cuts the exact silhouette).
 */
export function circumscribeScale(segments: number): number {
  // Worst case is the centre of a quad: half-diagonal of a cell spanning (pi/2)/segments per side.
  const half = Math.PI / 4 / segments;
  return 1 / (Math.cos(half) * Math.cos(half));
}

/** Flat annulus in the XZ plane (y = 0), radius 1 at the outer edge of the hull; the shader trims radii. */
export function createRingGeometry(innerRadius: number, outerRadius: number, segments: number): THREE.BufferGeometry {
  const n = Math.max(8, Math.floor(segments));
  // Circumscribe the outer circle and inscribe the inner one so the polygon covers the whole annulus.
  const outer = outerRadius / Math.cos(Math.PI / n);
  const inner = innerRadius * 0.98;
  const positions = new Float32Array((n + 1) * 2 * 3);
  const indices = new Uint16Array(n * 6);
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    positions.set([c * inner, 0, s * inner, c * outer, 0, s * outer], i * 6);
  }
  for (let i = 0; i < n; i++) {
    const a = i * 2;
    indices.set([a, a + 1, a + 3, a, a + 3, a + 2], i * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), outer);
  return g;
}
