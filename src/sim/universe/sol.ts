/**
 * The Solar System — hand-authored descriptor used by every Earth-based scenario.
 * Physical values are real-world figures (rounded); orbital angles are J2000-epoch approximations.
 */
import type { BodyDescriptor, BodyGeophysics, OrbitElements, StarDescriptor, SurfaceRecipe, SystemDescriptor } from '../types';
import { finishRecipe, greenhouseFor } from '../planetary/derive';
import { KM_PER_AU as AU_KM, type BodyContext } from '../planetary/model';

/** The Phase 1-3 fields of a body; the Phase 4 parts come from PHASE4 below. */
type LegacyBodyDescriptor = Omit<BodyDescriptor, 'geophysics' | 'life' | 'recipe'>;

const KM_PER_AU = 149_597_870.7;
/** Universe age "today" (2026 CE). */
const NOW = 13_787_000_000;
const SOL_FORMED = NOW - 4_600_000_000;
const PLANETS_FORMED = NOW - 4_540_000_000;

function orbit(aAU: number, e: number, incl: number, node: number, argPeri: number, m0: number, periodYears: number): OrbitElements {
  return {
    semiMajorAxisKm: aAU * KM_PER_AU,
    eccentricity: e,
    inclinationDeg: incl,
    ascendingNodeDeg: node,
    argPeriapsisDeg: argPeri,
    meanAnomalyDeg: m0,
    periodYears,
  };
}

const SUN = 'sol:sun';

const legacyBodies: LegacyBodyDescriptor[] = [
  {
    id: 'sol:mercury', name: 'Mercury', kind: 'planet', parentId: SUN, class: 'barren',
    radiusKm: 2439.7, massEarth: 0.0553, gravityG: 0.378,
    orbit: orbit(0.3871, 0.2056, 7.0, 48.33, 29.12, 174.79, 0.2408),
    rotation: { periodHours: 1407.6, axialTiltDeg: 0.03, axisAzimuthDeg: 0 },
    atmosphere: null,
    surface: { meanTempC: 167, waterCoverage: 0, iceCoverage: 0.001, volcanism: 0, magneticField: 0.01, radiationMSvYr: 1_500 },
    resources: { metals: 0.9, rareElements: 0.5, silicates: 0.8, helium3: 0.3, fissiles: 0.3 },
    rings: null, surfaceSource: 'procedural', seed: 1001, formedAt: PLANETS_FORMED,
  },
  {
    id: 'sol:venus', name: 'Venus', kind: 'planet', parentId: SUN, class: 'toxic',
    radiusKm: 6051.8, massEarth: 0.815, gravityG: 0.905,
    orbit: orbit(0.7233, 0.0068, 3.39, 76.68, 54.88, 50.42, 0.6152),
    rotation: { periodHours: -5832.5, axialTiltDeg: 2.64, axisAzimuthDeg: 0 },
    atmosphere: { pressureBar: 92, composition: { CO2: 0.965, N2: 0.035, SO2: 0.00015 }, scaleHeightKm: 15.9 },
    surface: { meanTempC: 464, waterCoverage: 0, iceCoverage: 0, volcanism: 0.6, magneticField: 0, radiationMSvYr: 20 },
    resources: { metals: 0.6, silicates: 0.8, volatiles: 0.7, fissiles: 0.3, rareElements: 0.3 },
    rings: null, surfaceSource: 'procedural', seed: 1002, formedAt: PLANETS_FORMED,
  },
  {
    id: 'sol:earth', name: 'Earth', kind: 'planet', parentId: SUN, class: 'terran',
    radiusKm: 6371.0, massEarth: 1, gravityG: 1,
    orbit: orbit(1.0, 0.0167, 0.0, 0.0, 102.94, 357.52, 1.0),
    rotation: { periodHours: 23.934, axialTiltDeg: 23.44, axisAzimuthDeg: 90 },
    atmosphere: { pressureBar: 1.013, composition: { N2: 0.7808, O2: 0.2095, Ar: 0.0093, CO2: 0.00042 }, scaleHeightKm: 8.5 },
    surface: { meanTempC: 14.9, waterCoverage: 0.67, iceCoverage: 0.06, volcanism: 0.25, magneticField: 0.65, radiationMSvYr: 2.4 },
    resources: { metals: 0.6, rareElements: 0.4, hydrocarbons: 0.7, fissiles: 0.4, water: 1, volatiles: 0.6, organics: 1, silicates: 0.8 },
    rings: null, surfaceSource: 'earth', seed: 1003, formedAt: PLANETS_FORMED,
  },
  {
    id: 'sol:earth:moon', name: 'Moon', kind: 'moon', parentId: 'sol:earth', class: 'barren',
    radiusKm: 1737.4, massEarth: 0.0123, gravityG: 0.1654,
    orbit: { semiMajorAxisKm: 384_400, eccentricity: 0.0549, inclinationDeg: 5.145, ascendingNodeDeg: 125.08, argPeriapsisDeg: 318.15, meanAnomalyDeg: 135.27, periodYears: 0.0748 },
    rotation: { periodHours: 655.72, axialTiltDeg: 1.54, axisAzimuthDeg: 0 },
    atmosphere: null,
    surface: { meanTempC: -23, waterCoverage: 0, iceCoverage: 0.002, volcanism: 0, magneticField: 0, radiationMSvYr: 380 },
    resources: { metals: 0.5, silicates: 0.9, helium3: 0.6, rareElements: 0.3, water: 0.05 },
    rings: null, surfaceSource: 'procedural', seed: 1004, formedAt: PLANETS_FORMED + 60_000_000,
  },
  {
    id: 'sol:mars', name: 'Mars', kind: 'planet', parentId: SUN, class: 'desert',
    radiusKm: 3389.5, massEarth: 0.1074, gravityG: 0.379,
    orbit: orbit(1.5237, 0.0934, 1.85, 49.56, 286.5, 19.39, 1.8809),
    rotation: { periodHours: 24.623, axialTiltDeg: 25.19, axisAzimuthDeg: 250 },
    atmosphere: { pressureBar: 0.006, composition: { CO2: 0.95, N2: 0.028, Ar: 0.02 }, scaleHeightKm: 11.1 },
    surface: { meanTempC: -63, waterCoverage: 0, iceCoverage: 0.03, volcanism: 0.02, magneticField: 0.01, radiationMSvYr: 240 },
    resources: { metals: 0.7, silicates: 0.8, water: 0.2, volatiles: 0.3, rareElements: 0.3, fissiles: 0.2 },
    rings: null, surfaceSource: 'procedural', seed: 1005, formedAt: PLANETS_FORMED,
  },
  {
    id: 'sol:jupiter', name: 'Jupiter', kind: 'planet', parentId: SUN, class: 'gasGiant',
    radiusKm: 69_911, massEarth: 317.8, gravityG: 2.528,
    orbit: orbit(5.2028, 0.0484, 1.3, 100.46, 273.87, 20.02, 11.862),
    rotation: { periodHours: 9.925, axialTiltDeg: 3.13, axisAzimuthDeg: 0 },
    atmosphere: { pressureBar: 1000, composition: { H2: 0.898, He: 0.102, CH4: 0.003, NH3: 0.00026 }, scaleHeightKm: 27 },
    surface: { meanTempC: -108, waterCoverage: 0, iceCoverage: 0, volcanism: 0, magneticField: 1, radiationMSvYr: 3_600_000 },
    resources: { volatiles: 1, helium3: 0.9 },
    rings: null, surfaceSource: 'procedural', seed: 1006, formedAt: PLANETS_FORMED,
  },
  {
    id: 'sol:jupiter:io', name: 'Io', kind: 'moon', parentId: 'sol:jupiter', class: 'volcanic',
    radiusKm: 1821.6, massEarth: 0.015, gravityG: 0.183,
    orbit: { semiMajorAxisKm: 421_700, eccentricity: 0.0041, inclinationDeg: 3.1, ascendingNodeDeg: 90, argPeriapsisDeg: 0, meanAnomalyDeg: 12, periodYears: 0.004843 },
    rotation: { periodHours: 42.46, axialTiltDeg: 0, axisAzimuthDeg: 0 },
    atmosphere: null,
    surface: { meanTempC: -163, waterCoverage: 0, iceCoverage: 0, volcanism: 1, magneticField: 0, radiationMSvYr: 13_000_000 },
    resources: { metals: 0.5, silicates: 0.6, volatiles: 0.45, rareElements: 0.25 },
    rings: null, surfaceSource: 'procedural', seed: 1010, formedAt: PLANETS_FORMED,
  },
  {
    id: 'sol:jupiter:europa', name: 'Europa', kind: 'moon', parentId: 'sol:jupiter', class: 'ice',
    radiusKm: 1560.8, massEarth: 0.008, gravityG: 0.134,
    orbit: { semiMajorAxisKm: 671_034, eccentricity: 0.009, inclinationDeg: 3.6, ascendingNodeDeg: 90, argPeriapsisDeg: 0, meanAnomalyDeg: 141, periodYears: 0.009722 },
    rotation: { periodHours: 85.23, axialTiltDeg: 0.1, axisAzimuthDeg: 0 },
    atmosphere: null,
    surface: { meanTempC: -171, waterCoverage: 0, iceCoverage: 1, volcanism: 0.05, magneticField: 0, radiationMSvYr: 1_970_000 },
    resources: { water: 1, volatiles: 0.4, silicates: 0.25, metals: 0.2 },
    rings: null, surfaceSource: 'procedural', seed: 1011, formedAt: PLANETS_FORMED,
  },
  {
    id: 'sol:jupiter:ganymede', name: 'Ganymede', kind: 'moon', parentId: 'sol:jupiter', class: 'ice',
    radiusKm: 2634.1, massEarth: 0.0248, gravityG: 0.146,
    orbit: { semiMajorAxisKm: 1_070_412, eccentricity: 0.0013, inclinationDeg: 3.3, ascendingNodeDeg: 90, argPeriapsisDeg: 0, meanAnomalyDeg: 260, periodYears: 0.01959 },
    rotation: { periodHours: 171.7, axialTiltDeg: 0.3, axisAzimuthDeg: 0 },
    atmosphere: null,
    surface: { meanTempC: -163, waterCoverage: 0, iceCoverage: 0.9, volcanism: 0, magneticField: 0.1, radiationMSvYr: 29_000 },
    resources: { water: 1, volatiles: 0.5, silicates: 0.45, metals: 0.3 },
    rings: null, surfaceSource: 'procedural', seed: 1012, formedAt: PLANETS_FORMED,
  },
  {
    id: 'sol:jupiter:callisto', name: 'Callisto', kind: 'moon', parentId: 'sol:jupiter', class: 'ice',
    radiusKm: 2410.3, massEarth: 0.018, gravityG: 0.126,
    orbit: { semiMajorAxisKm: 1_882_709, eccentricity: 0.0074, inclinationDeg: 2.0, ascendingNodeDeg: 90, argPeriapsisDeg: 0, meanAnomalyDeg: 33, periodYears: 0.04569 },
    rotation: { periodHours: 400.5, axialTiltDeg: 0, axisAzimuthDeg: 0 },
    atmosphere: null,
    surface: { meanTempC: -139, waterCoverage: 0, iceCoverage: 0.6, volcanism: 0, magneticField: 0, radiationMSvYr: 36 },
    resources: { water: 0.9, volatiles: 0.4, silicates: 0.5, metals: 0.3, rareElements: 0.15 },
    rings: null, surfaceSource: 'procedural', seed: 1013, formedAt: PLANETS_FORMED,
  },
  {
    id: 'sol:saturn', name: 'Saturn', kind: 'planet', parentId: SUN, class: 'gasGiant',
    radiusKm: 58_232, massEarth: 95.16, gravityG: 1.065,
    orbit: orbit(9.5388, 0.0541, 2.49, 113.67, 339.39, 317.02, 29.457),
    rotation: { periodHours: 10.656, axialTiltDeg: 26.73, axisAzimuthDeg: 80 },
    atmosphere: { pressureBar: 1000, composition: { H2: 0.963, He: 0.0325, CH4: 0.0045 }, scaleHeightKm: 59.5 },
    surface: { meanTempC: -139, waterCoverage: 0, iceCoverage: 0, volcanism: 0, magneticField: 0.8, radiationMSvYr: 100_000 },
    resources: { volatiles: 1, helium3: 0.8, water: 0.4 },
    rings: { innerRadiusKm: 74_500, outerRadiusKm: 140_220, opacity: 0.85 },
    surfaceSource: 'procedural', seed: 1007, formedAt: PLANETS_FORMED,
  },
  {
    id: 'sol:saturn:titan', name: 'Titan', kind: 'moon', parentId: 'sol:saturn', class: 'ice',
    radiusKm: 2574.7, massEarth: 0.0225, gravityG: 0.138,
    orbit: { semiMajorAxisKm: 1_221_870, eccentricity: 0.0288, inclinationDeg: 27.0, ascendingNodeDeg: 170, argPeriapsisDeg: 0, meanAnomalyDeg: 200, periodYears: 0.04366 },
    rotation: { periodHours: 382.7, axialTiltDeg: 0.3, axisAzimuthDeg: 80 },
    atmosphere: { pressureBar: 1.467, composition: { N2: 0.984, CH4: 0.014, H2: 0.001, Ar: 0.001 }, scaleHeightKm: 21 },
    surface: { meanTempC: -179.5, waterCoverage: 0.015, iceCoverage: 0, volcanism: 0.03, magneticField: 0, radiationMSvYr: 1 },
    resources: { hydrocarbons: 1, organics: 0.35, water: 0.9, volatiles: 0.9, silicates: 0.15 },
    rings: null, surfaceSource: 'procedural', seed: 1014, formedAt: PLANETS_FORMED,
  },
  {
    id: 'sol:uranus', name: 'Uranus', kind: 'planet', parentId: SUN, class: 'iceGiant',
    radiusKm: 25_362, massEarth: 14.54, gravityG: 0.886,
    orbit: orbit(19.191, 0.0472, 0.77, 74.0, 96.99, 142.24, 84.01),
    rotation: { periodHours: -17.24, axialTiltDeg: 97.77, axisAzimuthDeg: 30 },
    atmosphere: { pressureBar: 1000, composition: { H2: 0.825, He: 0.152, CH4: 0.023 }, scaleHeightKm: 27.7 },
    surface: { meanTempC: -197, waterCoverage: 0, iceCoverage: 0, volcanism: 0, magneticField: 0.5, radiationMSvYr: 5_000 },
    resources: { volatiles: 1, helium3: 0.7, water: 0.8 },
    rings: { innerRadiusKm: 38_000, outerRadiusKm: 51_150, opacity: 0.12 },
    surfaceSource: 'procedural', seed: 1008, formedAt: PLANETS_FORMED,
  },
  {
    id: 'sol:neptune', name: 'Neptune', kind: 'planet', parentId: SUN, class: 'iceGiant',
    radiusKm: 24_622, massEarth: 17.15, gravityG: 1.14,
    orbit: orbit(30.07, 0.0086, 1.77, 131.78, 276.34, 256.23, 164.8),
    rotation: { periodHours: 16.11, axialTiltDeg: 28.32, axisAzimuthDeg: 140 },
    atmosphere: { pressureBar: 1000, composition: { H2: 0.8, He: 0.19, CH4: 0.015 }, scaleHeightKm: 19.7 },
    surface: { meanTempC: -201, waterCoverage: 0, iceCoverage: 0, volcanism: 0, magneticField: 0.5, radiationMSvYr: 5_000 },
    resources: { volatiles: 1, helium3: 0.7, water: 0.8 },
    rings: null, surfaceSource: 'procedural', seed: 1009, formedAt: PLANETS_FORMED,
  },
];

const SUN_STAR: StarDescriptor = {
  id: SUN,
  name: 'Sun',
  spectralClass: 'G2V',
  temperatureK: 5772,
  radiusKm: 695_700,
  massSolar: 1,
  luminositySolar: 1,
  color: [1.0, 0.957, 0.898],
  formedAt: SOL_FORMED,
  lifetime: 10_000_000_000,
  distanceLy: 0,
};

/* ---- Phase 4 inputs (real-world values, rounded; greenhouse offsets follow from the measured means) ---- */

type Terrain = SurfaceRecipe['terrain'];
interface Phase4 {
  geo: Omit<BodyGeophysics, 'greenhouseK'>;
  life?: BodyDescriptor['life'];
  terrain: Terrain;
  form?: SurfaceRecipe['form'];
  oceanLiquid?: SurfaceRecipe['oceanLiquid'];
  mineralogy: SurfaceRecipe['mineralogy'];
  clouds: Omit<SurfaceRecipe['clouds'], 'cover'>;
  haze?: number;
  bands?: SurfaceRecipe['bands'];
  glow?: number;
}

const terrain = (continentFrequency: number, continentReliefKm: number, mountainReliefKm: number, roughness: number, craterDensity: number, erosion: number, maria = 0): Terrain =>
  ({ continentFrequency, continentReliefKm, mountainReliefKm, roughness, craterDensity, erosion, maria });
const geo = (bondAlbedo: number, heatTransport: number, tectonics: BodyGeophysics['tectonics'], waterInventoryKm: number, seismicity: number, tidallyLocked = false): Phase4['geo'] =>
  ({ bondAlbedo, heatTransport, tectonics, waterInventoryKm, seismicity, tidallyLocked });
const flat = terrain(1, 0, 0, 0, 0, 0);
const giant = (bondAlbedo: number, material: SurfaceRecipe['clouds']['material'], haze: number, bands: NonNullable<SurfaceRecipe['bands']>): Phase4 =>
  ({ geo: geo(bondAlbedo, 1, 'none', 0, 0), terrain: flat, form: 'deck', mineralogy: {}, clouds: { regime: 'banded', material }, haze, bands });

const PHASE4: Record<string, Phase4> = {
  'sol:mercury': { geo: geo(0.088, 0, 'none', 1e-5, 0.05), terrain: terrain(1.5, 2, 3, 0.5, 1, 0.02, 0.15), mineralogy: { basalt: 0.4, anorthosite: 0.2, carbon: 0.25, silicate: 0.15 }, clouds: { regime: 'none', material: 'dust' } },
  'sol:venus': { geo: geo(0.76, 1, 'episodic', 2e-5, 0.15), terrain: terrain(2, 1.5, 6, 0.5, 0.05, 0.3), form: 'deck', mineralogy: { basalt: 0.8, silicate: 0.2 }, clouds: { regime: 'overcast', material: 'sulfuricAcid' }, haze: 0.6 },
  'sol:earth': { geo: geo(0.306, 0.45, 'plate', 2.7, 0.4), life: 'vegetation', terrain: terrain(3, 4, 5, 0.7, 0.02, 0.8), oceanLiquid: 'water', mineralogy: { silicate: 0.5, basalt: 0.3, ironOxide: 0.1, salt: 0.03 }, clouds: { regime: 'cells', material: 'water' }, haze: 0.05 },
  'sol:earth:moon': { geo: geo(0.11, 0, 'none', 1e-5, 0.03, true), terrain: terrain(1.2, 3, 4, 0.4, 1, 0, 0.17), mineralogy: { anorthosite: 0.6, basalt: 0.4 }, clouds: { regime: 'none', material: 'dust' } },
  'sol:mars': { geo: geo(0.25, 0.1, 'stagnantLid', 0.03, 0.05), terrain: terrain(1.5, 3, 12, 0.6, 0.4, 0.3, 0.05), mineralogy: { ironOxide: 0.6, basalt: 0.3, silicate: 0.1 }, clouds: { regime: 'sparse', material: 'dust' }, haze: 0.25 },
  'sol:jupiter': giant(0.343, 'ammonia', 0.1, { style: 'jovian', count: 7, contrast: 0.7, turbulence: 0.7, storms: 0.6, greatSpot: true }),
  'sol:jupiter:io': { geo: geo(0.63, 0, 'tidal', 0, 0.9, true), terrain: terrain(2, 1, 10, 0.5, 0, 0.05), mineralogy: { sulfur: 0.6, basalt: 0.25, silicate: 0.15 }, clouds: { regime: 'none', material: 'dust' }, glow: 0.1 },
  'sol:jupiter:europa': { geo: geo(0.68, 0, 'tidal', 100, 0.3, true), terrain: terrain(4, 0.2, 0.5, 0.8, 0.05, 0.1), mineralogy: { waterIce: 0.8, salt: 0.1, sulfur: 0.05, tholin: 0.05 }, clouds: { regime: 'none', material: 'dust' } },
  'sol:jupiter:ganymede': { geo: geo(0.43, 0, 'none', 800, 0.05, true), terrain: terrain(2, 0.8, 1, 0.5, 0.5, 0.05), mineralogy: { waterIce: 0.6, carbon: 0.3, silicate: 0.1 }, clouds: { regime: 'none', material: 'dust' } },
  'sol:jupiter:callisto': { geo: geo(0.22, 0, 'none', 600, 0.01, true), terrain: terrain(1.5, 0.5, 1, 0.4, 1, 0.02), mineralogy: { waterIce: 0.45, carbon: 0.45, silicate: 0.1 }, clouds: { regime: 'none', material: 'dust' } },
  'sol:saturn': giant(0.342, 'ammonia', 0.4, { style: 'saturnine', count: 6, contrast: 0.3, turbulence: 0.3, storms: 0.3, greatSpot: false }),
  'sol:saturn:titan': { geo: geo(0.265, 0.9, 'stagnantLid', 300, 0.05, true), terrain: terrain(2, 0.5, 1, 0.5, 0.05, 0.7), form: 'deck', oceanLiquid: 'hydrocarbon', mineralogy: { tholin: 0.6, waterIce: 0.3, carbon: 0.1 }, clouds: { regime: 'sparse', material: 'methane' }, haze: 1 },
  'sol:uranus': giant(0.3, 'methane', 0.5, { style: 'uranian', count: 3, contrast: 0.1, turbulence: 0.1, storms: 0.1, greatSpot: false }),
  'sol:neptune': giant(0.29, 'methane', 0.2, { style: 'neptunian', count: 4, contrast: 0.35, turbulence: 0.5, storms: 0.5, greatSpot: true }),
};

function contextOf(b: LegacyBodyDescriptor, all: LegacyBodyDescriptor[]): { ctx: BodyContext; parent: LegacyBodyDescriptor | null } {
  const parent = b.parentId === SUN ? null : all.find((x) => x.id === b.parentId) ?? null;
  const orbitAu = (parent ?? b).orbit.semiMajorAxisKm / AU_KM;
  return { ctx: { star: SUN_STAR, orbitAu, parent: parent as BodyDescriptor | null }, parent };
}

function withPhase4(b: LegacyBodyDescriptor, all: LegacyBodyDescriptor[]): BodyDescriptor {
  const p = PHASE4[b.id];
  if (!p) throw new Error(`Sol: no Phase 4 data for ${b.id}`);
  const { ctx } = contextOf(b, all);
  const recipe: SurfaceRecipe = {
    seed: b.seed,
    form: p.form ?? 'solid',
    terrain: p.terrain,
    cover: { ocean: 0, ice: 0, vegetation: 0, desert: 0, lava: 0 },
    oceanLiquid: p.oceanLiquid ?? (b.surface.waterCoverage > 0 ? 'water' : 'none'),
    mineralogy: p.mineralogy,
    vegetationPigment: 0,
    clouds: { ...p.clouds, cover: 0 },
    haze: p.haze ?? 0,
    bands: p.bands ?? null,
    glow: p.glow ?? 0,
  };
  const body: BodyDescriptor = {
    ...b,
    geophysics: { ...p.geo, greenhouseK: greenhouseFor(b.surface.meanTempC, ctx, p.geo.bondAlbedo) },
    life: p.life ?? 'none',
    recipe,
  };
  return finishRecipe(body, ctx);
}

const bodies: BodyDescriptor[] = [];
for (const b of legacyBodies) {
  const done = withPhase4(b, legacyBodies);
  bodies.push(done);
}

export const SOL_SYSTEM: SystemDescriptor = {
  id: 'sol',
  name: 'Sol',
  galaxyId: 'milkyway',
  // ~26,000 light-years from the galactic centre, slightly above the disc plane.
  positionLy: [26_000, 55, 0],
  star: SUN_STAR,
  bodies,
  origin: { star: 'catalog', bodies: 'authored' },
};

export const EARTH_ID = 'sol:earth';
export const MOON_ID = 'sol:earth:moon';
