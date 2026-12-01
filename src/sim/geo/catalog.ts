/** The territory catalog as objects, with lookups. Pure data: built once at module load. */
import type { GovernmentType, TerritoryId } from '../types';
import { governmentByCode } from '../data/geo';
import { TERRITORY_ROWS } from '../data/nations';

export interface Territory {
  id: TerritoryId;
  index: number;
  /** Natural Earth numeric id as it appears in the TopoJSON ("840"), or null. */
  featureId: string | null;
  featureName: string;
  name: string;
  /** Owning sovereign in the present-day world; null = sovereign itself; '-' rows are unclaimed. */
  owner: TerritoryId | null;
  unclaimed: boolean;
  capital: string;
  lat: number;
  lon: number;
  region: string;
  areaKm2: number;
  /** Present-day approximations (see data/nations.ts). */
  population: number;
  gdp: number;
  /** Military spending as a fraction of GDP. */
  milShare: number;
  government: GovernmentType;
  /** Endowments 0..1. */
  energy: number;
  minerals: number;
  arable: number;
  water: number;
  terrain: number;
  landlocked: boolean;
  nuclear: boolean;
  smallOnly: boolean;
  neighbours: TerritoryId[];
}

export const TERRITORIES: readonly Territory[] = TERRITORY_ROWS.map((r, index) => {
  const d = r[14];
  return {
    id: r[0], index, featureId: r[1] || null, name: r[2], featureName: r[3],
    owner: r[4] && r[4] !== '-' ? r[4] : null, unclaimed: r[4] === '-',
    capital: r[5], lat: r[6], lon: r[7], region: r[8], areaKm2: r[9],
    population: r[10] * 1e6, gdp: r[11] * 1e9, milShare: Math.min(0.35, r[12] / 100),
    government: governmentByCode(r[13]).id,
    energy: +d[0] / 9, minerals: +d[1] / 9, arable: +d[2] / 9, water: +d[3] / 9, terrain: +d[4] / 9,
    landlocked: r[15].includes('L'), nuclear: r[15].includes('N'), smallOnly: r[15].includes('S'),
    neighbours: r[16] ? r[16].split(' ') : [],
  };
});

const BY_ID = new Map<string, Territory>(TERRITORIES.map((t) => [t.id, t]));

export function findTerritory(id: TerritoryId): Territory | undefined {
  return BY_ID.get(id);
}

export function territory(id: TerritoryId): Territory {
  const t = BY_ID.get(id);
  if (!t) throw new Error(`Unknown territory "${id}".`);
  return t;
}

const RAD = Math.PI / 180;
/** Great-circle distance in km. */
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const s1 = Math.sin((lat2 - lat1) * RAD / 2);
  const s2 = Math.sin((lon2 - lon1) * RAD / 2);
  const h = s1 * s1 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * s2 * s2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
