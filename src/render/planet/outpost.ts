/**
 * Phase 8: a settlement's buildings at its main site (colonies.ts colonySite) as Blender models — habitat domes
 * ('habitat-dome', tools/blender/habitat_dome.py) for sealed colonies and landing pads ('landing-pad'). Drawn in the
 * body-fixed frame (planet radius 1) of the hero view, standing on the surface (model +Y = local vertical), lit by the
 * model shader in planet mode (night side: lit dome interiors, blinking pad lights).
 *
 * Like the stations, the cluster is drawn larger than life so it reads from orbit: its span follows the camera's
 * distance to the site (APPARENT), clamped to [MIN_SPAN km, MAX_SPAN radii]; close up it is a few kilometres across.
 * The layout is seeded per body; how much of it shows follows the visual state: domes ∝ colonyDomes (none for
 * open-air colonies), a second pad once the colony is large (colonyLights ≥ 0.5). No model (low quality / loading /
 * failure) → nothing extra: the point layer (lights, domes, beacons) remains the fallback.
 */
import * as THREE from 'three';
import type { BodyDescriptor, BodyVisualState } from '@/sim/types';
import type { RenderContext } from '../internal';
import { getModelData } from '../assets/loader';
import { ModelBatch, createModelLighting, type ModelLighting } from '../assets/modelBatch';
import type { ModelData } from '../assets/modelData';
import type { SharedUniforms } from './layers';

const MAX_DOMES = 5;
const MAX_PADS = 2;
/** Cluster span / distance from the camera to the site. */
const APPARENT = 0.2;
const MIN_SPAN_KM = 3;
/** Phase 8 review: the cluster must read at the default planet zoom, day side included (domes ≈ 20 px). */
const MAX_SPAN = 0.25;

/** Layout in cluster units (dome diameter = 1): dome centres and pad centres on the tangent plane, plus sizes. */
interface Slot { u: number; v: number; size: number; yaw: number }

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

export function outpostLayout(seed: number): { domes: Slot[]; pads: Slot[] } {
  const rnd = mulberry(seed ^ 0x0d07e5);
  const domes: Slot[] = [{ u: 0, v: 0, size: 1.15, yaw: rnd() * 6.283 }];
  const a0 = rnd() * 6.283;
  for (let i = 1; i < MAX_DOMES; i++) {
    const a = a0 + (i - 1) * (6.283 / (MAX_DOMES - 1)) + (rnd() - 0.5) * 0.4;
    const r = 1.25 + 0.2 * rnd();
    domes.push({ u: Math.cos(a) * r, v: Math.sin(a) * r, size: 0.75 + 0.2 * rnd(), yaw: rnd() * 6.283 });
  }
  const pa = a0 + 3.1416 / (MAX_DOMES - 1);
  const pads: Slot[] = [
    { u: Math.cos(pa) * 3.1, v: Math.sin(pa) * 3.1, size: 1.25, yaw: rnd() * 6.283 },
    { u: Math.cos(pa + 0.9) * 3.4, v: Math.sin(pa + 0.9) * 3.4, size: 1.1, yaw: rnd() * 6.283 },
  ];
  return { domes, pads };
}

export class OutpostModels {
  readonly object = new THREE.Group();
  private domes: ModelBatch | null = null;
  private pads: ModelBatch | null = null;
  private readonly light: ModelLighting;
  private readonly layout: { domes: Slot[]; pads: Slot[] };
  private readonly site: THREE.Vector3;
  private readonly e1 = new THREE.Vector3();
  private readonly e2 = new THREE.Vector3();
  private readonly radiusKm: number;
  private readonly m = new THREE.Matrix4();
  private readonly basis = new THREE.Matrix4();
  private readonly rot = new THREE.Matrix4();
  private readonly p = new THREE.Vector3();
  private readonly sc = new THREE.Vector3();

  constructor(private readonly ctx: RenderContext, private readonly shared: SharedUniforms, body: BodyDescriptor, site: readonly [number, number, number], tint: { value: THREE.Vector3 }) {
    this.object.name = 'outpost';
    this.light = createModelLighting({ uSunDir: shared.uSunDir, uSunColor: shared.uSunColor, uCamPos: shared.uCamPos, uTint: tint });
    this.light.uEnv.value.set(1, 0, 0.6, 0.1);
    this.layout = outpostLayout(body.seed >>> 0);
    this.site = new THREE.Vector3(site[0], site[1], site[2]).normalize();
    this.e1.set(0, 1, 0).cross(this.site);
    if (this.e1.lengthSq() < 1e-6) this.e1.set(1, 0, 0);
    this.e1.normalize();
    this.e2.crossVectors(this.site, this.e1).normalize();
    // Model axes: X = e1, Y = up (site normal), Z = X × Y.
    this.basis.makeBasis(this.e1, this.site, new THREE.Vector3().crossVectors(this.e1, this.site));
    this.radiusKm = Math.max(body.radiusKm, 100);
  }

  private batch(id: 'habitat-dome' | 'landing-pad', cap: number): ModelBatch | null {
    const data = getModelData(this.ctx, id);
    if (!data) return null;
    const b = new ModelBatch(this.ctx.renderer, data, cap, this.light);
    b.mesh.name = `outpost:${id}`;
    this.object.add(b.mesh);
    return b;
  }

  update(v: BodyVisualState, time: number): void {
    this.domes ??= this.batch('habitat-dome', MAX_DOMES);
    this.pads ??= this.batch('landing-pad', MAX_PADS);
    const domeAmount = Math.min(1, Math.max(0, v.colonyDomes ?? 0));
    const lights = Math.min(1, Math.max(0, v.colonyLights ?? 0));
    const nDomes = domeAmount > 0.0005 ? Math.min(MAX_DOMES, 1 + Math.floor(domeAmount * MAX_DOMES * 0.999)) : 0;
    const nPads = lights > 0.0005 || domeAmount > 0.0005 ? (lights >= 0.5 ? 2 : 1) : 0;
    // Span (cluster units → planet radii) from the camera's distance to the site.
    const camDist = this.p.copy(this.site).distanceTo(this.shared.uCamPos.value);
    const span = Math.min(MAX_SPAN, Math.max(MIN_SPAN_KM / this.radiusKm, APPARENT * camDist));
    const unit = span / 6;
    this.light.uEnv.value.y = time % 100000;
    const sc = this.shared.uSunColor.value;
    this.light.uFill.value.set(sc.x * 0.06, sc.y * 0.05, sc.z * 0.045, 0.002);
    const place = (b: ModelBatch | null, slots: Slot[], n: number): void => {
      if (!b) return;
      for (let i = 0; i < n; i++) this.placeOne(b, i, slots[i]!, unit, b.data);
      b.commit(n);
    };
    place(this.domes, this.layout.domes, nDomes);
    place(this.pads, this.layout.pads, nPads);
  }

  private placeOne(b: ModelBatch, i: number, s: Slot, unit: number, data: ModelData): void {
    const size = s.size * unit;
    // Base of the model on the surface (bounds are in model units, longest side 1).
    const lift = -data.bounds.min.y * size + unit * 0.02;
    this.p.copy(this.site).addScaledVector(this.e1, s.u * unit).addScaledVector(this.e2, s.v * unit).normalize();
    this.p.multiplyScalar(1 + lift);
    this.rot.makeRotationY(s.yaw);
    this.m.copy(this.basis).multiply(this.rot).scale(this.sc.set(size, size, size));
    this.m.setPosition(this.p);
    b.set(i, this.m, 0, i * 0.29 + 0.1);
  }

  dispose(): void {
    this.domes?.dispose();
    this.pads?.dispose();
    this.object.removeFromParent();
  }
}
