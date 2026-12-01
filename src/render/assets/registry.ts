/**
 * Phase 8: 3D model assets authored in Blender (tools/blender/*.py → public/models/*.glb, see ARCHITECTURE.md).
 *
 * Contract:
 *  - Files live in `public/models/` and are fetched from `${ctx.assetBase}models/<file>` (works in dev and the build).
 *  - Each asset is authored at real-world-ish proportions with +X forward (direction of travel), +Y up, origin at the
 *    centre of mass, longest dimension = 1 unit (the renderer scales it); PBR metallic-roughness materials; optional baked
 *    AO / normal maps embedded in the .glb. Budget: `budgetKb` (< 300 KB each).
 *  - Loading is asynchronous and optional: until a model has loaded, if loading fails, or when `ctx.quality` is below
 *    `minQuality`, the renderer uses the procedural fallback named by `fallback` (today's meshes / markers), so nothing
 *    ever waits for or depends on a file. Low quality never loads models.
 */
import type { QualityLevel } from '../api';
import type { CraftVisual } from '../../sim/types';

export type ModelAssetId =
  | 'space-station' | 'satellite' | 'probe' | 'crewed-capsule' | 'rocket'
  | 'survey-ship' | 'colony-ship' | 'outpost-ship' | 'interstellar-probe'
  | 'habitat-dome' | 'landing-pad' | 'derelict-probe';

/** Procedural builders the render builder keeps as fallbacks (existing code or simple new ones). */
export type ProceduralFallbackId = 'station-geometry' | 'satellite-geometry' | 'craft-marker' | 'dome-geometry' | 'pad-geometry';

export interface ModelAssetDef {
  id: ModelAssetId;
  /** File name in public/models/. */
  file: string;
  /** Blender script that produces it (tools/blender/). */
  source: string;
  fallback: ProceduralFallbackId;
  /** Lowest quality level that loads the model. */
  minQuality: QualityLevel;
  budgetKb: number;
}

const def = (id: ModelAssetId, fallback: ProceduralFallbackId, minQuality: QualityLevel = 'medium', budgetKb = 300): ModelAssetDef =>
  ({ id, file: `${id}.glb`, source: `tools/blender/${id.replace(/-/g, '_')}.py`, fallback, minQuality, budgetKb });

export const MODEL_ASSETS: Readonly<Record<ModelAssetId, ModelAssetDef>> = {
  'space-station': def('space-station', 'station-geometry'),
  'satellite': def('satellite', 'satellite-geometry', 'medium', 150),
  'probe': def('probe', 'craft-marker', 'medium', 150),
  'crewed-capsule': def('crewed-capsule', 'craft-marker', 'medium', 150),
  'rocket': def('rocket', 'craft-marker', 'medium', 150),
  'survey-ship': def('survey-ship', 'craft-marker'),
  'colony-ship': def('colony-ship', 'craft-marker'),
  'outpost-ship': def('outpost-ship', 'craft-marker'),
  'interstellar-probe': def('interstellar-probe', 'craft-marker', 'medium', 150),
  'habitat-dome': def('habitat-dome', 'dome-geometry'),
  'landing-pad': def('landing-pad', 'pad-geometry', 'medium', 150),
  'derelict-probe': def('derelict-probe', 'craft-marker', 'medium', 150),
};

/** Model for a craft (CraftVisual.kind; mission type refines crewed ships). */
export function craftModel(kind: CraftVisual['kind'], missionType?: string): ModelAssetId {
  switch (kind) {
    case 'rocket': return 'rocket';
    case 'probe': return 'probe';
    case 'crewed': return 'crewed-capsule';
    case 'interstellar': return missionType?.includes('colony') ? 'colony-ship' : missionType?.includes('survey') ? 'survey-ship' : 'interstellar-probe';
    case 'ship': return missionType?.includes('colony') ? 'colony-ship' : missionType?.includes('survey') ? 'survey-ship' : 'outpost-ship';
  }
}

const RANK: Record<QualityLevel, number> = { low: 0, medium: 1, high: 2, ultra: 3 };
export const modelAllowed = (id: ModelAssetId, quality: QualityLevel): boolean => RANK[quality] >= RANK[MODEL_ASSETS[id].minQuality];
