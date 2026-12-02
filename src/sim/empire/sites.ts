/**
 * Empire mode: buildings on other worlds.
 *
 * Earth is built up through the Upgrades panel (`EmpireState.buildings`). Every other world we hold gets its own
 * buildings here, each with levels that can be upgraded. What can be built depends on the world:
 *  - livable worlds (the Moon, Mars, the big ice moons, …): people can live there in domes, so every building fits;
 *  - resource worlds (most planets): too hostile to live on, only mines, research bases and defences;
 *  - gas and ice giants (and stars): no ground to build on at all.
 * Higher levels need harder-to-get resources: metals first, then Helium-3, rare elements and finally exotic matter.
 *
 * Pure rules (no imports from model.ts), so model.ts can use them for income, XP, resources and raids.
 */
import type { BodyId, IconId } from '../types';
import { RESOURCE_IDS } from './data';
import type { EmpPlanetInfo, EmpResources, EmpireState } from './types';

export type EmpSiteBuildingId = 'habitat' | 'mine' | 'lab' | 'defense';

/** What a world can be used for. */
export type EmpBodyUse = 'home' | 'livable' | 'resources' | 'none';

export interface EmpSiteBuildingDef {
  id: EmpSiteBuildingId;
  name: string;
  icon: IconId;
  /** Plain-language effect of ONE level. */
  effect: string;
  /** Money for level 1 ($ billions); every next level costs `costGrowth` times more. */
  baseCost: number;
  costGrowth: number;
  maxLevel: number;
  /** Only on worlds where people can live. */
  livableOnly: boolean;
}

export const SITE = {
  /** Room for people (millions) per habitat level. */
  habitatRoom: 2,
  /** Income ($ billions per day) per habitat level: the people there work and pay taxes. */
  habitatIncome: 0.4,
  /** Share of the world's own yield added per mine level. */
  mineBonus: 0.5,
  labXp: 1.5,
  defense: 60,
};

export const EMP_SITE_BUILDINGS: readonly EmpSiteBuildingDef[] = [
  { id: 'habitat', name: 'Living domes', icon: 'housing', effect: 'Room for 2 million people under domes. +$0.4B income per day.', baseCost: 40, costGrowth: 1.45, maxLevel: 10, livableOnly: true },
  { id: 'mine', name: 'Mine', icon: 'mining', effect: "+50 % of this world's resources.", baseCost: 60, costGrowth: 1.45, maxLevel: 10, livableOnly: false },
  { id: 'lab', name: 'Research base', icon: 'science', effect: '+1.5 XP per day for research.', baseCost: 50, costGrowth: 1.45, maxLevel: 8, livableOnly: false },
  { id: 'defense', name: 'Base defence', icon: 'shield', effect: '+60 defence for this world against raids.', baseCost: 60, costGrowth: 1.4, maxLevel: 10, livableOnly: false },
];

export const SITE_BUILDING_IDS: readonly EmpSiteBuildingId[] = EMP_SITE_BUILDINGS.map((b) => b.id);

/** Solar-system worlds where people can live (with domes and suits). Everything else is mined only. */
const LIVABLE_SOL = new Set<BodyId>(['sol:earth:moon', 'sol:mars', 'sol:jupiter:ganymede', 'sol:jupiter:callisto', 'sol:saturn:titan']);

export function bodyUse(info: EmpPlanetInfo): EmpBodyUse {
  if (info.id === 'sol:earth') return 'home';
  if (info.giant) return 'none';
  if (LIVABLE_SOL.has(info.id)) return 'livable';
  // Around other stars: a world that is not too hostile can hold people.
  if (info.systemId !== 'sol' && info.env.habitability >= 45) return 'livable';
  return 'resources';
}

/** Why nothing can be built here (null = buildings allowed). */
export function bodyUseNote(use: EmpBodyUse): string | null {
  if (use === 'none') return 'A gas giant has no ground to build on. Only an orbital station can gather its gas.';
  if (use === 'home') return 'Earth is built up in the Upgrades panel.';
  return null;
}

export function siteDef(id: EmpSiteBuildingId): EmpSiteBuildingDef | undefined {
  return EMP_SITE_BUILDINGS.find((b) => b.id === id);
}

export function siteLevel(emp: EmpireState, body: BodyId, id: EmpSiteBuildingId): number {
  return emp.sites?.[body]?.[id] ?? 0;
}

/** Money for the next level (the level after `level`). */
export function siteMoneyCost(def: EmpSiteBuildingDef, level: number): number {
  return Math.round(def.baseCost * Math.pow(def.costGrowth, level));
}

/**
 * Resources for the next level: every level needs metals; from level 4 also Helium-3, from level 7 rare elements and
 * from level 9 exotic matter (only found around other stars). So the best buildings need the hardest resources.
 */
export function siteResourceCost(def: EmpSiteBuildingDef, level: number): Partial<EmpResources> {
  const n = level + 1;
  const out: Partial<EmpResources> = { metals: 10 * n };
  if (def.id === 'habitat') out.water = 4 * n;
  if (n >= 4) out.helium3 = 4 * (n - 3);
  if (n >= 7) out.rare = 3 * (n - 6);
  if (n >= 9) out.exotics = 2 * (n - 8);
  return out;
}

/** Bodies we hold that may carry buildings (not Earth, not giants). */
function builtBodies(emp: EmpireState): BodyId[] {
  if (!emp.sites) return [];
  return Object.keys(emp.sites).filter((id) => emp.planets[id]?.owner === 'player');
}

function sumLevels(emp: EmpireState, id: EmpSiteBuildingId): number {
  return builtBodies(emp).reduce((s, b) => s + siteLevel(emp, b, id), 0);
}

/** Total extra income ($ billions/day) from living domes on worlds we hold. */
export function siteIncome(emp: EmpireState): number {
  return sumLevels(emp, 'habitat') * SITE.habitatIncome;
}

/** Total extra XP per day from research bases on worlds we hold. */
export function siteXp(emp: EmpireState): number {
  return sumLevels(emp, 'lab') * SITE.labXp;
}

/** Room for people (millions) on one world, from its living domes. */
export function siteHousing(emp: EmpireState, body: BodyId): number {
  return siteLevel(emp, body, 'habitat') * SITE.habitatRoom;
}

/** Multiplier on one world's own yield from its mines (1 = no mine). */
export function siteMineMult(emp: EmpireState, body: BodyId): number {
  return 1 + siteLevel(emp, body, 'mine') * SITE.mineBonus;
}

/** Extra defence of one world against raids. */
export function siteDefense(emp: EmpireState, body: BodyId): number {
  return siteLevel(emp, body, 'defense') * SITE.defense;
}

/** Repair the `sites` part of a save (older saves have none). */
export function validateSites(emp: EmpireState): void {
  const raw = (emp as { sites?: unknown }).sites;
  const out: EmpireState['sites'] = {};
  if (raw && typeof raw === 'object') {
    for (const [body, levels] of Object.entries(raw as Record<string, unknown>)) {
      if (!levels || typeof levels !== 'object') continue;
      const clean: Partial<Record<EmpSiteBuildingId, number>> = {};
      for (const id of SITE_BUILDING_IDS) {
        const v = (levels as Record<string, unknown>)[id];
        const def = siteDef(id)!;
        if (typeof v === 'number' && Number.isFinite(v) && v > 0) clean[id] = Math.min(def.maxLevel, Math.floor(v));
      }
      if (Object.keys(clean).length) out[body] = clean;
    }
  }
  emp.sites = out;
}

/** Do we have these resources? */
export function hasResources(emp: EmpireState, need: Partial<EmpResources>): boolean {
  return RESOURCE_IDS.every((r) => emp.resources[r] >= (need[r] ?? 0));
}
