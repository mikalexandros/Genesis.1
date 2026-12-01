/**
 * Phase 8: the player's craft as Blender models in the SYSTEM pass (TrafficView). A craft is a map icon here: drawn
 * at a fixed apparent size (`APPARENT` × camera distance, ≈ 30–45 px) along its direction of travel, lit by the star
 * at the origin with a constant display intensity (an icon must not go black at Neptune), plus a rim term so the
 * silhouette reads against black space. One ModelBatch (one draw) per model kind in use. The caller keeps the old
 * point markers when a model is not available (low quality, still loading, load failure).
 */
import * as THREE from 'three';
import type { CraftVisual, StarDescriptor } from '@/sim/types';
import type { RenderContext } from '../../internal';
import { getModelData } from '../../assets/loader';
import { ModelBatch, createModelLighting } from '../../assets/modelBatch';
import { craftModel, type ModelAssetId } from '../../assets/registry';
import { adaptedLight } from '../../engine/scene';
import { starColor } from '../star/starView';

/** Apparent size (longest side / camera distance) per model. */
const APPARENT: Partial<Record<ModelAssetId, number>> = {
  'colony-ship': 0.062, 'survey-ship': 0.056, 'outpost-ship': 0.056, 'interstellar-probe': 0.054,
  'crewed-capsule': 0.04, 'probe': 0.042, 'rocket': 0.045,
};
const UP = new THREE.Vector3(0, 1, 0);

export class CraftModels {
  readonly object = new THREE.Group();
  private readonly batches = new Map<ModelAssetId, ModelBatch>();
  private readonly counts = new Map<ModelAssetId, number>();
  private readonly light = createModelLighting();
  private readonly m = new THREE.Matrix4();
  private readonly x = new THREE.Vector3();
  private readonly y = new THREE.Vector3();
  private readonly z = new THREE.Vector3();
  private readonly s = new THREE.Vector3();

  constructor(private readonly ctx: RenderContext, star: StarDescriptor, private readonly capacity: number) {
    this.object.name = 'traffic:models';
    const c = adaptedLight(starColor(star));
    this.light.uSunColor.value.set(c[0] * 1.7, c[1] * 1.7, c[2] * 1.7);
    this.light.uSunPos.value.set(0, 0, 0, 1);
    this.light.uFill.value.set(0.05, 0.06, 0.08, 0.012);
    this.light.uEnv.value.set(0, 0, 0.45, 1.0);
  }

  begin(camera: THREE.Vector3, time: number): void {
    this.light.uCamPos.value.copy(camera);
    this.light.uEnv.value.y = time % 100000;
    for (const k of this.counts.keys()) this.counts.set(k, 0);
  }

  /**
   * Places the craft's model at `pos` (object units) heading along `fwd` (unit). Returns the model's scale (its
   * longest side, object units) or 0 when no model is drawn (→ the caller draws the point marker instead).
   */
  add(craft: CraftVisual, pos: readonly number[], fwd: readonly number[], camDist: number, engine: number): number {
    const id = craftModel(craft.kind, craft.type);
    const data = getModelData(this.ctx, id);
    if (!data) return 0;
    let b = this.batches.get(id);
    if (!b) {
      b = new ModelBatch(this.ctx.renderer, data, this.capacity, this.light);
      b.mesh.name = `traffic:model:${id}`;
      b.mesh.renderOrder = 11;
      this.object.add(b.mesh);
      this.batches.set(id, b);
      this.counts.set(id, 0);
    }
    const n = this.counts.get(id) ?? 0;
    if (n >= this.capacity) return 0;
    const scale = (APPARENT[id] ?? 0.05) * camDist;
    this.x.set(fwd[0]!, fwd[1]!, fwd[2]!);
    if (this.x.lengthSq() < 1e-12) this.x.set(1, 0, 0);
    this.x.normalize();
    // Up = ecliptic north, made orthogonal to the heading (falls back to another axis when heading is vertical).
    this.y.copy(UP).addScaledVector(this.x, -this.x.dot(UP));
    if (this.y.lengthSq() < 1e-6) this.y.set(1, 0, 0).addScaledVector(this.x, -this.x.x);
    this.y.normalize();
    this.z.crossVectors(this.x, this.y);
    this.m.makeBasis(this.x, this.y, this.z).scale(this.s.set(scale, scale, scale));
    this.m.setPosition(pos[0]!, pos[1]!, pos[2]!);
    b.set(n, this.m, engine, (craft.missionId * 0.618) % 1);
    this.counts.set(id, n + 1);
    return scale;
  }

  end(time: number): void {
    let total = 0;
    for (const [id, b] of this.batches) {
      const n = this.counts.get(id) ?? 0;
      b.setSpin(time * 0.3);
      b.commit(n);
      total += n;
    }
    this.object.visible = total > 0;
  }

  dispose(): void {
    for (const b of this.batches.values()) b.dispose();
    this.batches.clear();
    this.object.removeFromParent();
  }
}
