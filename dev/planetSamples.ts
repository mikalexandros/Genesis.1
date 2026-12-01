/**
 * Hand-made procedural test worlds for the render harnesses (dev/planet.ts sheet mode, dev/space.ts).
 * They exercise every PlanetClass and recipe branch with physically plausible inputs; the real
 * worlds come from the sim's seeded generator. Not game data.
 */
import type {
  AtmosphereDescriptor, BandStyle, BodyDescriptor, CloudMaterial, CloudRegime, Mineral, PlanetClass, StarDescriptor,
  SurfaceRecipe, SystemDescriptor, TectonicRegime,
} from '@/sim/types';
import { SOL_SYSTEM } from '@/sim/universe/sol';

const AU = 149_597_870.7;

interface Spec {
  key: string;
  name: string;
  cls: PlanetClass;
  radiusKm: number;
  seed: number;
  tempC: number;
  atm?: AtmosphereDescriptor | null;
  tect?: TectonicRegime;
  volcanism?: number;
  seismicity?: number;
  form?: 'solid' | 'deck';
  terrain?: Partial<SurfaceRecipe['terrain']>;
  cover?: Partial<SurfaceRecipe['cover']>;
  liquid?: SurfaceRecipe['oceanLiquid'];
  minerals: Partial<Record<Mineral, number>>;
  pigment?: number;
  clouds?: [CloudRegime, CloudMaterial, number];
  haze?: number;
  bands?: [BandStyle, number, number, number, number, boolean];
  glow?: number;
  rings?: [number, number, number];
  life?: BodyDescriptor['life'];
  tilt?: number;
}

const atm = (pressureBar: number, composition: AtmosphereDescriptor['composition'], scaleHeightKm: number): AtmosphereDescriptor => ({ pressureBar, composition, scaleHeightKm });

const SPECS: Spec[] = [
  { key: 'terra', name: 'Terra Nova (terran)', cls: 'terran', radiusKm: 6900, seed: 9101, tempC: 17, atm: atm(1.1, { N2: 0.76, O2: 0.22, Ar: 0.01, CO2: 0.001 }, 8.6), tect: 'plate',
    terrain: { continentFrequency: 2.4, continentReliefKm: 4, mountainReliefKm: 6, roughness: 0.65 }, cover: { ocean: 0.58, ice: 0.05, vegetation: 0.27, desert: 0.08 },
    liquid: 'water', minerals: { silicate: 0.6, basalt: 0.3, ironOxide: 0.1 }, pigment: 0, clouds: ['cells', 'water', 0.55], life: 'vegetation' },
  { key: 'pelagia', name: 'Pelagia (ocean)', cls: 'ocean', radiusKm: 8200, seed: 9102, tempC: 24, atm: atm(1.8, { N2: 0.8, O2: 0.12, CO2: 0.03, H2O: 0.05 }, 9.5), tect: 'plate',
    terrain: { continentFrequency: 6, continentReliefKm: 3, mountainReliefKm: 3, roughness: 0.7 }, cover: { ocean: 0.93, ice: 0.0, vegetation: 0.04, desert: 0 },
    liquid: 'water', minerals: { basalt: 0.7, silicate: 0.3 }, pigment: 0.15, clouds: ['cells', 'water', 0.8], life: 'vegetation' },
  { key: 'sylva', name: 'Sylva (forest, K star)', cls: 'forest', radiusKm: 5800, seed: 9103, tempC: 21, atm: atm(1.3, { N2: 0.7, O2: 0.27, Ar: 0.02 }, 9), tect: 'plate',
    terrain: { continentFrequency: 1.4, continentReliefKm: 3.5, mountainReliefKm: 4, roughness: 0.5 }, cover: { ocean: 0.35, ice: 0.03, vegetation: 0.55, desert: 0.02 },
    liquid: 'water', minerals: { silicate: 0.5, ironOxide: 0.3, basalt: 0.2 }, pigment: 0.55, clouds: ['cells', 'water', 0.45], life: 'vegetation' },
  { key: 'umbra', name: 'Umbra (forest, red dwarf)', cls: 'forest', radiusKm: 6300, seed: 9104, tempC: 12, atm: atm(2.2, { N2: 0.74, O2: 0.18, CO2: 0.06 }, 8), tect: 'plate',
    terrain: { continentFrequency: 3.2, continentReliefKm: 3, mountainReliefKm: 4, roughness: 0.8 }, cover: { ocean: 0.45, ice: 0.12, vegetation: 0.38, desert: 0.02 },
    liquid: 'water', minerals: { basalt: 0.6, silicate: 0.4 }, pigment: 0.95, clouds: ['cells', 'water', 0.6], life: 'vegetation' },
  { key: 'boreas', name: 'Boreas (tundra)', cls: 'tundra', radiusKm: 5400, seed: 9105, tempC: -14, atm: atm(0.7, { N2: 0.9, CO2: 0.08, Ar: 0.02 }, 7), tect: 'stagnantLid',
    terrain: { continentFrequency: 2.2, continentReliefKm: 3, mountainReliefKm: 4, roughness: 0.55, craterDensity: 0.05, erosion: 0.7 }, cover: { ocean: 0.22, ice: 0.32, vegetation: 0.08, desert: 0.1 },
    liquid: 'water', minerals: { silicate: 0.5, basalt: 0.3, ironOxide: 0.2 }, pigment: 0.3, clouds: ['cells', 'water', 0.45], life: 'vegetation' },
  { key: 'ochre', name: 'Ochre (desert)', cls: 'desert', radiusKm: 4100, seed: 9106, tempC: -35, atm: atm(0.02, { CO2: 0.94, N2: 0.04, Ar: 0.02 }, 11), tect: 'stagnantLid', volcanism: 0.3, seismicity: 0.3,
    terrain: { continentFrequency: 1.6, continentReliefKm: 3, mountainReliefKm: 10, roughness: 0.6, craterDensity: 0.45, erosion: 0.4, maria: 0.25 }, cover: { ocean: 0, ice: 0.05, desert: 0.7 },
    minerals: { ironOxide: 0.6, basalt: 0.3, silicate: 0.1 }, clouds: ['sparse', 'dust', 0.15], haze: 0.25 },
  { key: 'saltpan', name: 'Halite (hot desert)', cls: 'desert', radiusKm: 6600, seed: 9107, tempC: 58, atm: atm(0.9, { N2: 0.8, CO2: 0.18, Ar: 0.02 }, 10), tect: 'episodic', seismicity: 0.25,
    terrain: { continentFrequency: 2, continentReliefKm: 2.5, mountainReliefKm: 4, roughness: 0.5, craterDensity: 0.02, erosion: 0.8 }, cover: { ocean: 0.03, ice: 0, desert: 0.9 },
    liquid: 'water', minerals: { silicate: 0.6, salt: 0.3, ironOxide: 0.1 }, clouds: ['sparse', 'water', 0.1], haze: 0.15 },
  { key: 'glacies', name: 'Glacies (ice, Europa-like)', cls: 'ice', radiusKm: 1700, seed: 9108, tempC: -170, atm: null, tect: 'tidal',
    terrain: { continentFrequency: 2, continentReliefKm: 0.6, mountainReliefKm: 0.5, roughness: 0.6, craterDensity: 0.15 }, cover: { ice: 1 },
    minerals: { waterIce: 0.75, salt: 0.1, tholin: 0.15 } },
  { key: 'tholos', name: 'Tholos (ice, tholin)', cls: 'ice', radiusKm: 1300, seed: 9109, tempC: -228, atm: atm(1e-3, { N2: 0.99, CH4: 0.005 }, 25), tect: 'none',
    terrain: { continentFrequency: 1.5, continentReliefKm: 1.5, mountainReliefKm: 2, roughness: 0.5, craterDensity: 0.4, maria: 0.4 }, cover: { ice: 0.9 },
    minerals: { waterIce: 0.45, tholin: 0.45, carbon: 0.1 }, haze: 0.3 },
  { key: 'ignis', name: 'Ignis (volcanic, Io-like)', cls: 'volcanic', radiusKm: 1850, seed: 9110, tempC: -140, atm: atm(1e-6, { SO2: 1 }, 10), tect: 'tidal', volcanism: 1, seismicity: 0.8,
    terrain: { continentFrequency: 1.8, continentReliefKm: 1.5, mountainReliefKm: 6, roughness: 0.5 }, cover: { lava: 0.05 },
    minerals: { sulfur: 0.65, salt: 0.15, ironOxide: 0.2 }, glow: 0.7 },
  { key: 'magma', name: 'Magma (lava world)', cls: 'lava', radiusKm: 6100, seed: 9111, tempC: 1350, atm: atm(0.05, { SO2: 0.6, CO2: 0.3, Ne: 0.1 }, 20), tect: 'episodic', volcanism: 1,
    terrain: { continentFrequency: 2.5, continentReliefKm: 2.5, mountainReliefKm: 3, roughness: 0.7 }, cover: { lava: 0.45 },
    minerals: { basalt: 0.8, ironOxide: 0.2 }, clouds: ['sparse', 'silicate', 0.3], glow: 1 },
  { key: 'acid', name: 'Acheron (toxic deck)', cls: 'toxic', form: 'deck', radiusKm: 6400, seed: 9112, tempC: 420, atm: atm(70, { CO2: 0.95, N2: 0.04, SO2: 0.001, H2S: 0.002 }, 15),
    tect: 'episodic', minerals: { basalt: 1 }, clouds: ['overcast', 'sulfuricAcid', 1], haze: 0.8, bands: ['muted', 3, 0.5, 0.9, 0, false] },
  { key: 'smog', name: 'Miasma (toxic, hazy)', cls: 'toxic', radiusKm: 5200, seed: 9113, tempC: 140, atm: atm(6, { CO2: 0.7, N2: 0.25, H2S: 0.02, SO2: 0.01 }, 12), tect: 'stagnantLid', volcanism: 0.6,
    terrain: { continentFrequency: 2, continentReliefKm: 2, mountainReliefKm: 5, roughness: 0.5, craterDensity: 0.02 }, cover: { desert: 0.4, lava: 0.01 },
    minerals: { basalt: 0.5, sulfur: 0.3, carbon: 0.2 }, clouds: ['cells', 'sulfuricAcid', 0.4], haze: 0.75, glow: 0.3 },
  { key: 'cinder', name: 'Cinder (barren, carbon)', cls: 'barren', radiusKm: 900, seed: 9114, tempC: -60, atm: null, tect: 'none',
    terrain: { continentFrequency: 1.3, continentReliefKm: 3, mountainReliefKm: 1, roughness: 0.6, craterDensity: 1 }, minerals: { carbon: 0.7, basalt: 0.2, silicate: 0.1 } },
  { key: 'selene', name: 'Pallas (barren, maria)', cls: 'barren', radiusKm: 2200, seed: 9115, tempC: 90, atm: null, tect: 'stagnantLid', volcanism: 0.1, seismicity: 0.2,
    terrain: { continentFrequency: 1.4, continentReliefKm: 2.5, mountainReliefKm: 4, roughness: 0.4, craterDensity: 0.8, maria: 0.35 }, minerals: { anorthosite: 0.5, basalt: 0.3, ironOxide: 0.2 } },
  { key: 'zeus', name: 'Zeus (gas giant, jovian)', cls: 'gasGiant', form: 'deck', radiusKm: 64000, seed: 9116, tempC: -120, atm: atm(1000, { H2: 0.88, He: 0.11, CH4: 0.003, NH3: 0.0003, H2S: 0.004 }, 27),
    minerals: {}, clouds: ['banded', 'ammonia', 1], bands: ['jovian', 6, 0.9, 0.9, 0.7, true] },
  { key: 'aurum', name: 'Aurum (ringed, saturnine)', cls: 'gasGiant', form: 'deck', radiusKm: 52000, seed: 9117, tempC: -170, atm: atm(1000, { H2: 0.9, He: 0.09, CH4: 0.005 }, 50),
    minerals: {}, clouds: ['banded', 'ammonia', 1], bands: ['saturnine', 8, 0.4, 0.35, 0.2, false], rings: [1.3, 2.3, 0.8], tilt: 24 },
  { key: 'hot', name: 'Pyre (hot giant)', cls: 'gasGiant', form: 'deck', radiusKm: 85000, seed: 9118, tempC: 1100, atm: atm(1000, { H2: 0.85, He: 0.14, CO: 0.005, H2O: 0.005 }, 400),
    minerals: {}, clouds: ['banded', 'silicate', 1], bands: ['hot', 4, 0.6, 0.6, 0.3, false], glow: 0.8 },
  { key: 'thalassa', name: 'Thalassa (ice giant, neptunian)', cls: 'iceGiant', form: 'deck', radiusKm: 26000, seed: 9119, tempC: -205, atm: atm(1000, { H2: 0.8, He: 0.18, CH4: 0.02 }, 20),
    minerals: {}, clouds: ['banded', 'methane', 1], bands: ['neptunian', 4, 0.35, 0.4, 0.5, true] },
  { key: 'caelus', name: 'Caelus (ringed ice giant)', cls: 'iceGiant', form: 'deck', radiusKm: 24000, seed: 9120, tempC: -215, atm: atm(1000, { H2: 0.82, He: 0.15, CH4: 0.023 }, 28),
    minerals: {}, clouds: ['banded', 'methane', 1], bands: ['uranian', 3, 0.15, 0.2, 0.05, false], rings: [1.6, 2.1, 0.15], tilt: 70 },
  { key: 'nimbus', name: 'Nimbus (water-cloud giant)', cls: 'gasGiant', form: 'deck', radiusKm: 70000, seed: 9121, tempC: -10, atm: atm(1000, { H2: 0.88, He: 0.11, H2O: 0.01 }, 40),
    minerals: {}, clouds: ['banded', 'water', 1], bands: ['muted', 6, 0.3, 0.5, 0.3, false] },
];

function makeBody(s: Spec, systemId: string, parentId: string, aAU: number): BodyDescriptor {
  const base = SOL_SYSTEM.bodies[0]!;
  const giant = s.cls === 'gasGiant' || s.cls === 'iceGiant';
  const cover = { ocean: 0, ice: 0, vegetation: 0, desert: 0, lava: 0, ...s.cover };
  const atmosphere = s.atm ?? null;
  return {
    ...base,
    id: `${systemId}:${s.key}`,
    name: s.name,
    kind: 'planet',
    parentId,
    class: s.cls,
    radiusKm: s.radiusKm,
    massEarth: giant ? 100 : (s.radiusKm / 6371) ** 3.7,
    gravityG: giant ? 2 : (s.radiusKm / 6371) ** 1.7,
    orbit: { semiMajorAxisKm: aAU * AU, eccentricity: 0.03, inclinationDeg: 1.5, ascendingNodeDeg: s.seed % 360, argPeriapsisDeg: 20, meanAnomalyDeg: (s.seed * 37) % 360, periodYears: aAU ** 1.5 },
    rotation: { periodHours: giant ? 11 : 20 + (s.seed % 17), axialTiltDeg: s.tilt ?? (s.seed % 29), axisAzimuthDeg: s.seed % 360 },
    atmosphere,
    surface: {
      meanTempC: s.tempC, waterCoverage: s.liquid === 'water' ? cover.ocean : 0, iceCoverage: cover.ice,
      volcanism: s.volcanism ?? 0, magneticField: 0.3, radiationMSvYr: 10,
    },
    resources: {},
    geophysics: {
      bondAlbedo: 0.3, greenhouseK: 20, heatTransport: atmosphere ? Math.min(1, 0.2 + 0.5 * Math.sqrt(atmosphere.pressureBar) + cover.ocean * 0.3) : 0,
      tidallyLocked: false, tectonics: s.tect ?? 'none', waterInventoryKm: cover.ocean * 3, seismicity: s.seismicity ?? 0.1,
    },
    life: s.life ?? 'none',
    recipe: {
      seed: s.seed,
      form: s.form ?? 'solid',
      terrain: { continentFrequency: 2, continentReliefKm: 2, mountainReliefKm: 3, roughness: 0.5, craterDensity: 0, erosion: 0.5, maria: 0, ...s.terrain },
      cover,
      oceanLiquid: s.liquid ?? 'none',
      mineralogy: s.minerals,
      vegetationPigment: s.pigment ?? 0,
      clouds: s.clouds ? { regime: s.clouds[0], material: s.clouds[1], cover: s.clouds[2] } : { regime: 'none', material: 'water', cover: 0 },
      haze: s.haze ?? 0,
      bands: s.bands ? { style: s.bands[0], count: s.bands[1], contrast: s.bands[2], turbulence: s.bands[3], storms: s.bands[4], greatSpot: s.bands[5] } : null,
      glow: s.glow ?? 0,
    },
    rings: s.rings ? { innerRadiusKm: s.rings[0] * s.radiusKm, outerRadiusKm: s.rings[1] * s.radiusKm, opacity: s.rings[2] } : null,
    surfaceSource: 'procedural',
    seed: s.seed,
  };
}

/** Every sample world, each in its own nominal orbit (for single-planet harness views). */
export const SAMPLE_BODIES: BodyDescriptor[] = SPECS.map((s, i) => makeBody(s, 'sample', 'sample:star', 0.3 + i * 0.4));

/** A nearby-star system built from a few samples (system-switch tests). */
export function makeSampleSystem(): SystemDescriptor {
  const star: StarDescriptor = {
    id: 'epseri:star', name: 'Epsilon Eridani', spectralClass: 'K2V', temperatureK: 5084, radiusKm: 0.735 * 695_700, massSolar: 0.82,
    luminositySolar: 0.34, color: [1.0, 0.78, 0.58], formedAt: 13.3e9, lifetime: 2e10, distanceLy: 10.5,
  };
  const pick = ['magma', 'saltpan', 'terra', 'ochre', 'zeus', 'caelus'];
  const aus = [0.12, 0.42, 0.6, 1.0, 3.4, 9];
  const bodies = pick.map((k, i) => makeBody(SPECS.find((s) => s.key === k)!, 'epseri', star.id, aus[i]!));
  const moonSpec = SPECS.find((s) => s.key === 'ignis')!;
  const moon = makeBody(moonSpec, 'epseri', 'epseri:zeus', 0);
  moon.id = 'epseri:zeus:ignis';
  moon.kind = 'moon';
  moon.orbit = { ...moon.orbit, semiMajorAxisKm: 420_000, periodYears: 0.0048, eccentricity: 0.004 };
  moon.rotation = { periodHours: 0.0048 * 8765.8128, axialTiltDeg: 0, axisAzimuthDeg: 0 };
  bodies.splice(5, 0, moon);
  return {
    id: 'epseri', name: 'Epsilon Eridani', galaxyId: SOL_SYSTEM.galaxyId,
    positionLy: [SOL_SYSTEM.positionLy[0] + 3.2, SOL_SYSTEM.positionLy[1] - 1.0, SOL_SYSTEM.positionLy[2] + 9.9],
    star, bodies, origin: { star: 'catalog', bodies: 'procedural' },
  };
}
