/**
 * Physical models of Phase 4: climate (latitude / stellar-angle bands), biomes, environmental
 * hazards and biosphere potential. Pure functions of descriptors — used by the procedural generator
 * (to fill classes, ice lines and recipes) and by the views (what the player is shown), so both
 * always agree. No imports from universe/ (the generator imports this file).
 */
import { clamp, clamp01 } from '../../core/math';
import type {
  BiomeId, BodyDescriptor, ClimateZoneView, EnvHazardId, Gas, LifeLevel, StarDescriptor,
} from '../types';

export const KM_PER_AU = 149_597_870.7;
export const ZERO_C = 273.15;
const DEG = Math.PI / 180;

/** Where a body is: its star, its distance from the star (planet's distance for moons), its parent planet. */
export interface BodyContext {
  star: StarDescriptor;
  /** Distance from the star, AU (for moons: of the parent planet). */
  orbitAu: number;
  /** Parent planet for moons, else null. */
  parent: BodyDescriptor | null;
}

export const isGiant = (b: { class: BodyDescriptor['class'] }): boolean => b.class === 'gasGiant' || b.class === 'iceGiant';

/** Stellar flux relative to Earth's. */
export function insolationAt(star: StarDescriptor, au: number): number {
  return au > 0 ? star.luminositySolar / (au * au) : 0;
}

/** Blackbody equilibrium temperature with full heat redistribution, K. */
export function equilibriumTempK(insolation: number, albedo: number): number {
  return 278.6 * Math.pow(Math.max(0, insolation * (1 - albedo)), 0.25);
}

/** Boiling point of water at a pressure (Clausius–Clapeyron), K. */
export function boilingPointK(pressureBar: number): number {
  if (pressureBar <= 0.00612) return 273.16;
  return 1 / (1 / 373.15 - Math.log(pressureBar / 1.01325) / 4895);
}

export function partialPressure(atm: BodyDescriptor['atmosphere'], gas: Gas): number {
  return atm ? (atm.composition[gas] ?? 0) * atm.pressureBar : 0;
}

/** Solar day (noon to noon), hours; negative = retrograde. Tidally locked: the orbital period in hours. */
export function solarDayHours(body: BodyDescriptor, ctx: BodyContext): number {
  if (body.geophysics.tidallyLocked && body.kind !== 'moon') return body.orbit.periodYears * 8766;
  const rot = body.rotation.periodHours;
  const yearH = (ctx.parent ? ctx.parent.orbit.periodYears : body.orbit.periodYears) * 8766;
  if (!(yearH > 0) || rot === 0) return rot;
  const inv = 1 / rot - 1 / yearH;
  return Math.abs(inv) < 1e-9 ? yearH : 1 / inv;
}

/* ------------------------------------------------------------------ climate */

/** One fine band of the climate model (5° of latitude or of stellar angle). */
export interface ClimateBand {
  /** Centre, degrees (latitude, or angle from the substellar point). */
  centreDeg: number;
  share: number;
  tempC: number;
  moisture: number;
}

export interface ClimateModel {
  equilibriumTempK: number;
  greenhouseK: number;
  meanTempC: number;
  minTempC: number;
  maxTempC: number;
  diurnalRangeK: number;
  seasonalRangeK: number;
  regime: string;
  axis: 'latitude' | 'stellar';
  bands: ClimateBand[];
  zones: ClimateZoneView[];
  cloudCover: number;
  precipitationMmYr: number;
  windMs: number;
  storminess: number;
  summary: string;
  /** Liquid water is stable somewhere on the surface (water oceans only). */
  liquidWater: boolean;
  /** Mean moisture over the surface, 0..1. */
  meanMoisture: number;
}

const LAT_ZONES: [string, number, number][] = [
  ['North polar', 90, 60], ['North temperate', 60, 35], ['North subtropical', 35, 15], ['Tropical', 15, -15],
  ['South subtropical', -15, -35], ['South temperate', -35, -60], ['South polar', -60, -90],
];
const STELLAR_ZONES: [string, number, number][] = [
  ['Substellar', 0, 30], ['Day side', 30, 75], ['Terminator', 75, 105], ['Night side', 105, 150], ['Antistellar', 150, 180],
];

const P2 = (x: number) => (3 * x * x - 1) / 2;

/** Heat-transport efficiency that matters for climate (giants: always efficient). */
function transport(body: BodyDescriptor): number {
  return isGiant(body) ? 1 : clamp01(body.geophysics.heatTransport);
}

/** Relative local radiative temperature (T⁴ ∝ insolation) at a band centre, before redistribution. */
function radiativeShape(locked: boolean, tiltDeg: number, centreDeg: number): number {
  if (locked) {
    const mu = Math.cos(centreDeg * DEG);
    return Math.pow(Math.max(4 * mu, 0.003), 0.25);
  }
  const s2 = -0.625 * P2(Math.cos(tiltDeg * DEG));
  const x = Math.sin(centreDeg * DEG);
  return Math.pow(Math.max(1 + s2 * P2(x), 0.02), 0.25);
}

/**
 * The climate of a body at a global temperature anomaly (°C, home world: the simulated change).
 * Mean = descriptor's baseline mean + anomaly; the distribution comes from insolation geometry
 * (tilt, tidal locking) damped by heat transport, with ice-albedo amplification in the cold.
 */
export function climateModel(body: BodyDescriptor, ctx: BodyContext, anomalyC = 0): ClimateModel {
  const g = body.geophysics;
  const S = insolationAt(ctx.star, ctx.orbitAu);
  const teq = equilibriumTempK(S, g.bondAlbedo);
  const meanK = Math.max(3, body.surface.meanTempC + anomalyC + ZERO_C);
  const h = transport(body);
  // A moon locked to its planet still has days and nights: only planets locked to the star have a permanent day side.
  const locked = g.tidallyLocked && body.kind !== 'moon';
  // Regular moons orbit in their planet's equator, so their seasons follow the planet's obliquity.
  const obliquity = Math.abs((ctx.parent ?? body).rotation.axialTiltDeg) % 180;
  const tilt = locked ? 0 : obliquity > 90 ? 180 - obliquity : obliquity;
  const atm = body.atmosphere;
  const pressure = atm?.pressureBar ?? 0;
  const giant = isGiant(body);

  // Fine bands: 36 × 5°.
  const bands: ClimateBand[] = [];
  const n = 36;
  let rbar = 0;
  const shapes: number[] = [];
  for (let i = 0; i < n; i++) {
    const from = locked ? i * 5 : 90 - i * 5;
    const to = locked ? from + 5 : from - 5;
    const centre = (from + to) / 2;
    const share = locked
      ? (Math.cos(from * DEG) - Math.cos(to * DEG)) / 2
      : (Math.sin(from * DEG) - Math.sin(to * DEG)) / 2;
    const r = radiativeShape(locked, tilt, centre);
    shapes.push(r);
    rbar += r * share;
    bands.push({ centreDeg: centre, share, tempC: 0, moisture: 0 });
  }
  const k = clamp(1.6 * (1 - h), 0, 1.25);
  let devMean = 0;
  const devs = shapes.map((r, i) => {
    let d = meanK * k * (r - rbar);
    // Ice-albedo feedback amplifies cold regions of bodies with water.
    if (d < 0 && meanK + d < 263 && g.waterInventoryKm > 0.001 && !giant) d *= 1.2;
    devMean += d * bands[i].share;
    return d;
  });
  for (let i = 0; i < n; i++) bands[i].tempC = Math.max(3, meanK + devs[i] - devMean) - ZERO_C;

  // Seasonal and diurnal swings.
  const e = body.orbit.eccentricity;
  const seasonalRangeK = (locked ? 0 : 60 * Math.sin(tilt * DEG) * (meanK / 288)) * (1 - 0.75 * h) + e * meanK * (1 - 0.5 * h);
  const day = Math.abs(solarDayHours(body, ctx));
  const diurnalRangeK = locked || giant ? 0 : meanK * 1.05 * Math.pow(1 - h, 4) * (1 - Math.exp(-day / 40));

  // Moisture: water availability × circulation pattern × warmth.
  const water = body.recipe?.oceanLiquid === 'hydrocarbon' ? 0 : body.surface.waterCoverage;
  const hydrocarbon = body.recipe?.oceanLiquid === 'hydrocarbon' ? body.surface.waterCoverage : 0;
  const volatileCycle = !giant && pressure >= 0.006;
  const boilC = boilingPointK(pressure) - ZERO_C;
  const avail = !volatileCycle ? 0
    : water > 0 ? clamp01(0.25 + 0.9 * water)
      : hydrocarbon > 0 || partialPressure(atm, 'CH4') > 0.01 ? 0.1
        : body.surface.iceCoverage > 0 ? 0.01 : 0;
  const hadley = clamp(Math.pow(24 / Math.max(1, day), 0.25), 0.33, 1.5);
  let meanMoisture = 0;
  for (const b of bands) {
    const pattern = locked ? clamp01(1.1 - b.centreDeg / 120) : 0.55 + 0.45 * Math.cos(b.centreDeg * 6 * hadley * DEG);
    const warmth = hydrocarbon > 0 || (water === 0 && avail > 0 && avail < 0.3)
      ? 1
      : b.tempC > -60 ? clamp(Math.exp((b.tempC - 15) / 30), 0, 1.3) : 0;
    b.moisture = b.tempC > boilC ? 0 : clamp01(pattern * avail * warmth);
    meanMoisture += b.moisture * b.share;
  }

  const zoneDefs = locked ? STELLAR_ZONES : LAT_ZONES;
  let minC = Infinity, maxC = -Infinity;
  const zones: ClimateZoneView[] = zoneDefs.map(([name, from, to]) => {
    const lo = Math.min(from, to), hi = Math.max(from, to);
    let share = 0, t = 0, m = 0, liquidBand = false;
    for (const b of bands) {
      if (!(b.centreDeg > lo && b.centreDeg < hi)) continue;
      share += b.share; t += b.tempC * b.share; m += b.moisture * b.share;
      if (b.tempC >= -2 && b.tempC < boilC) liquidBand = true;
    }
    const meanC = share > 0 ? t / share : body.surface.meanTempC + anomalyC;
    const midLat = locked ? 0 : Math.sin(((from + to) / 2) * DEG);
    const swing = (seasonalRangeK * Math.min(1.41, Math.abs(midLat) / 0.707) + diurnalRangeK) / 2;
    const zMin = Math.max(-270, meanC - swing), zMax = meanC + swing;
    minC = Math.min(minC, zMin);
    maxC = Math.max(maxC, zMax);
    const liquid = water > 0 && pressure >= 0.00612 && ((zMax > 0 && zMin < boilC) || liquidBand);
    return {
      name, axis: locked ? 'stellar' : 'latitude', fromDeg: from, toDeg: to, share,
      meanTempC: meanC, minTempC: zMin, maxTempC: zMax, moisture: share > 0 ? m / share : 0, liquidWater: liquid,
    };
  });
  const liquidWater = zones.some((z) => z.liquidWater);

  // Weather.
  const tropic = bands[Math.floor(n / 2)].tempC, pole = locked ? bands[n - 1].tempC : bands[0].tempC;
  const contrast = Math.abs(tropic - pole);
  let cloudCover: number, windMs: number, storminess: number;
  if (giant) {
    const bandsDef = body.recipe?.bands;
    cloudCover = 1;
    windMs = 100 * (1 + (bandsDef?.turbulence ?? 0.5)) * (body.class === 'iceGiant' ? 2 : 1);
    storminess = bandsDef?.storms ?? 0.5;
  } else if (!atm || pressure < 0.0005) {
    cloudCover = 0; windMs = 0; storminess = 0;
  } else {
    const sulfuric = partialPressure(atm, 'SO2') > 1e-4 && pressure > 10;
    // Thick air alone does not make clouds: a dry CO₂ hothouse without SO₂ has haze but open skies.
    const dryHothouse = water < 0.001 && hydrocarbon === 0 && partialPressure(atm, 'H2') < 0.1 && (atm.composition.CO2 ?? 0) > 0.8;
    cloudCover = sulfuric || (pressure > 30 && !dryHothouse) ? 1
      : clamp01(water > 0 ? 0.25 + 0.6 * meanMoisture : pressure < 0.05 ? 0.04 + 0.5 * avail : 0.08 + 0.6 * avail);
    windMs = clamp(0.5 + 7 * Math.pow(contrast / 50, 0.7) * Math.pow(pressure, -0.08), 0, 60);
    const dust = water < 0.05 && pressure < 2 ? 0.5 * (1 - water) : 0;
    storminess = clamp01(0.55 * meanMoisture * clamp(Math.exp((tropic - 15) / 25), 0, 1.5) + 0.25 * clamp01(contrast / 80) + dust * 0.5);
  }
  const precipitationMmYr = volatileCycle ? Math.round(1900 * meanMoisture) : 0;

  const meanC = meanK - ZERO_C;
  const regime = regimeOf(body, meanC, meanMoisture, pressure, locked, giant);
  const summary = weatherSummary(giant, pressure, cloudCover, precipitationMmYr, windMs, storminess, hydrocarbon > 0);
  return {
    equilibriumTempK: teq, greenhouseK: g.greenhouseK, meanTempC: meanC,
    minTempC: Math.min(minC, meanC), maxTempC: Math.max(maxC, meanC),
    diurnalRangeK, seasonalRangeK, regime, axis: locked ? 'stellar' : 'latitude', bands, zones,
    cloudCover, precipitationMmYr, windMs, storminess, summary, liquidWater, meanMoisture,
  };
}

function regimeOf(body: BodyDescriptor, meanC: number, moisture: number, pressure: number, locked: boolean, giant: boolean): string {
  if (giant) return 'Deep banded atmosphere';
  if (meanC > 600) return 'Molten surface';
  if (pressure > 30 && meanC > 250) return 'Runaway greenhouse';
  const air = pressure < 0.001 ? 'Airless' : pressure < 0.05 ? 'Thin air' : '';
  const t = meanC > 60 ? 'Scorching' : meanC > 30 ? 'Hot' : meanC > 18 ? 'Warm' : meanC > 5 ? 'Temperate'
    : meanC > -15 ? 'Cool' : meanC > -60 ? 'Cold' : meanC > -150 ? 'Frozen' : 'Deep frozen';
  const w = pressure < 0.001 ? '' : moisture > 0.55 ? 'wet' : moisture > 0.3 ? 'humid' : moisture > 0.1 ? 'dry' : 'arid';
  const parts = [locked ? `Tidally locked, ${t.toLowerCase()}` : t];
  if (w) parts.push(w);
  const out = parts.join(', ');
  return air ? `${air}, ${out.charAt(0).toLowerCase()}${out.slice(1)}` : out;
}

function weatherSummary(giant: boolean, pressure: number, cloud: number, precip: number, wind: number, storm: number, hydrocarbon: boolean): string {
  if (giant) return `Belts and zones driven by ${Math.round(wind)} m/s jets; storms ${storm > 0.6 ? 'common and long-lived' : storm > 0.3 ? 'frequent' : 'rare'}.`;
  if (pressure < 0.0005) return 'No weather: there is no air to move.';
  const clouds = cloud >= 0.95 ? 'A permanent cloud deck' : cloud > 0.5 ? 'Mostly cloudy skies' : cloud > 0.15 ? 'Broken clouds' : 'Clear skies';
  const rain = precip <= 0 ? 'no precipitation' : `${precip} mm of ${hydrocarbon ? 'methane rain' : 'precipitation'} a year`;
  const storms = storm > 0.6 ? 'violent storms' : storm > 0.3 ? 'regular storms' : 'calm weather';
  return `${clouds}, ${rain}, ${Math.round(wind * 10) / 10} m/s winds and ${storms}.`;
}

/* ------------------------------------------------------------------ biomes */

const ALPINE: Record<BodyDescriptor['geophysics']['tectonics'], number> = { plate: 0.1, stagnantLid: 0.07, episodic: 0.05, tidal: 0.05, none: 0.03 };

/** Biome fractions of the whole surface (sum 1) from climate, water, volcanism and native life. */
export function biomeFractions(body: BodyDescriptor, climate: ClimateModel): Partial<Record<BiomeId, number>> {
  const out: Partial<Record<BiomeId, number>> = {};
  const put = (id: BiomeId, f: number) => { if (f > 0) out[id] = (out[id] ?? 0) + f; };
  if (isGiant(body)) return { cloudDeck: 1 };
  const life: LifeLevel = body.life;
  const s = body.surface;
  const hydro = body.recipe?.oceanLiquid === 'hydrocarbon';
  // Liquid and ice are disjoint shares of the surface (descriptor contract: water + ice ≤ 1).
  const ocean = clamp01(s.waterCoverage);
  const landIce = Math.min(clamp01(s.iceCoverage), 1 - ocean);
  const open = ocean;
  if (hydro) put('hydrocarbonSea', open);
  else {
    const shelf = ocean > 0.9 ? 0.03 : 0.12;
    put('shallowSea', open * shelf);
    put('ocean', open * (1 - shelf));
  }
  put('iceSheet', landIce);
  const land = Math.max(0, 1 - ocean - landIce);
  if (land <= 0) return normalise(out);

  const pressure = body.atmosphere?.pressureBar ?? 0;
  const molten = climate.meanTempC > 700;
  if (molten) { put('lavaField', land); return normalise(out); }
  const sulfur = (body.recipe?.mineralogy.sulfur ?? 0) > 0.2;
  const lava = land * Math.min(0.6, s.volcanism * s.volcanism * 0.15 + (body.class === 'lava' ? 0.4 : 0));
  put('lavaField', lava);
  let rest = land - lava;
  if (sulfur && s.volcanism > 0.3) { const sp = rest * 0.6; put('sulfurPlains', sp); rest -= sp; }
  const alpine = rest * ALPINE[body.geophysics.tectonics];
  put('alpine', alpine);
  rest -= alpine;
  const salt = (body.recipe?.mineralogy.salt ?? 0) > 0 ? rest * 0.05 : 0;
  put('saltFlat', salt);
  rest -= salt;

  for (const b of climate.bands) {
    const a = rest * b.share;
    const t = b.tempC, m = b.moisture;
    if (life === 'vegetation' && t > -25 && t < 50 && pressure > 0.05) {
      let id: BiomeId;
      if (t < -8) id = m > 0.1 ? 'tundra' : 'coldDesert';
      else if (t < 4) id = m > 0.35 ? 'borealForest' : m > 0.12 ? 'tundra' : 'coldDesert';
      else if (t < 18) id = m > 0.5 ? 'temperateForest' : m > 0.28 ? 'grassland' : t < 10 ? 'coldDesert' : 'hotDesert';
      else id = m > 0.6 ? 'rainforest' : m > 0.3 ? 'savanna' : 'hotDesert';
      const wet = m > 0.5 && id !== 'tundra' ? a * 0.06 : 0;
      put('wetland', wet);
      put(id, a - wet);
    } else if (life !== 'none' && t > -15 && t < 80 && m > 0.15) {
      put('microbialMats', a * clamp01(m));
      put(t > 15 ? 'hotDesert' : 'coldDesert', a * (1 - clamp01(m)));
    } else if (pressure < 0.001) {
      put('regolith', a);
    } else if (t > 120) {
      put('barrenRock', a);
    } else if (t > 15) {
      put(m > 0.3 ? 'barrenRock' : 'hotDesert', a);
    } else {
      put(m > 0.3 ? 'barrenRock' : 'coldDesert', a);
    }
  }
  return normalise(out);
}

function normalise(f: Partial<Record<BiomeId, number>>): Partial<Record<BiomeId, number>> {
  let sum = 0;
  for (const v of Object.values(f)) sum += v ?? 0;
  if (!(sum > 0)) return { barrenRock: 1 };
  const out: Partial<Record<BiomeId, number>> = {};
  for (const [k, v] of Object.entries(f)) if ((v ?? 0) > 1e-6) out[k as BiomeId] = (v ?? 0) / sum;
  return out;
}

/* ------------------------------------------------------------------ biosphere potential */

/**
 * 0..1 how favourable a body is for ANY carbon-water biosphere (species-independent; Phase 5 hook):
 * stable liquid water (surface, or a tidally heated sub-surface ocean), temperature, air, shielding,
 * chemistry, stellar stability and time.
 */
export function biospherePotential(body: BodyDescriptor, ctx: BodyContext, climate: ClimateModel, ageYears: number): number {
  if (isGiant(body)) return 0.01;
  const g = body.geophysics;
  const pressure = body.atmosphere?.pressureBar ?? 0;
  const subsurface = g.waterInventoryKm > 5 && (g.tectonics === 'tidal' || body.surface.volcanism > 0.05) && body.surface.iceCoverage > 0.5;
  let water: number;
  if (climate.liquidWater) water = clamp01(0.4 + body.surface.waterCoverage);
  else if (subsurface) water = 0.3;
  else water = body.surface.iceCoverage > 0.01 || g.waterInventoryKm > 0.01 ? 0.08 : 0.01;
  const t = climate.meanTempC;
  const temp = climate.liquidWater ? Math.exp(-((t - 18) ** 2) / (2 * 30 * 30)) : subsurface ? 0.6 : Math.exp(-((t - 18) ** 2) / (2 * 60 * 60));
  const air = pressure < 0.001 ? (subsurface ? 0.8 : 0.3) : pressure < 0.05 ? 0.6 : pressure > 100 ? 0.3 : 1;
  const dose = body.surface.radiationMSvYr;
  const shield = subsurface ? 0.9 : dose <= 100 ? 1 : clamp01(1 - Math.log10(dose / 100) / 4);
  const toxic = partialPressure(body.atmosphere, 'SO2') + partialPressure(body.atmosphere, 'H2S');
  const chem = toxic > 0.01 ? 0.5 : 1;
  const flare = 1 - 0.3 * flareActivity(ctx.star, ageYears);
  const time = clamp01(ageYears / 1e9);
  return clamp01(water * temp * air * shield * chem * flare * (0.3 + 0.7 * time));
}

/* ------------------------------------------------------------------ stars */

/** 0..1 flare / XUV activity of a star, from its type and age (young red dwarfs flare most). */
export function flareActivity(star: StarDescriptor, ageYears: number): number {
  const t = star.temperatureK;
  const base = t < 3300 ? 0.9 : t < 3900 ? 0.6 : t < 5000 ? 0.25 : t < 6200 ? 0.1 : 0.05;
  const decay = t < 3300 ? 8e9 : t < 3900 ? 3e9 : 1.5e9;
  return clamp01(base * Math.exp(-Math.max(0, ageYears) / decay) + (t < 3300 ? 0.25 : 0));
}

/* ------------------------------------------------------------------ hazards */

/** Reference limits for "toxic" (human physiology; hazards are listed for the player's species). */
export const TOXIC_REFERENCE: Partial<Record<Gas, number>> = { CO2: 0.005, SO2: 1e-6, H2S: 2e-5, CO: 5e-5, NH3: 5e-5, CH4: 0.05 };

export interface HazardModel { id: EnvHazardId; severity: number; text: string; remote: boolean }

const fmt = (x: number, d = 2) => {
  if (!Number.isFinite(x)) return '—';
  if (x === 0) return '0';
  const a = Math.abs(x);
  if (a >= 1000) return Math.round(x).toLocaleString('en-US');
  return String(Number(x.toPrecision(d)));
};

/** Environmental hazards of a body (all; `remote` ones are detectable at knowledge 2). */
export function hazardModels(body: BodyDescriptor, ctx: BodyContext, climate: ClimateModel, ageYears: number): HazardModel[] {
  const out: HazardModel[] = [];
  const add = (id: EnvHazardId, severity: number, text: string, remote: boolean) => {
    const s = clamp01(severity);
    if (s >= 0.02) out.push({ id, severity: s, text, remote });
  };
  const atm = body.atmosphere;
  const giant = isGiant(body);
  const p = atm?.pressureBar ?? 0;
  if (!giant) add('vacuum', p < 0.06 ? 1 - p / 0.06 : 0, p < 0.001 ? 'No atmosphere to speak of.' : `Surface pressure ${fmt(p)} bar — below the 0.06 bar at which body fluids boil.`, true);
  if (giant) add('crushingPressure', 1, 'No solid surface: the atmosphere deepens into crushing fluid.', true);
  else if (p > 5) add('crushingPressure', Math.log10(p / 5) / Math.log10(200), `Surface pressure ${fmt(p)} bar — ${fmt(p / 1.013)}× Earth.`, true);
  let worst: { gas: Gas; ratio: number } | null = null;
  for (const [gas, limit] of Object.entries(TOXIC_REFERENCE) as [Gas, number][]) {
    const ratio = partialPressure(atm, gas) / limit;
    if (ratio > 1 && (!worst || ratio > worst.ratio)) worst = { gas, ratio };
  }
  if (worst) add('toxicAir', Math.log10(worst.ratio) / 3, `${worst.gas} at ${fmt(worst.ratio)}× the human exposure limit.`, true);
  if (climate.maxTempC > 50) add('extremeHeat', (climate.maxTempC - 50) / 400, `Temperatures up to ${fmt(climate.maxTempC, 3)} °C.`, true);
  if (climate.minTempC < -40) add('extremeCold', (-40 - climate.minTempC) / 150, `Temperatures down to ${fmt(climate.minTempC, 3)} °C.`, true);
  const dose = body.surface.radiationMSvYr;
  if (dose > 50) add('radiation', Math.log10(dose / 50) / 3, `Surface dose ${fmt(dose)} mSv/yr — ${fmt(dose / 2.4)}× Earth.`, true);
  const flare = flareActivity(ctx.star, ageYears);
  const S = insolationAt(ctx.star, ctx.orbitAu);
  const flareSev = flare * clamp01(S * 1.5) * (1 - 0.5 * body.surface.magneticField) * (p > 0.5 ? 0.5 : 1);
  add('stellarFlares', flareSev, `The star flares often (activity ${Math.round(flare * 100)}%) at ${fmt(S)}× Earth's insolation.`, true);
  // Storms only where the weather model has them (the same thresholds as its summary text).
  if (!giant && p > 0.05 && climate.storminess > 0.3 && climate.windMs >= 3) {
    add('storms', climate.storminess * (p > 10 ? 0.6 : 1), `Winds around ${fmt(climate.windMs)} m/s with ${climate.storminess > 0.6 ? 'violent' : 'regular'} storms.`, true);
  }
  const bare = Math.max(0, 1 - body.surface.waterCoverage - body.surface.iceCoverage);
  if (!giant && bare > 0.5 && body.surface.waterCoverage < 0.05 && p > 0.003 && p < 2 && climate.meanTempC < 300 && climate.windMs >= 2) {
    add('dustStorms', 0.5 * bare * clamp01((climate.windMs - 2) / 8), 'Fine dust lifted into planet-wide storms.', true);
  }
  const tidal = body.geophysics.tectonics === 'tidal' ? clamp01(0.4 + body.surface.volcanism) : 0;
  if (tidal > 0) add('tidalStress', tidal, 'Tides flex the crust with every orbit.', true);
  if (!giant) {
    add('volcanism', body.surface.volcanism >= 0.15 ? body.surface.volcanism : 0, `Volcanic activity ${Math.round(body.surface.volcanism * 100)}% of the most active known worlds.`, false);
    add('quakes', body.geophysics.seismicity >= 0.15 ? body.geophysics.seismicity * 0.8 : 0, `Seismic activity ${fmt(body.geophysics.seismicity / 0.4)}× Earth.`, false);
    const acid = partialPressure(atm, 'SO2') + partialPressure(atm, 'H2S');
    if (acid > 1e-4) add('acidRain', clamp01(0.3 + Math.log10(acid / 1e-4) / 4), 'Sulfur compounds condense into acid clouds and rain.', false);
    const craters = body.recipe?.terrain.craterDensity ?? 0;
    add('impacts', p < 0.01 ? craters * 0.35 : 0, 'Nothing burns up incoming meteoroids.', false);
  }
  return out.sort((a, b) => b.severity - a.severity);
}
