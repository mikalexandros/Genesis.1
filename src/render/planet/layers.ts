/**
 * The drawable layers of a planet view and their materials.
 *
 * Draw order inside one body (Mesh.renderOrder): surface 0 -> clouds 1 -> atmosphere 2 -> rings 3.
 * All layers are blended with premultiplied alpha (the surface only at its antialiased limb), test
 * depth, and only the surface writes it. Order BETWEEN bodies comes from the view's root Group
 * (see view.ts), so a whole body is finished before a nearer one is drawn over it.
 */
import * as THREE from 'three';
import type { QualityLevel } from '../api';
import type { PlanetDetail } from '../internal';
import type { MapUniforms } from './mapLayer';
import type { AtmosphereLook, CloudLook, PlanetLook, RingLook, SurfaceLook } from './look';
import { circumscribeScale, createCubeSphereGeometry, createRingGeometry } from './geometry';
import { SURFACE_FRAGMENT, SURFACE_VERTEX } from './glsl/surface';
import { CLOUD_SHELL_FRAGMENT, CLOUD_SHELL_VERTEX } from './glsl/cloudShell';
import { ATMOSPHERE_FRAGMENT, ATMOSPHERE_VERTEX } from './glsl/atmosphereShell';
import { RING_FRAGMENT, RING_VERTEX } from './glsl/rings';

export const ORDER_SURFACE = 0;
export const ORDER_CLOUDS = 1;
export const ORDER_ATMOSPHERE = 2;
export const ORDER_RINGS = 3;

type U<T> = { value: T };

/** Uniforms shared by all layers of one view (updated once per frame). */
export interface SharedUniforms {
  uCamPos: U<THREE.Vector3>;
  uSunDir: U<THREE.Vector3>;
  uSunColor: U<THREE.Vector3>;
  uVisualA: U<THREE.Vector4>;
  uVisualB: U<THREE.Vector4>;
  uAtmBetaR: U<THREE.Vector3>;
  uAtmBetaM: U<THREE.Vector3>;
  uAtmBetaMExt: U<THREE.Vector3>;
  uAtmBetaA: U<THREE.Vector3>;
  uAtmShape: U<THREE.Vector4>;
  uSkyColor: U<THREE.Vector3>;
  uCloudMap: U<THREE.Texture | null>;
  uCloudParams: U<THREE.Vector4>;
  uCloudParams2: U<THREE.Vector4>;
  uCloudColor: U<THREE.Vector3>;
  uNoise: U<THREE.Texture | null>;
  uRingTex: U<THREE.Texture | null>;
  uRingParams: U<THREE.Vector4>;
}

const vec3 = (c: readonly [number, number, number]) => new THREE.Vector3(c[0], c[1], c[2]);

export function createSharedUniforms(look: PlanetLook): SharedUniforms {
  const a = look.atmosphere;
  const c = look.clouds;
  const r = look.rings;
  return {
    uCamPos: { value: new THREE.Vector3(0, 0, 5) },
    uSunDir: { value: new THREE.Vector3(1, 0, 0) },
    uSunColor: { value: new THREE.Vector3(1, 1, 1) },
    uVisualA: { value: new THREE.Vector4(1, 0, 0, 0) },
    uVisualB: { value: new THREE.Vector4(0, 0, 1, 0) },
    uAtmBetaR: { value: a ? vec3(a.betaR) : new THREE.Vector3() },
    uAtmBetaM: { value: a ? vec3(a.betaM) : new THREE.Vector3() },
    uAtmBetaMExt: { value: a ? vec3(a.betaMExt) : new THREE.Vector3() },
    uAtmBetaA: { value: a ? vec3(a.betaA) : new THREE.Vector3() },
    uAtmShape: { value: a ? new THREE.Vector4(a.hR, a.hM, a.top, a.mieG) : new THREE.Vector4(0.003, 0.001, 1.03, 0.7) },
    uSkyColor: { value: a ? vec3(a.skyColor) : new THREE.Vector3() },
    uCloudMap: { value: null },
    uCloudParams: { value: new THREE.Vector4(c?.threshold ?? 2, c?.softness ?? 0.1, c?.altitude ?? 0.004, 0) },
    uCloudParams2: { value: new THREE.Vector4(c?.opacity ?? 0, c?.detail ?? 0, 0, 0) },
    uCloudColor: { value: c ? vec3(c.color) : new THREE.Vector3(1, 1, 1) },
    uNoise: { value: null },
    uRingTex: { value: null },
    uRingParams: { value: r ? new THREE.Vector4(r.inner, r.outer, r.tauMax, r.brightness) : new THREE.Vector4(2, 3, 0, 0) },
  };
}

export function runtimeMaterial(
  renderer: THREE.WebGLRenderer,
  vertexShader: string,
  fragmentShader: string,
  uniforms: Record<string, THREE.IUniform>,
  defines: Record<string, string | number>,
  o: { depthWrite: boolean; depthTest?: boolean; side?: THREE.Side },
): THREE.RawShaderMaterial {
  // RawShaderMaterial does not get three's automatic defines: mirror the one our shaders honour.
  if (renderer.capabilities.logarithmicDepthBuffer) defines.USE_LOGARITHMIC_DEPTH_BUFFER = 1;
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    uniforms,
    defines,
    transparent: true,
    premultipliedAlpha: true,
    blending: THREE.NormalBlending,
    depthTest: o.depthTest ?? true,
    depthWrite: o.depthWrite,
    side: o.side ?? THREE.FrontSide,
    toneMapped: false,
  });
}

export interface Layer {
  readonly meshes: THREE.Mesh[];
  dispose(): void;
}

/* ------------------------------------------------------------------ surface */

export interface SurfaceLayer extends Layer {
  readonly uniforms: {
    uMapA: U<THREE.Texture | null>;
    uMapB: U<THREE.Texture | null>;
    uMapC: U<THREE.Texture | null>;
    /** Night-light colour (look default, or the alien tint of BodyVisualState.cityLightsTint). */
    uEmissiveColor: U<THREE.Vector3>;
    uLightTone: U<THREE.Vector3>;
    /** x ruins 0..1 */
    uCivA: U<THREE.Vector4>;
  };
}

/** Sodium-orange fringe of dim human city lights (relative to the bright LED core). */
export const HUMAN_LIGHT_TONE: readonly [number, number, number] = [1.0, 0.86, 0.62];

let noMap: THREE.DataTexture | null = null;
/** Map uniforms with the layer switched off (uGeoParams.x = 0): the map code compiles in but never runs. */
function noMapUniforms(): MapUniforms {
  if (!noMap) {
    noMap = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    noMap.magFilter = noMap.minFilter = THREE.NearestFilter;
    noMap.generateMipmaps = false;
    noMap.needsUpdate = true;
  }
  return { uGeoIds: { value: noMap }, uGeoData: { value: noMap }, uGeoParams: { value: new THREE.Vector4(0, 0, 1, 1) } };
}

/** `map`: uniforms of the world-map layer when this body carries it (solid hero views only). */
export function createSurfaceLayer(renderer: THREE.WebGLRenderer, look: PlanetLook, detail: PlanetDetail, shared: SharedUniforms, map: MapUniforms | null = null): SurfaceLayer {
  const s: SurfaceLook = look.surface;
  const segments = detail === 'hero' ? 64 : 16;
  const geometry = createCubeSphereGeometry(segments);
  const defines: Record<string, string | number> = {};
  if (s.gas) defines.SURF_GAS = 1;
  if (detail === 'low') defines.SURF_LOW = 1;
  if (look.atmosphere) defines.HAS_ATMO = 1;
  if (look.clouds) defines.HAS_CLOUDS = 1;
  if (look.rings) defines.HAS_RINGS = 1;
  // Earth's hero view always gets the map code (switched off by uGeoParams.x = 0 when there is no map, as in
  // Empire mode). One program for every Earth close-up: the variant without HAS_GEO was only ever needed in
  // Empire mode, and on Windows (ANGLE / Direct3D) compiling it hung the GPU right after "Start empire".
  const geo = !s.gas && detail === 'hero' ? (map ?? (look.source === 'earth' ? noMapUniforms() : null)) : null;
  if (geo) defines.HAS_GEO = 1;
  if (look.source === 'solid' && !s.gas) defines.PROC_LIFE = 1;
  const own = {
    uMapA: { value: null as THREE.Texture | null },
    uMapB: { value: null as THREE.Texture | null },
    uMapC: { value: null as THREE.Texture | null },
    uEmissiveColor: { value: vec3(s.emissive) },
    uLightTone: { value: vec3(HUMAN_LIGHT_TONE) },
    uCivA: { value: new THREE.Vector4(0, 0, 0, 0) },
  };
  const uniforms: Record<string, THREE.IUniform> = {
    ...shared,
    ...own,
    ...(geo ?? {}),
    uHull: { value: circumscribeScale(segments) * 1.0004 },
    uOceanShallow: { value: vec3(s.oceanShallow) },
    uOceanMid: { value: vec3(s.oceanMid) },
    uOceanDeep: { value: vec3(s.oceanDeep) },
    uSnowColor: { value: vec3(s.snow) },
    uSeaIceColor: { value: vec3(s.seaIce) },
    uBareA: { value: vec3(s.bareA) },
    uBareB: { value: vec3(s.bareB) },
    uLavaColor: { value: vec3(s.lava) },
    uShade: { value: new THREE.Vector4(s.relief, s.lunar, s.oceanAlpha, s.nightAmbient) },
    uShade2: { value: new THREE.Vector4(s.ocean, s.ice, s.polarGain, s.limbDarkening) },
    uDetail: { value: new THREE.Vector4(s.detailFreq, s.coastBreakKm, s.iceBreakC, s.detailNormal) },
    uGlow: { value: new THREE.Vector4(s.glow[0], s.glow[1], 0, 0) },
    uLifeA: { value: new THREE.Vector4(s.bloomColor[0], s.bloomColor[1], s.bloomColor[2], s.bloom) },
  };
  const material = runtimeMaterial(renderer, SURFACE_VERTEX, SURFACE_FRAGMENT, uniforms, defines, { depthWrite: true });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = ORDER_SURFACE;
  mesh.frustumCulled = true;
  return {
    meshes: [mesh],
    uniforms: own,
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

/* ------------------------------------------------------------------ clouds */

export function createCloudLayer(renderer: THREE.WebGLRenderer, look: PlanetLook, clouds: CloudLook, shared: SharedUniforms): Layer {
  const segments = 64;
  const geometry = createCubeSphereGeometry(segments);
  const defines: Record<string, string | number> = {};
  if (look.atmosphere) defines.HAS_ATMO = 1;
  const uniforms: Record<string, THREE.IUniform> = {
    ...shared,
    uHull: { value: (1 + clouds.altitude) * circumscribeScale(segments) * 1.0004 },
  };
  const material = runtimeMaterial(renderer, CLOUD_SHELL_VERTEX, CLOUD_SHELL_FRAGMENT, uniforms, defines, { depthWrite: false });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = ORDER_CLOUDS;
  return {
    meshes: [mesh],
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

/* ------------------------------------------------------------------ atmosphere */

export interface AtmosphereLayer extends Layer {
  /** Pick the shell variant for the camera radius (planet radii): outside -> front faces, inside -> back faces. */
  setCameraRadius(r: number): void;
}

const STEPS: Record<QualityLevel, number> = { low: 8, medium: 12, high: 16, ultra: 24 };

export function createAtmosphereLayer(renderer: THREE.WebGLRenderer, look: PlanetLook, atm: AtmosphereLook, quality: QualityLevel, shared: SharedUniforms): AtmosphereLayer {
  const segments = 48;
  const geometry = createCubeSphereGeometry(segments);
  const hull = atm.top * circumscribeScale(segments) * 1.0004;
  const defines: Record<string, string | number> = { STEPS: STEPS[quality] };
  if (look.clouds) defines.HAS_CLOUDS = 1;
  const uniforms: Record<string, THREE.IUniform> = {
    ...shared,
    uHull: { value: hull },
    uScatterGain: { value: atm.scatterGain },
  };
  // Seen from outside: front faces, depth-tested so nearer bodies hide it.
  const outer = runtimeMaterial(renderer, ATMOSPHERE_VERTEX, ATMOSPHERE_FRAGMENT, uniforms, { ...defines }, { depthWrite: false });
  // Camera inside the shell: front faces are behind the eye, so draw the far side without depth test.
  const inner = runtimeMaterial(renderer, ATMOSPHERE_VERTEX, ATMOSPHERE_FRAGMENT, uniforms, { ...defines }, { depthWrite: false, depthTest: false, side: THREE.BackSide });
  const outerMesh = new THREE.Mesh(geometry, outer);
  const innerMesh = new THREE.Mesh(geometry, inner);
  outerMesh.renderOrder = ORDER_ATMOSPHERE;
  innerMesh.renderOrder = ORDER_ATMOSPHERE;
  innerMesh.visible = false;
  return {
    meshes: [outerMesh, innerMesh],
    setCameraRadius(r: number) {
      const inside = r < hull * 1.02;
      outerMesh.visible = !inside;
      innerMesh.visible = inside;
    },
    dispose() {
      geometry.dispose();
      outer.dispose();
      inner.dispose();
    },
  };
}

/* ------------------------------------------------------------------ rings */

export function createRingLayer(renderer: THREE.WebGLRenderer, rings: RingLook, detail: PlanetDetail, shared: SharedUniforms): Layer {
  const geometry = createRingGeometry(rings.inner, rings.outer, detail === 'hero' ? 160 : 48);
  const uniforms: Record<string, THREE.IUniform> = { ...shared };
  const material = runtimeMaterial(renderer, RING_VERTEX, RING_FRAGMENT, uniforms, {}, { depthWrite: false, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = ORDER_RINGS;
  return {
    meshes: [mesh],
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
