/**
 * The star: an animated photosphere sphere plus one camera-facing quad carrying everything that
 * surrounds it — point core, halo, glare, diffraction rays (sized in screen pixels, so the star
 * never shrinks below a few pixels) and the corona / prominences (sized in star radii).
 */
import * as THREE from 'three';
import type { StarDescriptor } from '@/sim/types';
import type { RenderContext, StarView } from '../../internal';
import { makeMetrics, targetMetrics } from '../shared';
import { GLARE_FRAG, GLARE_VERT, PHOTOSPHERE_FRAG, PHOTOSPHERE_VERT } from './starGlsl';

export function createStarViewImpl(ctx: RenderContext, star: StarDescriptor, opts: { kmPerUnit: number }): StarView {
  const radius = star.radiusKm / opts.kmPerUnit;
  const object = new THREE.Group();
  object.name = `star:${star.id}`;

  // Surface brightness climbs steeply with temperature; compressed so cool dwarfs still read as suns.
  const tempGain = Math.min(1.8, Math.max(0.55, Math.pow(star.temperatureK / 5772, 1.5)));
  const lumGain = Math.min(1.5, Math.max(0.7, Math.pow(Math.max(star.luminositySolar, 1e-4), 0.12)));

  const shared = {
    uCamPos: { value: new THREE.Vector3(0, 0, radius * 100) },
    uRadius: { value: radius },
    uColor: { value: new THREE.Vector3(...starColor(star)) },
    uGain: { value: tempGain },
    uTime: { value: 0 },
    uDiscPx: { value: 1 },
    uPxScale: { value: 1 },
    uPxPerRad: { value: 1000 },
  };
  const glareUniforms = { ...shared, uGain: { value: tempGain * lumGain }, uExtentPx: { value: 260 } };

  const segments = ctx.quality === 'low' ? 64 : 128;
  const sphereGeometry = new THREE.SphereGeometry(radius, segments, segments / 2);
  const sphereMaterial = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: PHOTOSPHERE_VERT,
    fragmentShader: PHOTOSPHERE_FRAG,
    uniforms: shared,
  });
  const sphere = new THREE.Mesh(sphereGeometry, sphereMaterial);
  sphere.name = 'photosphere';
  object.add(sphere);

  const quadGeometry = new THREE.PlaneGeometry(2, 2);
  const glareMaterial = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: GLARE_VERT,
    fragmentShader: GLARE_FRAG,
    uniforms: glareUniforms,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const glare = new THREE.Mesh(quadGeometry, glareMaterial);
  glare.name = 'glare';
  glare.frustumCulled = false; // placed by the vertex shader
  glare.renderOrder = 10;
  object.add(glare);

  const metrics = makeMetrics();
  const prepare = (renderer: THREE.WebGLRenderer, camera: THREE.Camera): void => {
    const m = targetMetrics(renderer, camera, metrics);
    const d = shared.uCamPos.value.length();
    // tan of the angular radius: exact apparent size of the limb.
    const discPx = (m.pxPerRad * radius) / Math.sqrt(Math.max(d * d - radius * radius, radius * radius * 1e-4));
    shared.uDiscPx.value = discPx;
    shared.uPxScale.value = m.pxScale;
    shared.uPxPerRad.value = m.pxPerRad;
    glareUniforms.uExtentPx.value = Math.min(Math.max(280 * m.pxScale, discPx * 7), 5 * Math.max(m.width, m.height));
  };
  sphere.onBeforeRender = (renderer, _scene, camera) => prepare(renderer, camera);
  glare.onBeforeRender = (renderer, _scene, camera) => prepare(renderer, camera);

  return {
    object,
    update(p) {
      shared.uCamPos.value.copy(p.cameraPos);
      // Wrapped so float32 keeps sub-second resolution however long the game runs.
      shared.uTime.value = p.time % 20000;
      // A swarm intercepting part of the light: the disc and (more) its glare dim.
      const dim = Math.min(Math.max(p.dimming ?? 0, 0), 0.95);
      shared.uGain.value = tempGain * (1 - 0.6 * dim);
      glareUniforms.uGain.value = tempGain * lumGain * (1 - 0.85 * dim);
    },
    dispose() {
      sphereGeometry.dispose();
      sphereMaterial.dispose();
      quadGeometry.dispose();
      glareMaterial.dispose();
    },
  };
}

/** The descriptor's tint, or (if it is missing / black) an approximate blackbody colour from the temperature. */
export function starColor(star: StarDescriptor): [number, number, number] {
  const c = star.color;
  if (c && c.length === 3 && c.every((v) => Number.isFinite(v) && v >= 0) && Math.max(c[0], c[1], c[2]) > 0.01) return [c[0], c[1], c[2]];
  // Tanner Helland's fit of the Planck locus (sRGB), converted to linear and normalised to the brightest channel.
  const t = Math.min(Math.max(star.temperatureK || 5772, 1000), 40000) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const lin = [r, g, b].map((v) => Math.pow(Math.min(Math.max(v, 0), 255) / 255, 2.2));
  const m = Math.max(lin[0]!, lin[1]!, lin[2]!, 1e-3);
  return [lin[0]! / m, lin[1]! / m, lin[2]! / m];
}
