/**
 * Screen-space label anchors and picking. Both read the per-frame projection kept by the scene
 * manager, so labels, clicks and pixels always agree.
 */
import type { BodyId } from '@/sim/types';
import type { LabelAnchor } from '../api';
import type { CameraRig } from './camera';
import type { BodyRecord, Projected, SceneManager } from './scene';
import { PLANET_LEVEL_LIMIT_RADII } from './system-model';
import { smoothstep } from './vec';

/** Labels this far outside the canvas are reported invisible. */
const EDGE_MARGIN_PX = 48;
/** A label closer than this to the label it competes with fades out (start, end of the fade in CSS px). */
const CROWD_NEAR_PX = 22;
const CROWD_FAR_PX = 36;
/** Minimum radius (CSS px) of the clickable area around a body. */
export const PICK_RADIUS_PX = 10;

/** Rebuild the anchor list for a (new) system, keeping the array object itself stable. */
export function resetLabels(anchors: LabelAnchor[], scene: SceneManager | null): void {
  anchors.length = 0;
  if (!scene) return;
  const star = scene.model.star;
  anchors.push({ id: star.id, name: star.name, kind: 'star', x: 0, y: 0, visible: false, emphasis: 0, screenRadius: 0 });
  for (const rec of scene.bodies) {
    const d = rec.node.desc;
    anchors.push({ id: d.id, name: d.name, kind: d.kind === 'moon' ? 'moon' : 'planet', x: 0, y: 0, visible: false, emphasis: 0, screenRadius: 0 });
  }
}

function place(a: LabelAnchor, t: Projected, emphasis: number, rig: CameraRig): void {
  a.screenRadius = Math.min(t.pxRadius, 1e6);
  const inFront = t.vz > 0;
  if (inFront) {
    a.x = t.sx;
    a.y = t.sy;
  }
  const onScreen =
    inFront && a.x >= -EDGE_MARGIN_PX && a.x <= rig.width + EDGE_MARGIN_PX && a.y >= -EDGE_MARGIN_PX && a.y <= rig.height + EDGE_MARGIN_PX;
  a.emphasis = emphasis;
  a.visible = onScreen && !t.occluded && emphasis > 0.02;
}

/** Update every anchor in place. `anchors` must come from `resetLabels` for the same scene. */
export function updateLabels(anchors: LabelAnchor[], scene: SceneManager, rig: CameraRig): void {
  const star = scene.star;
  const focusId = rig.focusId;
  const focus = scene.record(focusId);
  // In a close-up, everything that is not part of the focused body's own family is background.
  const closeUp = focus ? 1 - smoothstep(PLANET_LEVEL_LIMIT_RADII * 0.6, PLANET_LEVEL_LIMIT_RADII * 1.5, focus.dist / focus.radiusKm) : 0;

  // A parent's label yields to its focused child when the two would overlap.
  let starYield = 1;
  let yieldingParent: BodyRecord | null = null;
  let parentYield = 1;

  for (let i = 0; i < scene.bodies.length; i++) {
    const rec = scene.bodies[i];
    const focused = rec.id === focusId;
    const crowd = smoothstep(CROWD_NEAR_PX, CROWD_FAR_PX, rec.parentSeparationPx);
    const isMoon = rec.node.parent !== null;
    let emphasis: number;
    if (focused) {
      emphasis = 1;
      const parentRec = rec.node.parent ? scene.record(rec.node.parent.desc.id) : null;
      if (parentRec) {
        yieldingParent = parentRec;
        parentYield = crowd;
      } else {
        starYield = crowd;
      }
    } else {
      const family = focus !== null && (rec.node.parent === focus.node || focus.node.parent === rec.node);
      emphasis = (isMoon ? 0.72 : 0.84) * crowd;
      if (!family) emphasis *= 1 - 0.4 * closeUp;
      // A dot that was removed for clutter takes its label with it.
      if (rec.pxRadius < 2 && rec.markerAlpha < 0.05) emphasis = 0;
    }
    place(anchors[i + 1], rec, emphasis, rig);
  }
  if (yieldingParent) {
    const a = anchors[scene.bodies.indexOf(yieldingParent) + 1];
    a.emphasis *= parentYield;
    if (a.emphasis <= 0.02) a.visible = false;
  }

  const starFocused = focusId === star.id;
  place(anchors[0], star, (starFocused ? 1 : 0.9 * (1 - 0.4 * closeUp)) * (starFocused ? 1 : starYield), rig);
}

/**
 * Body under a canvas position (CSS px): ray against every body's sphere, each inflated to at least
 * `PICK_RADIUS_PX` on screen so marker dots are easy to hit; the nearest hit wins.
 */
export function pickBody(scene: SceneManager, rig: CameraRig, x: number, y: number): BodyId | null {
  // Ray direction in view space (x right, y up, z forward).
  const dx = (x - rig.width / 2) / rig.focalPx;
  const dy = -(y - rig.height / 2) / rig.focalPx;
  const dl = Math.hypot(dx, dy, 1);
  const rx = dx / dl, ry = dy / dl, rz = 1 / dl;

  let best: BodyId | null = null;
  let bestT = Infinity;
  const test = (t: Projected, pickable: boolean): void => {
    if (!pickable || t.vz <= 0) return;
    // Something that is hidden behind another body cannot be clicked through it.
    if (t.occluded && t.pxRadius < PICK_RADIUS_PX) return;
    const radius = Math.max(t.radiusKm, (PICK_RADIUS_PX * t.vz) / rig.focalPx);
    const along = t.vx * rx + t.vy * ry + t.vz * rz;
    if (along <= 0) return;
    const miss2 = t.dist * t.dist - along * along;
    if (miss2 > radius * radius) return;
    const hit = along - Math.sqrt(radius * radius - miss2);
    if (hit < bestT) {
      bestT = hit;
      best = t.id;
    }
  };
  test(scene.star, true);
  for (const rec of scene.bodies) {
    // Pickable when the player can see it: as a disc, or as a marker dot.
    test(rec, (rec.sphereVisible && rec.pxRadius >= 1.5) || rec.markerAlpha > 0.25);
  }
  return best;
}
