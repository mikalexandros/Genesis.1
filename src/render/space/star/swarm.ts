/**
 * Phase 5: a stellar megastructure seen in the SYSTEM pass (BodyVisualState.megastructure of any body):
 *
 *   'statite-swarm'  a few sparse belts of light-sail statites hovering inside the home world's orbit
 *   'dyson-swarm'    many inclined belts of collector panels forming a sparse shell around the star
 *
 * One Points draw (draw range = the kind's count), animated in the vertex shader. Each panel faces the
 * star: seen from behind (the near side of the shell) it is a dark silhouette against the star's glare
 * with a dull infrared glow, seen on its lit face (the far side) it glints in starlight. The star itself
 * is dimmed by the engine through StarView.update({ dimming }) (see STAR_DIMMING).
 */
import * as THREE from 'three';

export type StellarMegastructure = 'statite-swarm' | 'dyson-swarm';

/** Share of the star's visible light the swarm intercepts (what StarView.update dims by). */
export const STAR_DIMMING: Record<StellarMegastructure, number> = { 'statite-swarm': 0.12, 'dyson-swarm': 0.5 };

const COUNTS: Record<StellarMegastructure, { belts: number; perBelt: number }> = {
  'statite-swarm': { belts: 4, perBelt: 420 },
  'dyson-swarm': { belts: 16, perBelt: 640 },
};

const VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec4 aPanel;     // x belt radius (units), y inclination, z node, w phase
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 uCam;          // camera relative to the star, same units
uniform vec3 uStarColor;
uniform vec4 uSwarm;        // x time (s), y pixel ratio, z opacity
out vec4 vColor;
void main() {
  float r = aPanel.x;
  float a = aPanel.w + uSwarm.x * 0.004;
  vec3 p = vec3(cos(a), 0.0, sin(a)) * r;
  float ci = cos(aPanel.y), si = sin(aPanel.y);
  p = vec3(p.x, p.z * si, p.z * ci);
  float cn = cos(aPanel.z), sn = sin(aPanel.z);
  p = vec3(cn * p.x + sn * p.z, p.y, -sn * p.x + cn * p.z);
  vec3 toCam = normalize(uCam - p);
  float face = dot(-normalize(p), toCam);   // > 0: we look at the lit face (panel beyond the star)
  float h = fract(sin(aPanel.w * 51.3 + aPanel.z * 7.7) * 43758.5);
  float camR = length(uCam);
  // Seen from far outside (the whole system in view) the shell is small on screen: bigger, brighter
  // points and a dull infrared glow on the dark faces, so it reads as a hazy ring around the star.
  float far = smoothstep(3.0 * r, 16.0 * r, camR);
  vec3 lit = uStarColor * (mix(0.16, 0.5, far) + 0.7 * pow(max(face, 0.0), 3.0)) * (0.5 + 0.8 * h);
  vec3 back = uStarColor * vec3(0.05, 0.012, 0.004) + vec3(0.32, 0.11, 0.045) * far;  // waste heat
  vColor = face > 0.0 ? vec4(lit, 0.0) : vec4(back, 0.85 * (1.0 - 0.7 * far));
  // From inside the shell its belts are great circles sweeping across the whole sky: there, only the far
  // side of the shell seen around the star is drawn (a crown of silhouettes and glints in its glare);
  // outside it, panels close to the camera fade.
  float inside = 1.0 - smoothstep(0.75 * r, 1.05 * r, camR);
  float dc = length(uCam - p);
  // Seen within ~20 degrees of the star's direction.
  float aroundStar = smoothstep(0.92, 0.975, dot(-toCam, normalize(-uCam)));
  float near = mix(smoothstep(0.12 * r, 0.45 * r, dc), smoothstep(0.7 * r, 1.5 * r, dc) * aroundStar, inside);
  vColor *= uSwarm.z * near;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = (face > 0.0 ? 1.6 : 2.2) * (1.0 + 0.9 * far) * uSwarm.y;
}
`;

const FRAG = /* glsl */ `
precision highp float;
in vec4 vColor;
layout(location = 0) out highp vec4 outColor;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = dot(c, c);
  if (d > 1.0) discard;
  float k = 1.0 - smoothstep(0.4, 1.0, d);
  // Premultiplied: lit panels add light (alpha 0), dark panels occlude.
  outColor = vec4(vColor.rgb * k, vColor.a * k);
}
`;

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Panel orbits (x radius, y inclination, z node, w phase), belt by belt. */
export function swarmPanels(kind: StellarMegastructure, radius: number, seed: number): Float32Array {
  const { belts, perBelt } = COUNTS[kind];
  const rnd = mulberry(seed ^ 0x51ed27);
  const out = new Float32Array(belts * perBelt * 4);
  let k = 0;
  for (let b = 0; b < belts; b++) {
    const inc = kind === 'statite-swarm' ? (rnd() - 0.5) * 0.9 : Math.acos(1 - 2 * rnd());
    const node = rnd() * Math.PI * 2;
    const br = radius * (0.92 + 0.16 * rnd());
    // Statite belts are arcs (hovering over part of the orbit); Dyson belts are full rings.
    const span = kind === 'statite-swarm' ? Math.PI * (0.6 + 0.8 * rnd()) : Math.PI * 2;
    const start = rnd() * Math.PI * 2;
    for (let i = 0; i < perBelt; i++) {
      out[k++] = br * (1 + (rnd() - 0.5) * 0.02);
      out[k++] = inc + (rnd() - 0.5) * 0.012;
      out[k++] = node;
      out[k++] = start + span * (i + rnd() * 0.6) / perBelt;
    }
  }
  return out;
}

export class StarSwarm {
  readonly object: THREE.Points;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly material: THREE.RawShaderMaterial;
  private readonly uniforms = {
    uCam: { value: new THREE.Vector3() },
    uStarColor: { value: new THREE.Vector3(1, 1, 1) },
    uSwarm: { value: new THREE.Vector4(0, 1, 0, 0) },
  };
  private opacity = 0;

  constructor(readonly kind: StellarMegastructure, radius: number, starColor: readonly [number, number, number], seed: number) {
    const panels = swarmPanels(kind, radius, seed);
    const n = panels.length / 4;
    this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    this.geometry.setAttribute('aPanel', new THREE.BufferAttribute(panels, 4));
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius * 1.2);
    this.uniforms.uStarColor.value.set(starColor[0], starColor[1], starColor[2]);
    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: this.uniforms,
      transparent: true,
      premultipliedAlpha: true,
      blending: THREE.NormalBlending,
      depthTest: true,
      depthWrite: false,
      toneMapped: false,
    });
    this.object = new THREE.Points(this.geometry, this.material);
    this.object.name = `megastructure:${kind}`;
    this.object.frustumCulled = false;
    this.object.renderOrder = 11; // after the star's additive glare, so silhouettes darken it
  }

  /** `cameraPos` relative to the star in the object's units. Fades in over ~1 s after creation. */
  update(p: { dtReal: number; time: number; cameraPos: THREE.Vector3; pixelRatio: number }): void {
    this.opacity = Math.min(1, this.opacity + p.dtReal);
    this.uniforms.uCam.value.copy(p.cameraPos);
    this.uniforms.uSwarm.value.set(p.time % 100000, p.pixelRatio, this.opacity, 0);
  }

  dispose(): void {
    this.object.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
