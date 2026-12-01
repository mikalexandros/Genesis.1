/**
 * Procedural star systems, deterministic from (universe seed, star id).
 *
 * Recipe (physically motivated, deliberately simple):
 *  1. Disc: solids ∝ M*^⅓ · 10^[Fe/H] · √(a / a_snow), ×3 beyond the snow line (a_snow = 2.7 AU · M*^1.5).
 *  2. Orbits: geometric spacing ×1.35–2.1 from the dust-sublimation edge to the disc edge (or a
 *     companion's truncation radius). Cores ≥ 4 M⊕ beyond the snow line may run away into gas or
 *     ice giants (likelier around massive, metal-rich stars); rare hot Jupiters migrate inward.
 *  3. Each body: radius from a mass–radius law, spin (tidal locking from distance, star mass and age),
 *     obliquity, atmosphere retention (escape velocity vs. stellar XUV — the "cosmic shoreline"),
 *     water delivery (rising toward the snow line; lost in a runaway greenhouse or without air),
 *     a grey-atmosphere greenhouse (CO₂, H₂O feedback, CH₄, H₂, SO₂), hydrosphere state, interior
 *     (radiogenic + tidal heat → volcanism, tectonics, dynamo), radiation dose, life, class, recipe.
 *  4. Giants get moons (tidal heating from orbital resonances), rocky planets sometimes one.
 */
import { clamp, clamp01 } from '../../core/math';
import * as rngLib from '../../core/rng';
import type { RngState } from '../../core/rng';
import type {
  AtmosphereDescriptor, BandStyle, BodyDescriptor, BodyGeophysics, CloudMaterial, CloudRegime, Gas, LifeLevel,
  Mineral, PlanetClass, ResourceKind, StarDescriptor, SurfaceRecipe, SystemDescriptor, TectonicRegime,
} from '../types';
import { finishRecipe } from '../planetary/derive';
import { hasSubsurfaceOcean, lifeLevelOf, preHistory, preStageAt, registerLifeBasis, type LifeBasis, type Solvent } from '../life/prehistory';
import {
  biospherePotential, boilingPointK, climateModel, equilibriumTempK, flareActivity, KM_PER_AU, ZERO_C, type BodyContext,
} from '../planetary/model';

// Bindings of dependency-free modules, read once at load (see advance.ts): the galaxy catalogue generates thousands of
// procedural stars, and under the test runner every access to an imported name is a getter call.
const { hashString, mixSeed, nextFloat, nextRange, pickWeighted, seedRng } = rngLib;

/** Universe age "today" (2026 CE), years since the Big Bang. */
export const NOW_AGE = 13_787_000_000;
const EARTH_R = 6371;
const SUN_R = 695_700;
const LETTERS = 'bcdefghijk';
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];

export interface StarSpec {
  id: string;
  name: string;
  spectralClass: string;
  distanceLy: number;
  positionLy: [number, number, number];
  massSolar: number;
  luminositySolar: number;
  radiusSolar: number;
  temperatureK: number;
  ageYears: number;
  metallicity: number;
  maxOrbitAu: number;
  origin: 'catalog' | 'procedural';
}

/* ------------------------------------------------------------------ helpers */

function gauss(rng: RngState): number {
  const u = Math.max(1e-12, nextFloat(rng)), v = nextFloat(rng);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
const logNormal = (rng: RngState, sigma: number) => Math.exp(gauss(rng) * sigma);
const chance = (rng: RngState, p: number) => nextFloat(rng) < p;
const r3 = (x: number) => Number(x.toPrecision(4));

/** Planck spectral radiance ratio at three wavelengths → linear RGB, normalised to the Sun's tint. */
export function starColor(temperatureK: number): [number, number, number] {
  const planck = (lambdaUm: number, t: number) => 1 / (Math.pow(lambdaUm, 5) * (Math.exp(14388 / (lambdaUm * t)) - 1));
  const sun: [number, number, number] = [1.0, 0.957, 0.898];
  const lambdas = [0.61, 0.55, 0.465];
  const rgb = lambdas.map((l, i) => sun[i] * planck(l, temperatureK) / planck(l, 5772) / (planck(0.55, temperatureK) / planck(0.55, 5772)));
  const max = Math.max(...rgb);
  return rgb.map((c) => Math.round((c / max) * 1000) / 1000) as [number, number, number];
}

export function starDescriptor(spec: StarSpec): StarDescriptor {
  return {
    id: `${spec.id}:star`,
    name: spec.name,
    spectralClass: spec.spectralClass,
    temperatureK: spec.temperatureK,
    radiusKm: spec.radiusSolar * SUN_R,
    massSolar: spec.massSolar,
    luminositySolar: spec.luminositySolar,
    color: starColor(spec.temperatureK),
    formedAt: NOW_AGE - spec.ageYears,
    lifetime: 1e10 * Math.pow(spec.massSolar, -2.5),
    distanceLy: spec.distanceLy,
  };
}

/* ------------------------------------------------------------------ proto-planets */

type Envelope = 'none' | 'gas' | 'ice';
interface Proto { a: number; mass: number; envelope: Envelope; icy: boolean; hot: boolean }

function formPlanets(rng: RngState, spec: StarSpec): Proto[] {
  const M = spec.massSolar, Z = spec.metallicity;
  const snow = Math.max(0.03, 2.7 * Math.pow(M, 1.5));
  const aIn = Math.max(0.01, 0.2 * Math.pow(spec.luminositySolar, 0.4)) * nextRange(rng, 0.6, 1.6);
  const aOut = Math.min(spec.maxOrbitAu, 30 * Math.pow(M, 1.5));
  const pGas = clamp(0.15 + 0.6 * (M - 0.3), 0.03, 0.85) * clamp(Math.pow(10, Z), 0.3, 2);
  const pIce = clamp(0.25 + 0.5 * M, 0.1, 0.8) * clamp(Math.pow(10, Z), 0.3, 1.5);
  const out: Proto[] = [];
  let a = aIn;
  while (a < aOut && out.length < 10) {
    const x = a / snow;
    if (!chance(rng, 0.12)) {
      const solids = clamp(3.06 * Math.pow(M, 0.33) * Math.pow(10, Z) * Math.sqrt(x) * 0.537 * (x > 1 ? 3 : 1) * logNormal(rng, 0.9), 0.008, 40);
      let mass = solids, envelope: Envelope = 'none';
      if (solids >= 4 && x > 0.7 && chance(rng, pGas)) { envelope = 'gas'; mass = Math.min(solids * Math.pow(10, nextRange(rng, 1, 2.6)), 3000 * M); }
      else if (solids >= 4 && x > 1 && chance(rng, pIce)) { envelope = 'ice'; mass = solids * nextRange(rng, 1.5, 3); }
      else if (solids >= 10 || (solids >= 5 && chance(rng, 0.4))) { envelope = 'ice'; mass = solids * nextRange(rng, 1.1, 1.5); }
      out.push({ a, mass: Math.min(mass, 4000), envelope, icy: x > 1, hot: false });
    }
    a *= nextRange(rng, 1.35, 2.1) * (out.length && out[out.length - 1].envelope === 'gas' ? 1.3 : 1);
  }
  // A rare hot Jupiter migrates through the inner system and clears it.
  const firstGas = out.findIndex((p) => p.envelope === 'gas');
  if (firstGas >= 0 && M > 0.5 && chance(rng, 0.05 * Math.pow(10, Z))) {
    const g = out[firstGas];
    g.a = nextRange(rng, 0.03, 0.07) * Math.sqrt(M);
    g.hot = true;
    out.splice(0, firstGas);
  }
  return out.sort((p, q) => p.a - q.a);
}

/* ------------------------------------------------------------------ physics of one body */

interface Built { body: BodyDescriptor; ctx: BodyContext }

/** Grey-atmosphere optical depth (fit: Earth τ≈0.83, Venus ≈ 140, Mars ≈ 0.15, Titan ≈ 0.5). */
function opticalDepth(atm: AtmosphereDescriptor | null, tempK: number, liquidWater: boolean): number {
  if (!atm) return 0;
  const P = atm.pressureBar;
  const pp = (g: Gas) => (atm.composition[g] ?? 0) * P;
  const co2 = pp('CO2');
  let tau = 1.1 * Math.pow(co2, 1.08) + 0.08 * Math.log(1 + co2 / 0.001);
  tau += 0.08 * Math.pow(pp('N2') + pp('O2') + pp('Ar'), 0.9);
  tau += 3 * Math.pow(pp('CH4'), 0.8) + 0.5 * Math.pow(pp('H2'), 1.3) + 2 * Math.pow(pp('SO2'), 0.8) + 2 * Math.pow(pp('NH3') + pp('H2S'), 0.8);
  if (liquidWater && tempK > 240) tau += Math.min(60, 0.7 * Math.sqrt(P) * Math.exp((tempK - 288) / 25));
  return tau;
}

function surfaceTemp(teq: number, atm: AtmosphereDescriptor | null, water: boolean, extraK: number): number {
  let t = teq + extraK;
  for (let i = 0; i < 8; i++) t = teq * Math.pow(1 + 0.75 * opticalDepth(atm, t, water), 0.25) + extraK;
  return t;
}

/**
 * A runaway-greenhouse atmosphere. Not every hothouse is Venus: with volcanic SO₂ and a little water
 * sulfuric-acid clouds close the sky (acid); heavy outgassing adds a yellow sulfur haze (sulfur); a
 * dry, quiet world has no condensable gas, so only a CO-rich photochemical haze veils its surface (dry).
 */
function runawayComposition(rng: RngState, volcanism: number): Partial<Record<Gas, number>> {
  const kind = pickWeighted(rng, [0.5, 0.25 + 0.3 * volcanism, 0.25 * (1 - volcanism)]);
  if (kind === 1) return { CO2: nextRange(rng, 0.9, 0.96), N2: nextRange(rng, 0.01, 0.05), SO2: nextRange(rng, 0.003, 0.02), H2S: nextRange(rng, 1e-5, 2e-4), CO: 0.00005 };
  if (kind === 2) return { CO2: nextRange(rng, 0.93, 0.98), N2: nextRange(rng, 0.01, 0.06), CO: nextRange(rng, 0.001, 0.01) };
  return { CO2: 0.96, N2: 0.035, SO2: nextRange(rng, 1.5e-4, 6e-4) * (1 + 3 * volcanism), CO: 0.00002 };
}

function normaliseComposition(c: Partial<Record<Gas, number>>): Partial<Record<Gas, number>> {
  let sum = 0;
  for (const v of Object.values(c)) sum += v ?? 0;
  const out: Partial<Record<Gas, number>> = {};
  for (const [g, v] of Object.entries(c)) if ((v ?? 0) > 0) out[g as Gas] = r3((v ?? 0) / sum);
  return out;
}

interface BodyInput {
  id: string; name: string; kind: BodyDescriptor['kind']; parentId: string;
  mass: number; envelope: Envelope; icy: boolean; hot: boolean;
  a: number; /** AU from the star (planet's for moons). */
  orbitKm: number; periodYears: number;
  /** For moons: distance in parent radii and the parent. */
  parent: BodyDescriptor | null; parentRadii: number;
  tidalHeat: number;
}

function buildBody(rng: RngState, universeSeed: string, spec: StarSpec, star: StarDescriptor, inp: BodyInput): Built {
  const age = spec.ageYears;
  const ctx: BodyContext = { star, orbitAu: inp.a, parent: inp.parent };
  const S = spec.luminositySolar / (inp.a * inp.a);
  const flare = flareActivity(star, age);
  const giant = inp.envelope !== 'none';
  const gasGiant = inp.envelope === 'gas';
  const m = inp.mass;

  // Size and gravity.
  let radiusKm: number;
  if (gasGiant) radiusKm = 69_911 * (m >= 100 ? nextRange(rng, 0.92, 1.08) : 0.75 + 0.25 * (m / 100)) * (inp.hot ? nextRange(rng, 1.15, 1.45) : 1);
  else if (giant) radiusKm = 25_000 * Math.pow(m / 15, 0.25) * nextRange(rng, 0.92, 1.08);
  else if (m < 0.1) radiusKm = EARTH_R * Math.cbrt(m * 5.51 / (inp.icy ? 1.9 : 3.4));
  else radiusKm = EARTH_R * Math.pow(m, 0.27) * (inp.icy ? 1.15 : 1);
  const rE = radiusKm / EARTH_R;
  const gravityG = m / (rE * rE);
  const vEsc = 11.19 * Math.sqrt(m / rE);

  // Spin: tidal locking near the star (planets) or always (moons).
  const aLock = 0.35 * Math.cbrt(spec.massSolar) * Math.pow(age / 4.5e9, 1 / 6) * (giant ? 0.4 : 1);
  const locked = inp.kind === 'moon' || inp.a < aLock;
  let periodHours: number;
  if (inp.kind === 'moon' || locked) periodHours = inp.periodYears * 8766;
  else if (inp.a < aLock * 1.6) periodHours = nextRange(rng, 300, 3000) * (chance(rng, 0.3) ? -1 : 1);
  else periodHours = (giant ? nextRange(rng, 9, 18) : nextRange(rng, 10, 40)) * (chance(rng, 0.06) ? -1 : 1);
  const tiltRoll = pickWeighted(rng, [0.62, 0.28, 0.1]);
  const tilt = locked ? nextRange(rng, 0, 1) : tiltRoll === 0 ? nextRange(rng, 0, 30) : tiltRoll === 1 ? nextRange(rng, 30, 60) : nextRange(rng, 60, 100);

  // Tidal heating → extra surface warmth for moons in resonance (Io-like); volcanism.
  const radiogenic = 1.6 * Math.sqrt(Math.max(m, 1e-4)) * Math.exp(-age / 2.5e9) * nextRange(rng, 0.6, 1.4);
  const volcanism = giant ? 0 : clamp01(radiogenic * (m < 0.05 ? 0.3 : 1) + inp.tidalHeat);

  // Atmosphere retention ("cosmic shoreline") and volatile endowment.
  const rho = Math.pow(vEsc / 6.17, 4) / Math.max(S * (1 + 3 * flare), 1e-4);
  let atmosphere: AtmosphereDescriptor | null = null;
  let water = giant ? 0 : inp.icy ? Math.pow(10, nextRange(rng, 1.7, 2.8)) : Math.min(60, 1.5 * Math.pow(inp.a / Math.max(0.03, 2.7 * Math.pow(spec.massSolar, 1.5)) / 0.37, 1.5) * logNormal(rng, 1.4));
  if (!giant && inp.kind === 'moon' && !inp.icy) water *= 0.05;
  // Some rocky planets formed beyond the snow line and migrated inward: water worlds (and deep oceans).
  if (!giant && inp.kind === 'planet' && !inp.icy && m > 0.3 && chance(rng, 0.2)) water *= Math.pow(10, nextRange(rng, 0.6, 1.6));
  const teq0 = equilibriumTempK(S, 0.3);
  let runaway = false;
  if (giant) {
    const comp: Partial<Record<Gas, number>> = gasGiant ? { H2: 0.86, He: 0.135, CH4: 0.003 } : { H2: 0.8, He: 0.16, CH4: nextRange(rng, 0.015, 0.03) };
    if (teq0 < 180) comp.NH3 = 0.0003;
    if (teq0 > 600) comp.H2O = 0.002;
    atmosphere = { pressureBar: 1000, composition: normaliseComposition(comp), scaleHeightKm: 0 };
  } else if (rho > 0.6) {
    const endowment = Math.pow(m, 1.3) * logNormal(rng, 1.1) * (inp.icy ? 3 : 1);
    let P = rho < 1.6 ? endowment * Math.pow(10, -3 + 2 * (rho - 0.6)) : endowment;
    const reduced = m > 3 && chance(rng, 0.25);
    let comp: Partial<Record<Gas, number>>;
    P = Math.min(P, 200);
    if (S > 1.2 && teq0 > 260 && P > 0.02 && !reduced) {
      runaway = true;
      P = clamp(P * 40, nextRange(rng, 10, 40), 250);
      comp = runawayComposition(rng, volcanism);
    } else if (reduced) {
      P = Math.min(P * nextRange(rng, 3, 20), 500);
      comp = { H2: nextRange(rng, 0.4, 0.8), He: 0.1, CH4: nextRange(rng, 0.01, 0.1), NH3: nextRange(rng, 0.001, 0.02), H2S: nextRange(rng, 0, 0.005) };
    } else if (teq0 < 140 && rho > 1.5) {
      comp = { N2: nextRange(rng, 0.9, 0.98), CH4: nextRange(rng, 0.01, 0.08), H2: 0.001, Ar: 0.001 };
    } else if (P < 0.05) {
      comp = { CO2: nextRange(rng, 0.8, 0.96), N2: nextRange(rng, 0.02, 0.15), Ar: nextRange(rng, 0.005, 0.03) };
    } else {
      comp = { N2: nextRange(rng, 0.7, 0.97), CO2: Math.pow(10, nextRange(rng, -3.6, -1.2)), Ar: nextRange(rng, 0.003, 0.02) };
      if (volcanism > 0.5) { comp.SO2 = nextRange(rng, 1e-5, 2e-3) * volcanism; comp.H2S = nextRange(rng, 0, 1e-4); }
    }
    if (P >= 1e-4) atmosphere = { pressureBar: r3(P), composition: normaliseComposition(comp), scaleHeightKm: 0 };
  }
  if (runaway) water *= 1e-5;
  if (!giant && (!atmosphere || atmosphere.pressureBar < 0.006) && teq0 > 230) water *= 0.002;
  if (!giant && S > 0.5) water *= 1 - 0.6 * flare;
  water = r3(water);

  // Albedo guess → temperatures (two passes for the ice-albedo and water-vapour feedbacks).
  const P = atmosphere?.pressureBar ?? 0;
  const hasLiquid = (t: number) => water > 0.01 && P >= 0.006 && t > ZERO_C - 25 && t < boilingPointK(P);
  const tidalK = inp.tidalHeat * 40;
  let albedo = giant ? (inp.hot ? nextRange(rng, 0.05, 0.15) : nextRange(rng, 0.28, 0.45))
    : runaway ? nextRange(rng, 0.7, 0.8)
      : !atmosphere ? (teq0 < 160 && water > 1 ? nextRange(rng, 0.4, 0.7) : nextRange(rng, 0.08, 0.16))
        : P < 0.05 ? nextRange(rng, 0.2, 0.3) : 0.3;
  let teq = equilibriumTempK(S, albedo);
  let tS = giant ? teq + nextRange(rng, 5, 60) * (gasGiant ? 1 : 0.5) : surfaceTemp(teq, atmosphere, hasLiquid(teq), tidalK);
  // Carbonate–silicate thermostat: on a wet, geologically alive world in the habitable zone, CO₂
  // outgassing builds up while the surface is cold (weathering stalls) until liquid water returns.
  if (!giant && atmosphere && !runaway && water > 0.1 && P >= 0.05 && S >= 0.33 && S <= 1.2 && m >= 0.25 && tS < 283 && chance(rng, 0.75)) {
    const target = nextRange(rng, 278, 300);
    let prev: AtmosphereDescriptor = atmosphere, prevT = tS;
    for (let k = 0; k < 40 && tS < target; k++) {
      const base: AtmosphereDescriptor = atmosphere;
      const comp = base.composition;
      const co2: number = (comp.CO2 ?? 0) * base.pressureBar + 0.0004 * Math.pow(1.4, k);
      const others: number = base.pressureBar * (1 - (comp.CO2 ?? 0));
      const total: number = others + co2;
      const next: Partial<Record<Gas, number>> = {};
      for (const [g, f] of Object.entries(comp)) if (g !== 'CO2') next[g as Gas] = ((f ?? 0) * base.pressureBar) / total;
      next.CO2 = co2 / total;
      prev = base; prevT = tS;
      atmosphere = { pressureBar: r3(total), composition: normaliseComposition(next), scaleHeightKm: 0 };
      tS = surfaceTemp(teq, atmosphere, hasLiquid(tS), tidalK);
    }
    if (tS > target + 20) { atmosphere = prev; tS = prevT; }
  }
  if (!giant && atmosphere && !runaway && water > 0.5 && tS > 345 && P > 0.1) {
    // Moist runaway: oceans boil into a steam-and-CO2 greenhouse.
    runaway = true;
    atmosphere = { pressureBar: r3(clamp(P * 30, nextRange(rng, 10, 40), 250)), composition: normaliseComposition(runawayComposition(rng, volcanism)), scaleHeightKm: 0 };
    water = r3(water * 1e-5);
    albedo = nextRange(rng, 0.7, 0.8);
    teq = equilibriumTempK(S, albedo);
    tS = surfaceTemp(teq, atmosphere, false, tidalK);
  } else if (!giant && water > 0.05 && tS < 250 && albedo < 0.45) {
    albedo = Math.min(0.65, albedo + 0.25);
    teq = equilibriumTempK(S, albedo);
    tS = surfaceTemp(teq, atmosphere, hasLiquid(teq), tidalK);
  } else if (!atmosphere && !giant) {
    tS = teq * (locked && inp.kind !== 'moon' ? 0.95 : 0.97) + tidalK;
  }
  if (atmosphere && !giant) {
    const mu = meanMolecularMass(atmosphere.composition);
    atmosphere.scaleHeightKm = r3((8.314 * tS) / (mu * 9.81 * Math.max(gravityG, 0.01)) );
  } else if (atmosphere) {
    atmosphere.scaleHeightKm = r3((8.314 * tS) / (meanMolecularMass(atmosphere.composition) * 9.81 * Math.max(gravityG, 0.01)));
  }
  const meanTempC = Math.round((tS - ZERO_C) * 10) / 10;
  const Pfinal = atmosphere?.pressureBar ?? 0;

  // Hydrosphere (shares filled from the climate bands once the body exists, below). The water
  // inventory's reach: 0 dry … 1 enough to flood every basin.
  const potential = water <= 1e-5 ? 0 : water > 10 ? 1 : water / (water + 1.1);
  const titanLike = !giant && atmosphere !== null && (atmosphere.composition.CH4 ?? 0) > 0.005 && tS > 85 && tS < 190 && Pfinal > 0.3;
  const liquidPossible = !giant && !titanLike && potential > 0 && Pfinal >= 0.006;
  // Oceans carry heat; whether there will be any is judged from the global mean (it sets the bands).
  const oceanTransport = liquidPossible && tS > ZERO_C - 30 && tS < boilingPointK(Pfinal) ? potential : 0;
  const waterCoverage = titanLike ? r3(nextRange(rng, 0.01, 0.25)) : 0;

  // Interior.
  let tectonics: TectonicRegime;
  if (giant) tectonics = 'none';
  else if (inp.tidalHeat > 0.3) tectonics = 'tidal';
  else if (m > 0.3 && m < 6 && water > 0.1 && tS < 450 && chance(rng, 0.65)) tectonics = 'plate';
  else if (runaway && chance(rng, 0.5)) tectonics = 'episodic';
  else if (volcanism > 0.03) tectonics = 'stagnantLid';
  else tectonics = 'none';
  const seismicity = giant ? 0 : clamp01(({ plate: nextRange(rng, 0.3, 0.5), tidal: nextRange(rng, 0.6, 0.9), episodic: 0.15, stagnantLid: nextRange(rng, 0.04, 0.1), none: 0.02 })[tectonics] + volcanism * 0.2);
  const spinFast = Math.abs(periodHours) < 100;
  const magneticField = r3(gasGiant ? nextRange(rng, 0.7, 1) : giant ? nextRange(rng, 0.4, 0.6)
    : m < 0.05 ? nextRange(rng, 0, 0.1) : clamp01(0.65 * Math.pow(m, 0.4) * (spinFast ? 1 : 0.3) * (tectonics === 'plate' ? 1 : 0.6) * nextRange(rng, 0.6, 1.3) * (age > 9e9 ? 0.6 : 1)));

  // Radiation at the surface: cosmic rays + stellar particles, shielded by air and field; giant belts.
  const column = giant ? 1e5 : (Pfinal / Math.max(gravityG, 0.01)) * 1033;
  const atmFactor = Math.exp(-column / 236);
  const magFactor = 0.5 + 0.5 * (1 - 0.8 * magneticField);
  let dose = (380 + 2000 * flare * S) * atmFactor * magFactor;
  if (inp.parent && inp.parentRadii > 0) dose += inp.parent.surface.magneticField ** 2 * 2e6 * Math.pow(9.4 / inp.parentRadii, 6) * atmFactor;
  if (giant) dose = 1e5 * magneticField ** 2 * (radiusKm / 69_911) * (gasGiant ? 10 : 0.1);
  const radiationMSvYr = r3(Math.max(0.1, dose));

  const geophysics: BodyGeophysics = {
    bondAlbedo: r3(albedo), greenhouseK: r3(tS - teq), heatTransport: giant ? 1 : r3(clamp01(Pfinal > 0 ? 0.12 + 0.4 * Math.log10(1 + Pfinal * 3) + 0.25 * oceanTransport : 0)),
    tidallyLocked: locked, tectonics, waterInventoryKm: water, seismicity: r3(seismicity),
  };
  const bodySeed = hashString(`${universeSeed}|${inp.id}`) & 0x7fffffff;
  const body: BodyDescriptor = {
    id: inp.id, name: inp.name, kind: inp.kind, parentId: inp.parentId, class: 'barren',
    radiusKm: Math.round(radiusKm * 10) / 10, massEarth: r3(m), gravityG: r3(gravityG),
    orbit: {
      semiMajorAxisKm: inp.orbitKm,
      eccentricity: r3(inp.kind === 'moon' ? Math.abs(gauss(rng)) * 0.01 : clamp(Math.abs(gauss(rng)) * (giant ? 0.08 : 0.04), 0, 0.6)),
      inclinationDeg: inp.kind === 'moon' && inp.parent ? r3(Math.abs(inp.parent.rotation.axialTiltDeg) + nextRange(rng, 0, 1)) : r3(nextRange(rng, 0, 3)),
      ascendingNodeDeg: inp.kind === 'moon' && inp.parent ? (inp.parent.rotation.axisAzimuthDeg + 90) % 360 : r3(nextRange(rng, 0, 360)),
      argPeriapsisDeg: r3(nextRange(rng, 0, 360)), meanAnomalyDeg: r3(nextRange(rng, 0, 360)), periodYears: inp.periodYears,
    },
    rotation: { periodHours: r3(periodHours), axialTiltDeg: r3(tilt), axisAzimuthDeg: r3(nextRange(rng, 0, 360)) },
    atmosphere,
    surface: { meanTempC, waterCoverage: r3(waterCoverage), iceCoverage: 0, volcanism: r3(volcanism), magneticField, radiationMSvYr },
    resources: {},
    geophysics, life: 'none',
    recipe: emptyRecipe(bodySeed),
    rings: null, surfaceSource: 'procedural', seed: bodySeed, formedAt: star.formedAt + 5e7,
  };
  // Water and ice follow the climate bands: liquid where a band lies between freezing (−2 °C, salty
  // water) and boiling, ice where it is colder (spreading over land too; without air ice survives only
  // where it is very cold), nothing where it boils. Liquid and ice are disjoint shares (sum ≤ 1).
  // heatTransport does not depend on the result, so the views' climate model sees the same bands.
  if (!giant && !titanLike && potential > 0) {
    const c = climateModel(body, ctx);
    const boilC = boilingPointK(Pfinal) - ZERO_C;
    const iceBelowC = Pfinal >= 0.006 ? -2 : -80;
    let liquid = 0, frozen = 0;
    for (const b of c.bands) {
      if (liquidPossible && b.tempC >= -2 && b.tempC < boilC) liquid += b.share;
      else if (b.tempC < iceBelowC) frozen += b.share;
    }
    const ocean = r3(clamp01(potential * liquid));
    body.surface.waterCoverage = ocean;
    body.surface.iceCoverage = r3(Math.min(1 - ocean, frozen * clamp(potential * 1.3 + (water > 1 ? 0.1 : 0), 0, 1)));
  }
  body.recipe.oceanLiquid = titanLike && waterCoverage > 0 ? 'hydrocarbon' : body.surface.waterCoverage > 0 ? 'water' : 'none';

  // Life (ground truth) from the biosphere potential and the time it had.
  const climate = climateModel(body, ctx);
  const bp = biospherePotential(body, ctx, climate, age);
  // Phase 4 drew the life level from the main stream; those draws are kept (and ignored) so that the
  // rest of every system stays as it was. The level now comes from the body's life history (Phase 5).
  let oldLife: LifeLevel = 'none';
  if (!giant && bp > 0.2 && age > 1e9 && chance(rng, Math.min(0.95, bp * 1.2))) oldLife = bp > 0.45 && age > 2.5e9 && climate.liquidWater && chance(rng, 0.75) ? 'vegetation' : 'microbial';
  const o2Draw = oldLife === 'vegetation' && atmosphere ? nextRange(rng, 0.1, 0.3) : null;
  let life: LifeLevel = 'none';
  if (!giant) {
    const solvent: Solvent = climate.liquidWater ? 'water' : titanLike ? 'hydrocarbon' : hasSubsurfaceOcean(body) ? 'subsurface' : 'none';
    const habitableEnd = star.formedAt + star.lifetime * (solvent === 'subsurface' ? 1 : 0.85);
    const basis: LifeBasis = {
      bodyId: inp.id, formedAt: body.formedAt, habitableUntil: habitableEnd > 1e11 ? Infinity : habitableEnd,
      habitability: solvent === 'hydrocarbon' ? (Pfinal > 0.5 ? 0.3 : 0.15) : clamp01(bp / (0.3 + 0.7 * clamp01(age / 1e9))),
      solvent, oceanShare: body.surface.waterCoverage, iceShare: body.surface.iceCoverage,
      landShare: clamp01(1 - body.surface.waterCoverage - body.surface.iceCoverage),
      meanTempC, gravityG, pressureBar: Pfinal, radiationMSvYr, starTempK: star.temperatureK, tidallyLocked: locked,
    };
    const pre = preHistory(universeSeed, basis);
    registerLifeBasis(body, basis, pre);
    const nowStage = NOW_AGE < basis.habitableUntil ? preStageAt(pre, NOW_AGE) : 0;
    life = lifeLevelOf(basis, nowStage);
    // Living chemistry keeps the air out of equilibrium: oxygen from land plants, methane from microbes in open water.
    const lifeRng = seedRng(`${universeSeed}|air|${inp.id}`);
    if (atmosphere && life === 'vegetation') {
      const comp = { ...atmosphere.composition };
      comp.O2 = o2Draw ?? nextRange(lifeRng, 0.1, 0.3);
      comp.CO2 = Math.min(comp.CO2 ?? 0, 0.002);
      atmosphere.composition = normaliseComposition(comp);
    } else if (atmosphere && solvent === 'water' && nowStage >= 2) {
      atmosphere.composition = normaliseComposition({ ...atmosphere.composition, CH4: (atmosphere.composition.CH4 ?? 0) + nextRange(lifeRng, 1e-4, 1e-3) });
    }
  }
  body.life = life;
  body.class = classify(body, tS, climate.meanMoisture, runaway, titanLike, inp.envelope, rng);
  body.resources = resourcesOf(rng, body, inp, S, titanLike, age);
  fillRecipe(rng, body, star, tS, titanLike, inp);
  if (giant && chance(rng, gasGiant ? 0.4 : 0.3)) {
    body.rings = { innerRadiusKm: Math.round(radiusKm * nextRange(rng, 1.2, 1.6)), outerRadiusKm: Math.round(radiusKm * nextRange(rng, 1.8, 2.4)), opacity: r3(nextRange(rng, 0.1, 0.9)) };
  }
  finishRecipe(body, ctx);
  return { body, ctx };
}

function meanMolecularMass(comp: Partial<Record<Gas, number>>): number {
  const MU: Record<Gas, number> = { N2: 0.028, O2: 0.032, CO2: 0.044, CH4: 0.016, H2: 0.002, He: 0.004, Ar: 0.04, H2O: 0.018, SO2: 0.064, NH3: 0.017, Ne: 0.02, CO: 0.028, H2S: 0.034 };
  let mu = 0, sum = 0;
  for (const [g, f] of Object.entries(comp)) { mu += (f ?? 0) * MU[g as Gas]; sum += f ?? 0; }
  return sum > 0 ? mu / sum : 0.029;
}

function classify(b: BodyDescriptor, tS: number, moisture: number, runaway: boolean, titanLike: boolean, envelope: Envelope, rng: RngState): PlanetClass {
  if (envelope === 'gas') return 'gasGiant';
  if (envelope === 'ice') return 'iceGiant';
  const s = b.surface;
  const P = b.atmosphere?.pressureBar ?? 0;
  const tC = tS - ZERO_C;
  if (tS > 1000 || (P < 0.01 && tS > 750)) return 'lava';
  if (runaway || (P > 5 && tC > 80 && !b.atmosphere?.composition.O2)) return 'toxic';
  if (P > 5 && ((b.atmosphere?.composition.H2 ?? 0) > 0.2 || (b.atmosphere?.composition.NH3 ?? 0) > 0.001)) return 'toxic';
  if (s.iceCoverage >= 0.6 || (titanLike && tC < -100)) return 'ice';
  if (s.volcanism >= 0.6 && s.waterCoverage < 0.5 && tS < 750) return 'volcanic';
  if (P < 0.003) return s.iceCoverage > 0.3 ? 'ice' : 'barren';
  // Frozen beyond the tundra range: an icy world even if a warm spot keeps some sea open (eyeball worlds).
  if (tC <= -50 && s.iceCoverage > 0.3) return 'ice';
  if (s.waterCoverage > 0.9) return 'ocean';
  if (tC < 2 && tC > -50 && (s.waterCoverage > 0.05 || s.iceCoverage > 0.15) && P >= 0.05) return 'tundra';
  if (s.waterCoverage < 0.15) return 'desert';
  if (b.life === 'vegetation' && tC > 5 && moisture > 0.28 && s.waterCoverage < 0.85 && chance(rng, 0.75)) return 'forest';
  return 'terran';
}

function resourcesOf(rng: RngState, b: BodyDescriptor, inp: BodyInput, S: number, titanLike: boolean, age: number): Partial<Record<ResourceKind, number>> {
  const u = (lo: number, hi: number) => nextRange(rng, lo, hi);
  const out: Partial<Record<ResourceKind, number>> = {};
  const set = (k: ResourceKind, v: number) => { const x = r3(clamp01(v)); if (x >= 0.01) out[k] = x; };
  if (b.class === 'gasGiant' || b.class === 'iceGiant') {
    set('volatiles', 1);
    set('helium3', u(0.6, 1));
    if (b.class === 'iceGiant') set('water', u(0.6, 0.9));
    return out;
  }
  const P = b.atmosphere?.pressureBar ?? 0;
  const W = b.geophysics.waterInventoryKm;
  const inner = inp.icy ? 0 : 1;
  set('metals', (inp.icy ? 0.2 : 0.35) + 0.35 * inner * u(0.3, 1) + (b.class === 'barren' ? 0.1 : 0));
  set('rareElements', 0.15 + 0.3 * u(0, 1) * (1 + 0.5 * clamp(Math.log10(Math.max(b.massEarth, 0.01)) + 1, 0, 2) / 2));
  set('silicates', inp.icy ? u(0.2, 0.45) : u(0.6, 0.9));
  set('fissiles', (0.15 + 0.3 * u(0, 1)) * Math.exp(-age / 1.5e10) * (b.geophysics.tectonics === 'plate' || b.geophysics.tectonics === 'stagnantLid' ? 1.3 : 0.8) * (inp.icy ? 0.3 : 1));
  set('water', W > 0.5 ? 0.6 + 0.4 * Math.min(1, W / 3) : W * 1.2 + b.surface.iceCoverage * 0.5);
  set('volatiles', (P > 0 ? 0.2 + 0.2 * Math.log10(P + 1) : 0) + b.surface.iceCoverage * 0.35 + (inp.icy ? 0.2 : 0));
  if (titanLike) { set('hydrocarbons', u(0.8, 1)); set('organics', u(0.2, 0.4)); }
  else if (b.life !== 'none' && age > 2e9) set('hydrocarbons', u(0.3, 0.8));
  if (b.life === 'vegetation') set('organics', u(0.8, 1));
  else if (b.life === 'microbial') set('organics', u(0.2, 0.4));
  if (P < 0.001 && S > 0.3) set('helium3', u(0.2, 0.6));
  if (chance(rng, 0.02)) set('exotics', u(0.1, 0.6));
  return out;
}

function emptyRecipe(seed: number): SurfaceRecipe {
  return {
    seed, form: 'solid',
    terrain: { continentFrequency: 2, continentReliefKm: 2, mountainReliefKm: 3, roughness: 0.5, craterDensity: 0, erosion: 0, maria: 0 },
    cover: { ocean: 0, ice: 0, vegetation: 0, desert: 0, lava: 0 },
    oceanLiquid: 'none', mineralogy: { silicate: 1 }, vegetationPigment: 0,
    clouds: { regime: 'none', material: 'water', cover: 0 }, haze: 0, bands: null, glow: 0,
  };
}

function fillRecipe(rng: RngState, b: BodyDescriptor, star: StarDescriptor, tS: number, titanLike: boolean, inp: BodyInput): void {
  const u = (lo: number, hi: number) => nextRange(rng, lo, hi);
  const r = b.recipe;
  const P = b.atmosphere?.pressureBar ?? 0;
  const g = Math.max(0.05, b.gravityG);
  const cls = b.class;
  const giant = cls === 'gasGiant' || cls === 'iceGiant';
  const plate = b.geophysics.tectonics === 'plate';
  const comp = b.atmosphere?.composition ?? {};
  // A closed deck needs a condensate: sulfuric acid (SO₂) or ammonia / methane in reducing air.
  const condensing = (comp.SO2 ?? 0) * P > 1e-4 || (comp.H2 ?? 0) > 0.2;
  r.form = giant || (cls === 'toxic' && condensing) || (titanLike && P > 1) ? 'deck' : 'solid';
  const age = Math.max(0, 13.787e9 - star.formedAt);
  r.terrain = {
    continentFrequency: r3(plate ? u(2, 6) : u(1, 3)),
    continentReliefKm: r3((cls === 'ocean' ? 1 : plate ? 4 : 2) * u(0.6, 1.4) / Math.sqrt(g)),
    mountainReliefKm: r3(5 / Math.pow(g, 0.8) * u(0.6, 1.6) * (b.geophysics.tectonics === 'stagnantLid' ? 1.5 : 1)),
    roughness: r3(u(0.3, 0.9)),
    craterDensity: r3(P < 0.001 ? clamp01(0.4 + age / 1e10 + (1 - b.surface.volcanism) * 0.3 - (b.surface.iceCoverage > 0.8 && b.geophysics.tectonics === 'tidal' ? 0.6 : 0))
      : P < 0.05 ? u(0.3, 0.5) : b.surface.waterCoverage > 0.5 ? 0.01 : b.surface.volcanism > 0.5 ? 0.05 : u(0.03, 0.15)),
    erosion: r3(P > 0.05 ? clamp01(0.2 + b.surface.waterCoverage * 0.8 + 0.2 * Math.log10(P + 1)) : P > 0.001 ? 0.25 : 0.02),
    maria: r3(P < 0.001 && !inp.icy && b.massEarth > 0.005 ? u(0, 0.25) : 0),
  };
  const min: Partial<Record<Mineral, number>> = {};
  const add = (k: Mineral, v: number) => { min[k] = r3((min[k] ?? 0) + v); };
  switch (cls) {
    case 'ice': add('waterIce', 0.7); if (tS < 120) add('tholin', u(0.05, 0.25)); add('carbon', u(0, 0.2)); if (b.geophysics.tectonics === 'tidal') add('salt', 0.1); break;
    case 'barren': add('basalt', 0.4); add('anorthosite', u(0.1, 0.4)); if (inp.a < 0.5) add('carbon', u(0, 0.25)); add('ironOxide', u(0, 0.1)); break;
    case 'desert': add('ironOxide', u(0.2, 0.7)); add('silicate', 0.3); add('basalt', 0.2); if (b.geophysics.waterInventoryKm > 0.005) add('salt', 0.05); break;
    case 'volcanic': if (tS < 300) add('sulfur', u(0.4, 0.6)); add('basalt', 0.4); add('silicate', 0.1); break;
    case 'lava': add('basalt', 0.8); add('silicate', 0.2); break;
    case 'toxic': add('basalt', 0.7); add('silicate', 0.3); break;
    default: add('silicate', 0.5); add('basalt', 0.3); add('ironOxide', 0.1); add('salt', 0.03); if (cls === 'tundra') add('waterIce', 0.1);
  }
  if (!giant && chance(rng, 0.08)) add('carbon', 0.4);
  r.mineralogy = giant ? {} : min;
  r.vegetationPigment = r3(clamp01((5600 - star.temperatureK) / 2800));
  let regime: CloudRegime = 'none', material: CloudMaterial = 'water';
  if (giant) { regime = 'banded'; material = tS > 700 ? 'silicate' : cls === 'iceGiant' ? 'methane' : tS > 250 ? 'water' : 'ammonia'; }
  else if (P < 0.0005) regime = 'none';
  else if (cls === 'toxic' && !condensing) { regime = 'sparse'; material = tS > 900 ? 'silicate' : 'dust'; }
  else if (cls === 'toxic') { regime = 'overcast'; material = (comp.SO2 ?? 0) > 0 ? 'sulfuricAcid' : 'ammonia'; }
  else if (titanLike) { regime = 'sparse'; material = 'methane'; }
  else if (P < 0.05) { regime = 'sparse'; material = b.surface.waterCoverage < 0.05 ? 'dust' : 'water'; }
  else if (tS > 900) { regime = 'overcast'; material = 'silicate'; }
  else if (b.surface.waterCoverage > 0 || b.surface.iceCoverage > 0.1) regime = 'cells';
  else { regime = 'sparse'; material = 'dust'; }
  r.clouds = { regime, material, cover: 0 };
  r.haze = r3(titanLike ? u(0.8, 1) : cls === 'toxic' ? ((comp.SO2 ?? 0) > 0.002 ? u(0.6, 0.9) : condensing ? u(0.3, 0.6) : u(0.4, 0.7)) : cls === 'desert' && P > 0.001 ? u(0.15, 0.35) : giant ? u(0.1, 0.5) : P > 0.001 ? 0.05 : 0);
  if (giant) {
    let style: BandStyle;
    if (cls === 'gasGiant') style = tS > 900 ? 'hot' : tS > 250 ? 'muted' : b.massEarth > 200 && tS > 90 ? 'jovian' : 'saturnine';
    else style = chance(rng, 0.4) ? 'uranian' : 'neptunian';
    const contrast: Record<BandStyle, [number, number]> = { jovian: [0.5, 0.8], saturnine: [0.2, 0.4], hot: [0.3, 0.6], muted: [0.1, 0.3], uranian: [0.05, 0.15], neptunian: [0.25, 0.45] };
    r.bands = {
      style, count: Math.round(cls === 'gasGiant' ? u(5, 9) : u(2, 5)), contrast: r3(u(...contrast[style])),
      turbulence: r3(u(0.1, 0.8)), storms: r3(u(0.05, 0.7)), greatSpot: chance(rng, 0.35),
    };
  }
  r.glow = r3(tS > 973 ? clamp01((tS - 973) / 800) : cls === 'volcanic' ? u(0.05, 0.15) : 0);
}

/* ------------------------------------------------------------------ systems */

/** Generate the system of a star. Deterministic for (universe seed, spec). */
export function generateSystem(universeSeed: string, spec: StarSpec): SystemDescriptor {
  const rng = seedRng(`${universeSeed}|system|${spec.id}`);
  const star = starDescriptor(spec);
  const protos = formPlanets(rng, spec);
  const bodies: BodyDescriptor[] = [];
  protos.forEach((p, i) => {
    const letter = LETTERS[i];
    const id = `${spec.id}:${letter}`;
    // Keep the host's component letter ("Sirius A b", not "Sirius b", which reads as the real Sirius B).
    const name = `${spec.name} ${letter}`;
    const periodYears = r3(Math.sqrt((p.a ** 3) / spec.massSolar));
    const planet = buildBody(rng, universeSeed, spec, star, {
      id, name, kind: 'planet', parentId: star.id, mass: p.mass, envelope: p.envelope, icy: p.icy, hot: p.hot,
      a: p.a, orbitKm: Math.round(p.a * KM_PER_AU), periodYears, parent: null, parentRadii: 0, tidalHeat: 0,
    }).body;
    bodies.push(planet);
    // Moons.
    const giant = p.envelope !== 'none';
    const count = giant ? Math.floor(nextRange(rng, p.envelope === 'gas' ? 2 : 1, p.envelope === 'gas' ? 5.99 : 3.99))
      : p.mass > 0.5 && chance(rng, 0.15) ? 1 : 0;
    let dR = giant ? nextRange(rng, 4.5, 8) : nextRange(rng, 30, 60);
    const resonant = giant && chance(rng, 0.5);
    for (let k = 0; k < count && !p.hot; k++) {
      const mm = clamp(giant ? p.mass * Math.pow(10, nextRange(rng, -5.3, -3.9)) : p.mass * nextRange(rng, 0.005, 0.02), 1e-4, 0.08);
      const orbitKm = Math.round(dR * planet.radiusKm);
      const parentMassSolar = p.mass / 333_000;
      const periodY = r3(Math.sqrt(((orbitKm / KM_PER_AU) ** 3) / parentMassSolar));
      const tidalHeat = resonant && k < 3 ? clamp01((p.mass / 318) * Math.pow(5.9 / dR, 5) * nextRange(rng, 0.5, 1.5)) : 0;
      const moon = buildBody(rng, universeSeed, spec, star, {
        id: `${id}:${k + 1}`, name: `${name} ${ROMAN[k]}`, kind: 'moon', parentId: id, mass: mm, envelope: 'none',
        icy: p.icy, hot: false, a: p.a, orbitKm, periodYears: periodY, parent: planet, parentRadii: dR, tidalHeat,
      }).body;
      bodies.push(moon);
      dR *= resonant ? 1.59 : nextRange(rng, 1.4, 2.2);
    }
  });
  return {
    id: spec.id,
    name: spec.name,
    galaxyId: 'milkyway',
    positionLy: spec.positionLy,
    star,
    bodies,
    origin: { star: spec.origin, bodies: 'procedural' },
  };
}

/* ------------------------------------------------------------------ procedural stars */

/** Spectral class string from temperature (main sequence). */
export function spectralFromTemp(t: number): string {
  const classes: [string, number, number][] = [['A', 7500, 10000], ['F', 6000, 7500], ['G', 5200, 6000], ['K', 3900, 5200], ['M', 2400, 3900]];
  for (const [c, lo, hi] of classes) if (t >= lo) return `${c}${Math.min(9, Math.max(0, Math.round(((hi - t) / (hi - lo)) * 10)))}V`;
  return 'M9V';
}

/** Procedural stars lie in a shell around Sol between these radii (ly): the stellar neighbourhood of Phase 7. */
export const NEIGHBOURHOOD_MIN_LY = 10;
export const NEIGHBOURHOOD_RADIUS_LY = 200;

/**
 * A procedural star (id `gx-<index>`) of the stellar neighbourhood: uniformly distributed in volume between
 * NEIGHBOURHOOD_MIN_LY and NEIGHBOURHOOD_RADIUS_LY of Sol (the disc's scale height, ~1,000 ly, is far larger, so the
 * distribution is isotropic), drawn from a mass function dominated by red dwarfs. Deterministic for (universe seed, index).
 * The star's properties use the same draws as before Phase 7 (the planets of a `gx-<n>` system did not change); its place
 * comes from a separate stream.
 */
export function proceduralStarSpec(universeSeed: string, index: number, solPositionLy: [number, number, number]): StarSpec {
  const rng = seedRng(`${universeSeed}|star|${index}`);
  const kind = pickWeighted(rng, [0.73, 0.13, 0.075, 0.03, 0.01]);
  const ranges: [number, number][] = [[0.08, 0.55], [0.55, 0.85], [0.85, 1.1], [1.1, 1.5], [1.5, 2.4]];
  const mass = nextRange(rng, ...ranges[kind]);
  const lum = mass > 0.43 ? Math.pow(mass, 4) : 0.23 * Math.pow(mass, 2.3);
  const radius = Math.pow(mass, 0.8);
  const temp = Math.round(5772 * Math.pow(lum / (radius * radius), 0.25));
  const lifetimeGyr = 10 * Math.pow(mass, -2.5);
  const ageGyr = nextRange(rng, 0.2, Math.min(lifetimeGyr * 0.9, 12));
  // The pre-Phase-7 placement draws (kept so that the metallicity and outer-orbit draws below stay the same).
  nextFloat(rng); nextFloat(rng); nextFloat(rng);
  const pos = neighbourhoodPosition(universeSeed, index, solPositionLy);
  const dx = pos[0] - solPositionLy[0], dy = pos[1] - solPositionLy[1], dz = pos[2] - solPositionLy[2];
  return {
    id: `gx-${index}`, name: `GX-${String(index).padStart(4, '0')}`, spectralClass: spectralFromTemp(temp),
    distanceLy: Math.sqrt(dx * dx + dy * dy + dz * dz), positionLy: pos,
    massSolar: r3(mass), luminositySolar: r3(lum), radiusSolar: r3(radius), temperatureK: temp,
    ageYears: ageGyr * 1e9, metallicity: clamp(gauss(rng) * 0.2, -0.8, 0.5), maxOrbitAu: chance(rng, 0.3) ? nextRange(rng, 1, 20) : 1e9, origin: 'procedural',
  };
}

/** Galactic-frame position of procedural star `index` (uniform in volume in the neighbourhood shell). */
export function neighbourhoodPosition(universeSeed: string, index: number, solPositionLy: [number, number, number]): [number, number, number] {
  // Three hashed uniforms (no generator state: thousands of these are computed per seed).
  const base = placeBase(universeSeed);
  const u = (k: number) => mixSeed(base, index * 3 + k) / 4294967296;
  const r0 = NEIGHBOURHOOD_MIN_LY ** 3, r1 = NEIGHBOURHOOD_RADIUS_LY ** 3;
  const dist = Math.cbrt(r0 + (r1 - r0) * u(0));
  const th = 2 * Math.PI * u(1), z = 2 * u(2) - 1, rr = Math.sqrt(1 - z * z);
  const r = (x: number) => Math.round(x * 1000) / 1000;
  return [r(solPositionLy[0] + dist * rr * Math.cos(th)), r(solPositionLy[1] + dist * z), r(solPositionLy[2] + dist * rr * Math.sin(th))];
}

let PLACE_SEED = '';
let PLACE_BASE = 0;
function placeBase(seed: string): number {
  if (seed !== PLACE_SEED) { PLACE_SEED = seed; PLACE_BASE = hashString(`${seed}|place`); }
  return PLACE_BASE;
}

/** Temperature and age of procedural star `index` (the first draws of `proceduralStarSpec`, without its place). */
export function proceduralStarBasics(universeSeed: string, index: number): { temperatureK: number; ageYears: number } {
  const rng = seedRng(`${universeSeed}|star|${index}`);
  const kind = pickWeighted(rng, [0.73, 0.13, 0.075, 0.03, 0.01]);
  const ranges: [number, number][] = [[0.08, 0.55], [0.55, 0.85], [0.85, 1.1], [1.1, 1.5], [1.5, 2.4]];
  const mass = nextRange(rng, ...ranges[kind]);
  const lum = mass > 0.43 ? Math.pow(mass, 4) : 0.23 * Math.pow(mass, 2.3);
  const radius = Math.pow(mass, 0.8);
  const temp = Math.round(5772 * Math.pow(lum / (radius * radius), 0.25));
  const lifetimeGyr = 10 * Math.pow(mass, -2.5);
  return { temperatureK: temp, ageYears: nextRange(rng, 0.2, Math.min(lifetimeGyr * 0.9, 12)) * 1e9 };
}
