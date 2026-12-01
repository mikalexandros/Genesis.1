/**
 * Phase 8: the player's satellites as Blender models ('satellite', tools/blender/satellite.py) in the hero view.
 *
 * The Phase 5/6 traffic swarm (orbitals.ts) stays the population (hundreds of glints, animated on the GPU); this layer
 * puts real satellites on the first SAT_MODELS swarm orbits — the same orbits, evaluated on the CPU with the traffic
 * shader's formula, so each model rides on its glint. Like the stations they are drawn larger than life (apparent size
 * × camera distance, clamped), dish toward the planet (model +Y = radial out), along-track = model +X.
 */
import * as THREE from 'three';
import type { RenderContext } from '../internal';
import { getModelData } from '../assets/loader';
import { ModelBatch, createModelLighting, type ModelLighting } from '../assets/modelBatch';
import type { SharedUniforms } from './layers';

export const SAT_MODELS = 8;
/** Visual orbital rate factor of the traffic shader (orbitals.ts TRAFFIC_VERTEX). */
const ORBIT_RATE = 0.05;
const APPARENT = 0.03;
const MIN_SPAN = 0.00008;
const MAX_SPAN = 0.012;

/** Position (planet radii, body frame) and along-track direction of traffic orbit `o` (x r, y inc, z node, w phase). */
export function trafficPose(orbit: Float32Array, i: number, time: number, pos: THREE.Vector3, along: THREE.Vector3): void {
  const r = orbit[i * 4]!, inc = orbit[i * 4 + 1]!, node = orbit[i * 4 + 2]!, phase = orbit[i * 4 + 3]!;
  const a = phase + (time % 100000) * ORBIT_RATE * Math.pow(r, -1.5);
  const ci = Math.cos(inc), si = Math.sin(inc), cn = Math.cos(node), sn = Math.sin(node);
  const map = (x: number, z: number, out: THREE.Vector3): void => {
    const py = z * si, pz = z * ci;
    out.set(cn * x + sn * pz, py, -sn * x + cn * pz);
  };
  map(Math.cos(a) * r, Math.sin(a) * r, pos);
  map(-Math.sin(a), Math.cos(a), along);
}

export class SatelliteModels {
  readonly object = new THREE.Group();
  private batch: ModelBatch | null = null;
  private readonly light: ModelLighting;
  private readonly pos = new THREE.Vector3();
  private readonly along = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();

  constructor(private readonly ctx: RenderContext, private readonly shared: SharedUniforms, private readonly orbit: Float32Array, tint: { value: THREE.Vector3 }) {
    this.object.name = 'satellite-models';
    this.light = createModelLighting({ uSunDir: shared.uSunDir, uSunColor: shared.uSunColor, uCamPos: shared.uCamPos, uTint: tint });
    this.light.uEnv.value.set(1, 0, 0.5, 0.2);
  }

  /** `count` satellites (≤ SAT_MODELS) at visual `time`. */
  update(count: number, time: number): void {
    const n = Math.min(SAT_MODELS, Math.max(0, Math.floor(count)), this.orbit.length / 4);
    if (!this.batch && n > 0) {
      const data = getModelData(this.ctx, 'satellite');
      if (!data) return;
      this.batch = new ModelBatch(this.ctx.renderer, data, SAT_MODELS, this.light);
      this.batch.mesh.name = 'satellite-mesh';
      this.object.add(this.batch.mesh);
    }
    const b = this.batch;
    if (!b) return;
    const cam = this.shared.uCamPos.value;
    const sc = this.shared.uSunColor.value;
    this.light.uFill.value.set(sc.x * 0.05, sc.y * 0.065, sc.z * 0.09, 0.002);
    this.light.uEnv.value.y = time % 100000;
    for (let i = 0; i < n; i++) {
      trafficPose(this.orbit, i, time, this.pos, this.along);
      const span = Math.min(MAX_SPAN, Math.max(MIN_SPAN, APPARENT * this.pos.distanceTo(cam)));
      this.up.copy(this.pos).normalize();
      this.side.crossVectors(this.along, this.up);
      this.m.makeBasis(this.along, this.up, this.side).scale(this.s.set(span, span, span));
      this.m.setPosition(this.pos);
      b.set(i, this.m, 0, i * 0.41);
    }
    b.commit(n);
  }

  dispose(): void {
    this.batch?.dispose();
    this.batch = null;
    this.object.removeFromParent();
  }
}
