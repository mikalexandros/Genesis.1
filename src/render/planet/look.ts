/**
 * Everything the renderer decides about a body's appearance, derived from its descriptor:
 * atmosphere optics, cloud deck, surface shading constants, rings and the procedural bake recipe.
 *
 * Physical values drive the result (pressure, composition, gravity, temperature, water / ice
 * coverage, seed). Solar System bodies get small hand-tuned presets on top so they are recognisable.
 * Phase 4 extends this file (more classes, richer recipes) without touching the shaders' contracts.
 */
import type { BodyDescriptor, Gas, KnowledgeLevel, PlanetClass, StarDescriptor } from '@/sim/types';
import {
  GAS_STYLE, SOLID_STYLE, cloudColor, cloudsFromRecipe, gasRecipeFromDescriptor, hash01, mixRGB, solidRecipeFromDescriptor, tuneSurface,
} from './recipeLook';

export { GAS_STYLE, SOLID_STYLE };

export type RGB = [number, number, number];

/* ------------------------------------------------------------------ atmosphere */

export interface AtmosphereLook {
  /** Scattering / extinction coefficients per planet radius at the surface (RGB). */
  betaR: RGB;
  betaM: RGB;
  betaMExt: RGB;
  betaA: RGB;
  /** Mie scattering / extinction added at BodyVisualState.haze = 1 (brown smog). */
  hazeM: RGB;
  hazeMExt: RGB;
  /** Scale heights and shell top, in planet radii (visually exaggerated). */
  hR: number;
  hM: number;
  top: number;
  mieG: number;
  /** Ambient sky light on the sun-lit ground, as a fraction of direct sunlight (RGB). */
  skyColor: RGB;
  scatterGain: number;
}

/** Rayleigh cross-section relative to N2 (refractivity squared). */
const RAYLEIGH_REL: Record<Gas, number> = {
  N2: 1, O2: 0.86, Ar: 0.89, CO2: 2.6, H2: 0.23, He: 0.014, CH4: 2.3, H2O: 0.7, SO2: 5, NH3: 1.7, Ne: 0.05, CO: 1.29, H2S: 4.5,
};
/** Vertical Rayleigh optical depth of Earth's atmosphere at ~680 / 550 / 440 nm. */
const TAU_R_EARTH: RGB = [0.046, 0.108, 0.265];
/** How much taller than reality the visible atmosphere is drawn. */
const SCALE_HEIGHT_EXAGGERATION = 4.0;

function isDeckClass(c: PlanetClass): boolean {
  return c === 'gasGiant' || c === 'iceGiant' || c === 'toxic';
}

/** Solar System bodies with hand-tuned looks; every other body is drawn from its SurfaceRecipe. */
const PRESET_IDS = new Set([
  'sol:mercury', 'sol:venus', 'sol:earth', 'sol:earth:moon', 'sol:mars', 'sol:jupiter', 'sol:saturn', 'sol:uranus', 'sol:neptune',
]);
export function hasPreset(body: BodyDescriptor): boolean {
  return PRESET_IDS.has(body.id);
}
/** Only a cloud deck is visible (giants, Venus-like worlds). */
export function isDeck(body: BodyDescriptor): boolean {
  if (hasPreset(body) || !body.recipe) return isDeckClass(body.class);
  return body.recipe.form === 'deck';
}

function mul(c: RGB, k: number): RGB {
  return [c[0] * k, c[1] * k, c[2] * k];
}

export function deriveAtmosphere(body: BodyDescriptor): AtmosphereLook | null {
  const atm = body.atmosphere;
  if (!atm || atm.pressureBar < 5e-4) return null;

  // Bodies whose visible "surface" is a cloud deck only show the gas above that deck.
  const deck = isDeck(body);
  const pEff = body.class === 'gasGiant' ? 0.55 : body.class === 'iceGiant' ? 2.4 : deck ? 0.1 : atm.pressureBar;
  let rel = 0;
  let total = 0;
  for (const g of Object.keys(atm.composition) as Gas[]) {
    const f = atm.composition[g] ?? 0;
    rel += f * RAYLEIGH_REL[g];
    total += f;
  }
  rel = total > 0 ? rel / total : 1;
  const column = (pEff / 1.013 / Math.max(body.gravityG, 0.05)) * rel;
  // Thick atmospheres saturate visually; keep the optical depth in a range the shell can show.
  const k = Math.min(column, 2.2 / (1 + 0.15 * column)) * 1.15;
  const tauR = mul(TAU_R_EARTH, k);

  let tauM = 0.04 * Math.sqrt(Math.min(pEff, 2));
  let tintM: RGB = [1, 1, 1];
  let extM: RGB = [1.1, 1.1, 1.1];
  let g = 0.76;
  let hMRatio = 0.42;
  switch (deck && body.class !== 'gasGiant' && body.class !== 'iceGiant' ? 'toxic' : body.class) {
    case 'desert':
      // Suspended dust dominates thin, dry atmospheres (butterscotch sky, blue-absorbing). Procedural
      // deserts carry their dust in the recipe's haze instead.
      tauM = hasPreset(body) ? 0.15 * Math.min(Math.pow(atm.pressureBar / 0.006, 0.35), 2.5) : 0.03 * Math.sqrt(Math.min(pEff, 2));
      tintM = [1.0, 0.74, 0.5];
      extM = [1.05, 0.95, 0.92];
      g = 0.7;
      hMRatio = 0.85;
      break;
    case 'toxic':
      tauM = 0.38;
      // Sulphuric-acid haze: yellowish (its multiple-scattering glow keeps the limb from going blue).
      tintM = [1.0, 0.9, 0.66];
      extM = [1.03, 1.0, 0.96];
      g = 0.68;
      hMRatio = 0.7;
      break;
    case 'gasGiant':
      tauM = 0.07;
      tintM = [1.0, 0.95, 0.86];
      g = 0.62;
      hMRatio = 0.6;
      break;
    case 'iceGiant':
      tauM = 0.05;
      g = 0.62;
      hMRatio = 0.6;
      break;
    case 'lava':
    case 'volcanic':
      tauM = body.class === 'volcanic' ? 0.03 : 0.35;
      tintM = [0.55, 0.45, 0.38];
      extM = [1.0, 1.0, 1.0];
      g = 0.65;
      hMRatio = 0.6;
      break;
    case 'ice':
    case 'barren':
    case 'tundra':
      tauM = 0.015 * Math.sqrt(Math.min(pEff, 2));
      break;
    default:
      break;
  }

  // Recipe haze (procedural bodies): photochemical (tholin, orange), dust (butterscotch), sulfur (yellow).
  if (!hasPreset(body) && body.recipe && !deck) {
    const hz = Math.min(Math.max(Number.isFinite(body.recipe.haze) ? body.recipe.haze : 0, 0), 1);
    if (hz > 0.01) {
      const c = atm.composition;
      const tint: RGB = (c.CH4 ?? 0) > 0.005 ? [1.0, 0.62, 0.3]
        : (c.SO2 ?? 0) + (c.H2S ?? 0) > 0.001 ? [1.0, 0.9, 0.58]
        : body.recipe.clouds.material === 'dust' || body.class === 'desert' ? [1.0, 0.74, 0.5]
        : [0.95, 0.93, 0.9];
      const add = 0.5 * hz * Math.sqrt(Math.min(atm.pressureBar, 4) + 0.05);
      tintM = mixRGB(tintM, tint, Math.min(1, add / (tauM + add)));
      tauM += add;
      hMRatio = Math.max(hMRatio, 0.7);
    }
  }

  // Absorbers that follow the gas profile: ozone (from O2) deepens the blue of twilight,
  // methane removes red (the cyan / azure of ice giants).
  const fO2 = (atm.composition.O2 ?? 0) / (total || 1);
  const fCH4 = (atm.composition.CH4 ?? 0) / (total || 1);
  const pAbs = Math.min(pEff, 2.5) / Math.max(body.gravityG, 0.05);
  const tauA: RGB = [
    (fO2 / 0.21) * 0.011 * pAbs + (fCH4 / 0.02) * 0.2 * pAbs,
    (fO2 / 0.21) * 0.032 * pAbs + (fCH4 / 0.02) * 0.035 * pAbs,
    (fO2 / 0.21) * 0.002 * pAbs + (fCH4 / 0.02) * 0.003 * pAbs,
  ];

  // Tenuous atmospheres (Mars) would otherwise draw a tall, dim dust shell that reads as a grey halo.
  const thin = atm.pressureBar < 0.05 ? 0.5 : 1;
  const hR = Math.min(Math.max((atm.scaleHeightKm / body.radiusKm) * SCALE_HEIGHT_EXAGGERATION * thin, 0.0024), 0.012);
  const hM = hR * hMRatio;
  const top = 1 + hR * 9;

  const sky: RGB = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    sky[i] = 0.55 * (1 - Math.exp(-1.6 * (tauR[i]! + tauM * tintM[i]! * 0.5)));
  }

  const hazeTau = 0.5;
  return {
    betaR: mul(tauR, 1 / hR),
    betaM: mul(tintM, tauM / hM),
    betaMExt: mul(extM, tauM / hM),
    betaA: mul(tauA, 1 / hR),
    hazeM: mul([0.92, 0.74, 0.50], hazeTau / hM),
    hazeMExt: mul([1.0, 1.02, 1.08], hazeTau / hM),
    hR,
    hM,
    top,
    mieG: g,
    skyColor: sky,
    scatterGain: 1.0,
  };
}

/* ------------------------------------------------------------------ clouds */

export interface CloudLook {
  seed: number;
  /** Coverage-field threshold at cloudiness = 1 (lower = more cloud). */
  threshold: number;
  softness: number;
  /** Shell altitude in planet radii. */
  altitude: number;
  opacity: number;
  /** Strength of the runtime edge breakup. */
  detail: number;
  color: RGB;
  /** Zonal drift, radians per second of visual time. */
  driftRate: number;
  /** Bake parameters (0..1). */
  cyclones: number;
  zonal: number;
  streak: number;
}

export function deriveClouds(body: BodyDescriptor): CloudLook | null {
  const atm = body.atmosphere;
  if (!atm || isDeck(body) || (hasPreset(body) && body.class === 'barren')) return null;
  const altitude = Math.min(Math.max((atm.scaleHeightKm / body.radiusKm) * SCALE_HEIGHT_EXAGGERATION * 1.1, 0.003), 0.012);
  const base: CloudLook = {
    seed: (body.seed * 2654435761) >>> 0,
    threshold: 0.7,
    softness: 0.12,
    altitude,
    opacity: 0.9,
    detail: 0.55,
    color: [0.93, 0.94, 0.96],
    driftRate: 0.0035,
    cyclones: 1,
    zonal: 1,
    streak: 0,
  };
  if (!hasPreset(body) && body.recipe) return cloudsFromRecipe(body, base);
  switch (body.class) {
    case 'terran':
    case 'forest':
      return base;
    case 'ocean':
      return { ...base, threshold: 0.54 };
    case 'desert':
      // Thin, dry air: rare wind-sheared ice hazes.
      if (atm.pressureBar < 0.002) return null;
      return { ...base, threshold: 1.02 - 0.1 * Math.min(atm.pressureBar, 1), softness: 0.2, opacity: 0.5, streak: 0.8, cyclones: 0.3, zonal: 0.5, color: [0.86, 0.82, 0.78] };
    case 'ice':
      return { ...base, threshold: 0.78, opacity: 0.8, streak: 0.4 };
    case 'lava':
      return { ...base, threshold: 0.7, opacity: 0.9, color: [0.2, 0.17, 0.16], cyclones: 0.4, zonal: 0.3 };
    default:
      return null;
  }
}

/* ------------------------------------------------------------------ rings */

export type RingStyle = 'saturn' | 'narrow' | 'generic';

export interface RingLook {
  /** Radii in planet radii. */
  inner: number;
  outer: number;
  /** Optical depth where the profile texture's alpha is 1. */
  tauMax: number;
  brightness: number;
  style: RingStyle;
  seed: number;
  color: RGB;
}

export function deriveRings(body: BodyDescriptor): RingLook | null {
  const r = body.rings;
  if (!r || r.opacity <= 0 || r.outerRadiusKm <= r.innerRadiusKm) return null;
  const narrow = r.opacity < 0.25;
  return {
    inner: r.innerRadiusKm / body.radiusKm,
    outer: r.outerRadiusKm / body.radiusKm,
    tauMax: narrow ? 6 * r.opacity : 4 * Math.pow(r.opacity, 1.5),
    brightness: narrow ? 0.35 : 1.25,
    style: body.id === 'sol:saturn' ? 'saturn' : narrow ? 'narrow' : 'generic',
    seed: (body.seed * 40503 + 17) >>> 0,
    color: hasPreset(body) ? (narrow ? [0.42, 0.42, 0.44] : [0.95, 0.88, 0.76]) : ringColor(body, narrow),
  };
}

/** Procedural rings: water ice beyond the frost line is bright; warmer rings are dusty rock. */
function ringColor(body: BodyDescriptor, narrow: boolean): RGB {
  const icy = Math.min(Math.max((-90 - body.surface.meanTempC) / 80, 0), 1);
  const h = hash01(body.seed >>> 0, 77);
  const rock = mixRGB([0.46, 0.40, 0.35], [0.55, 0.50, 0.46], h);
  const ice = mixRGB([0.95, 0.89, 0.78], [0.88, 0.90, 0.92], h);
  const c = mixRGB(rock, ice, icy);
  return narrow ? mixRGB(c, [0.42, 0.42, 0.44], 0.6) : c;
}

/* ------------------------------------------------------------------ surface shading constants */

export interface SurfaceLook {
  /** Cloud-deck body: colour map only (gas / ice giants, toxic worlds). */
  gas: boolean;
  oceanShallow: RGB;
  oceanMid: RGB;
  oceanDeep: RGB;
  snow: RGB;
  seaIce: RGB;
  /** Bare ground the vegetation gives way to (dark rock .. pale sand). */
  bareA: RGB;
  bareB: RGB;
  /** Baked emissive mask colour (city lights), HDR. */
  emissive: RGB;
  lava: RGB;
  /** Normal-map strength multiplier. */
  relief: number;
  /** 0 = Lambert, 1 = Lommel-Seeliger (airless regolith: flat-looking full disc). */
  lunar: number;
  /** GGX alpha of the open ocean. */
  oceanAlpha: number;
  /** Fraction of the albedo that stays visible on the night side. */
  nightAmbient: number;
  /** 1 if liquid seas exist, 0 otherwise. */
  ocean: number;
  /** 1 if the ice / snow margin field is used. */
  ice: number;
  /** Extra temperature sensitivity toward the poles. */
  polarGain: number;
  /** Limb darkening of cloud-deck bodies (0..1). */
  limbDarkening: number;
  detailFreq: number;
  coastBreakKm: number;
  iceBreakC: number;
  detailNormal: number;
  /** Baseline thermal glow: x lava-field threshold (> 1 = none), y emissive strength (0 = none). */
  glow: [number, number];
  /**
   * Phase 5. Native life on a procedural world (0 = none): strength of microbial blooms in shallow seas
   * and mats on wet lowlands, tinted `bloomColor` (from the photosynthetic pigment).
   */
  bloom: number;
  bloomColor: RGB;
  /**
   * Phase 5. Procedural solid worlds bake a settlement-potential mask into map B's emissive channel
   * (coasts, lowland valleys, flat temperate ground) so alien city lights / ruins have a place to be.
   */
  settlements: boolean;
}

function deriveSurface(body: BodyDescriptor, star?: StarDescriptor): SurfaceLook {
  const airless = !body.atmosphere || body.atmosphere.pressureBar < 5e-4;
  const deck = isDeck(body);
  const hasSea = body.surface.waterCoverage > 0.01 && !deck;
  const look: SurfaceLook = {
    gas: deck,
    oceanShallow: [0.05, 0.31, 0.34],
    oceanMid: [0.012, 0.085, 0.22],
    oceanDeep: [0.004, 0.022, 0.085],
    snow: [0.86, 0.88, 0.91],
    seaIce: [0.74, 0.80, 0.86],
    bareA: [0.20, 0.16, 0.125],
    bareB: [0.44, 0.35, 0.25],
    emissive: [2.6, 1.75, 0.82],
    lava: [5.0, 1.15, 0.16],
    relief: 1,
    lunar: airless ? 0.8 : 0,
    oceanAlpha: 0.2,
    nightAmbient: 0.0035,
    ocean: hasSea ? 1 : 0,
    ice: 1,
    polarGain: 1.4,
    limbDarkening: 0.6,
    detailFreq: 120,
    coastBreakKm: 0.03,
    iceBreakC: 2.2,
    detailNormal: 0.3,
    glow: [2, 0],
    bloom: 0,
    bloomColor: [0, 0, 0],
    settlements: false,
  };
  if (!hasPreset(body) && body.recipe) {
    if (deck) {
      const g = Math.min(Math.max(body.recipe.glow || 0, 0), 1);
      if (g > 0.001) {
        look.glow = [0, g];
        look.lava = [2.2, 0.42, 0.08];
      }
      // Hazy decks (no limb darkening contrast) vs. clear giants.
      look.limbDarkening = body.class === 'gasGiant' || body.class === 'iceGiant' ? 0.6 : 0.35;
    } else {
      tuneSurface(body, look, star);
    }
    return look;
  }
  if (body.class === 'ice') {
    look.snow = [0.84, 0.89, 0.95];
    look.oceanShallow = [0.2, 0.42, 0.5];
  }
  if (body.class === 'lava') look.ice = 0;
  return look;
}

/* ------------------------------------------------------------------ procedural recipes (see glsl/bakeProcedural.ts) */


export interface SolidRecipe {
  kind: 'solid';
  style: number;
  seed: number;
  /** Large-scale relief: base frequency (cycles per radius) and amplitude in km. */
  continentFreq: number;
  continentAmpKm: number;
  mountainAmpKm: number;
  warp: number;
  /** Height (km) of the datum above the mean terrain: positive floods more of the surface. */
  seaLevelKm: number;
  /** 0..1 */
  craterDensity: number;
  craterDepthKm: number;
  /** 0..1 share of dark basaltic plains (lunar maria / Martian dark regions). */
  mariaAmount: number;
  /** |sin(latitude)|^2.5 at the baseline ice edge; > 1 means no ice at all. */
  iceEdge: number;
  /** Equator-to-pole temperature contrast (deg C) and lapse rate (deg C / km). */
  tempGradient: number;
  lapse: number;
  colorLow: RGB;
  colorMid: RGB;
  colorHigh: RGB;
  colorAlt: RGB;
  colorVegA: RGB;
  colorVegB: RGB;
  /** 0..1 strength of the vegetation cover the body can carry. */
  vegAmount: number;
  /** Sol-specific landmarks: 1 = Mars (Tharsis, Valles Marineris, Hellas), 2 = Moon (near-side maria). */
  landmarks: number;
  /** Slope exaggeration used when deriving normals. */
  reliefExaggeration: number;
  /** Bright accent colour (salt pans, pyroclastic deposits, frost). */
  colorExtra: RGB;
  /** x vegetated share of land, y desert share of land, z lava cover, w erosion (0..1). */
  cover: [number, number, number, number];
  /** x moisture bias, y equator temperature (C), z dune amount, w tidally locked (0/1). */
  biome: [number, number, number, number];
  /** x shield volcanoes, y volcano height (km), z rifts, w rift depth (km). */
  features: [number, number, number, number];
}

export interface GasRecipe {
  kind: 'gas';
  style: number;
  seed: number;
  /** Palette: zone (bright), belt (dark), deep belt, accent, polar, storm. */
  palette: [RGB, RGB, RGB, RGB, RGB, RGB];
  /** Number of belt / zone pairs between the poles. */
  bands: number;
  contrast: number;
  turbulence: number;
  /** 0..1 amount of ovals and small storms. */
  storms: number;
  /** Great storm: latitude, longitude (deg), angular radius (rad), strength 0..1. */
  spot: [number, number, number, number];
  /** 1 = explicit Jovian belt layout instead of seeded bands. */
  jovian: number;
}

export type Recipe = SolidRecipe | GasRecipe;


/** Ice edge parameter from the baseline ice coverage (two polar caps of equal area). */
function iceEdgeFor(body: BodyDescriptor): number {
  const c = body.surface.iceCoverage;
  if (c < 0.005 || body.surface.meanTempC > 80) return 1.6;
  return Math.pow(Math.max(1 - c, 0.02), 2.5);
}

function solidRecipe(body: BodyDescriptor): SolidRecipe {
  const seed = body.seed >>> 0;
  const p = body.atmosphere?.pressureBar ?? 0;
  const h = (i: number) => hash01(seed, i);
  const r: SolidRecipe = {
    kind: 'solid',
    style: SOLID_STYLE.barren,
    seed,
    continentFreq: 1.1 + h(1) * 0.9,
    continentAmpKm: 2.2,
    mountainAmpKm: 1.5,
    warp: 0.35,
    seaLevelKm: -50,
    craterDensity: 0.8,
    craterDepthKm: 1.6,
    mariaAmount: 0.15 + 0.25 * h(2),
    iceEdge: iceEdgeFor(body),
    tempGradient: 35 + 60 / (1 + 5 * p),
    lapse: 6.5 * Math.min(Math.pow(Math.max(p, 0), 0.3), 1.2),
    colorLow: [0.20, 0.19, 0.18],
    colorMid: [0.30, 0.29, 0.275],
    colorHigh: [0.40, 0.39, 0.37],
    colorAlt: [0.10, 0.10, 0.105],
    colorVegA: [0.05, 0.11, 0.03],
    colorVegB: [0.13, 0.19, 0.06],
    vegAmount: 0,
    landmarks: 0,
    reliefExaggeration: 5,
    colorExtra: [0.75, 0.72, 0.68],
    cover: [0, 0, 0, 0],
    biome: [0, 27, 0, 0],
    features: [0, 0, 0, 0],
  };
  switch (body.class) {
    case 'barren': {
      // Tint: warm (iron-rich) to cool grey, by seed.
      const warm = h(3);
      const tint: RGB = [1 + 0.1 * warm, 1, 1 - 0.1 * warm];
      r.colorLow = [0.19 * tint[0], 0.185 * tint[1], 0.18 * tint[2]];
      r.colorMid = [0.31 * tint[0], 0.30 * tint[1], 0.29 * tint[2]];
      r.colorHigh = [0.43 * tint[0], 0.42 * tint[1], 0.405 * tint[2]];
      break;
    }
    case 'desert': {
      r.style = SOLID_STYLE.desert;
      r.craterDensity = Math.max(0.1, 0.5 - p * 0.4);
      r.craterDepthKm = 1.0;
      r.continentAmpKm = 3.0;
      r.mountainAmpKm = 2.2;
      r.mariaAmount = 0.3 + 0.2 * h(2);
      const hue = h(3);
      r.colorLow = mixRGB([0.36, 0.17, 0.09], [0.40, 0.30, 0.17], hue);
      r.colorMid = mixRGB([0.52, 0.27, 0.14], [0.55, 0.42, 0.24], hue);
      r.colorHigh = mixRGB([0.66, 0.42, 0.26], [0.68, 0.56, 0.36], hue);
      r.colorAlt = mixRGB([0.17, 0.10, 0.075], [0.22, 0.17, 0.12], hue);
      break;
    }
    case 'terran':
    case 'forest':
    case 'ocean': {
      r.style = SOLID_STYLE.terran;
      r.craterDensity = 0;
      r.continentAmpKm = 3.4;
      r.mountainAmpKm = 3.2;
      r.warp = 0.55;
      // Sea level from the wanted water coverage (terrain heights are roughly normal, sigma ~ 0.42 * amplitude).
      const w = Math.min(Math.max(body.surface.waterCoverage, 0.02), 0.98);
      const z = Math.log(w / (1 - w)) * 0.5513;   // logistic approximation of the normal quantile
      r.seaLevelKm = z * 0.42 * r.continentAmpKm;
      r.colorLow = [0.30, 0.25, 0.15];
      r.colorMid = [0.36, 0.28, 0.17];
      r.colorHigh = [0.33, 0.30, 0.27];
      r.colorAlt = [0.62, 0.50, 0.32];
      r.vegAmount = body.class === 'forest' ? 1 : body.class === 'ocean' ? 0.8 : 0.85;
      r.mariaAmount = 0;
      break;
    }
    case 'ice': {
      r.style = SOLID_STYLE.ice;
      r.craterDensity = 0.25;
      r.craterDepthKm = 0.5;
      r.continentAmpKm = 0.8;
      r.mountainAmpKm = 0.5;
      r.colorLow = [0.62, 0.70, 0.78];
      r.colorMid = [0.78, 0.83, 0.88];
      r.colorHigh = [0.90, 0.92, 0.94];
      r.colorAlt = mixRGB([0.40, 0.30, 0.22], [0.30, 0.38, 0.46], h(3));
      r.iceEdge = 1.6;
      break;
    }
    case 'lava': {
      r.style = SOLID_STYLE.lava;
      r.craterDensity = 0.15;
      r.continentAmpKm = 2.5;
      r.mountainAmpKm = 2.5;
      r.colorLow = [0.05, 0.04, 0.04];
      r.colorMid = [0.085, 0.07, 0.065];
      r.colorHigh = [0.14, 0.11, 0.10];
      r.colorAlt = [0.20, 0.09, 0.05];
      r.iceEdge = 1.6;
      break;
    }
    default:
      break;
  }
  // --- Solar System presets
  if (body.id === 'sol:earth:moon') {
    r.landmarks = 2;
    r.mariaAmount = 0.34;
    r.craterDensity = 0.95;
    r.colorLow = [0.215, 0.21, 0.205];
    r.colorMid = [0.34, 0.335, 0.325];
    r.colorHigh = [0.46, 0.455, 0.44];
    r.colorAlt = [0.085, 0.087, 0.095];
  } else if (body.id === 'sol:mercury') {
    r.mariaAmount = 0.12;
    r.craterDensity = 1.0;
    r.colorLow = [0.215, 0.195, 0.175];
    r.colorMid = [0.33, 0.30, 0.27];
    r.colorHigh = [0.44, 0.41, 0.375];
    r.colorAlt = [0.15, 0.135, 0.125];
  } else if (body.id === 'sol:mars') {
    r.landmarks = 1;
    r.mariaAmount = 0.36;
    r.craterDensity = 0.42;
    r.colorLow = [0.40, 0.19, 0.095];
    r.colorMid = [0.56, 0.29, 0.15];
    r.colorHigh = [0.70, 0.45, 0.27];
    r.colorAlt = [0.16, 0.095, 0.07];
  }
  return r;
}

function gasRecipe(body: BodyDescriptor): GasRecipe {
  const seed = body.seed >>> 0;
  const h = (i: number) => hash01(seed, i);
  const t = body.surface.meanTempC;
  const r: GasRecipe = {
    kind: 'gas',
    style: GAS_STYLE.gasGiant,
    seed,
    palette: [
      [0.80, 0.72, 0.58], [0.50, 0.33, 0.20], [0.34, 0.20, 0.13],
      [0.62, 0.66, 0.72], [0.42, 0.38, 0.36], [0.70, 0.28, 0.15],
    ],
    bands: 7 + Math.floor(h(1) * 5),
    contrast: 0.7 + 0.3 * h(2),
    turbulence: 0.5 + 0.5 * h(3),
    storms: 0.3 + 0.6 * h(4),
    spot: [(h(5) > 0.5 ? 1 : -1) * (15 + 20 * h(6)), 360 * h(7), 0.07 + 0.08 * h(8), h(9) > 0.4 ? 1 : 0],
    jovian: 0,
  };
  if (body.class === 'gasGiant') {
    // Colder giants are paler (ammonia haze); warmer ones show browner, more contrasted belts.
    const cold = Math.min(Math.max((-t - 100) / 60, 0), 1);
    const hue = h(10);
    const zone = mixRGB(mixRGB([0.82, 0.74, 0.60], [0.78, 0.76, 0.70], hue), [0.86, 0.78, 0.56], cold);
    const belt = mixRGB(mixRGB([0.52, 0.33, 0.19], [0.42, 0.36, 0.40], hue), [0.72, 0.62, 0.42], cold);
    r.palette = [zone, belt, mul(belt, 0.68), [0.60, 0.65, 0.72], mixRGB(belt, [0.4, 0.42, 0.46], 0.5), mixRGB([0.72, 0.28, 0.14], [0.85, 0.80, 0.70], hue * 0.5)];
    r.contrast *= 1 - 0.55 * cold;
  } else if (body.class === 'iceGiant') {
    r.style = GAS_STYLE.iceGiant;
    const ch4 = body.atmosphere?.composition.CH4 ?? 0.02;
    const deep = Math.min(Math.max(h(10) * 0.6 + (0.02 - ch4) * 30, 0), 1);
    const base = mixRGB([0.47, 0.72, 0.76], [0.12, 0.24, 0.62], deep);
    r.palette = [mul(base, 1.08), mul(base, 0.9), mul(base, 0.75), [0.85, 0.9, 0.95], mul(base, 0.95), mixRGB(base, [0.02, 0.05, 0.2], 0.6)];
    r.bands = 5 + Math.floor(h(1) * 4);
    r.contrast = 0.25;
    r.turbulence = 0.3;
    r.storms = 0.25;
  } else {
    r.style = GAS_STYLE.toxic;
    const hue = h(10);
    const base = mixRGB([0.80, 0.70, 0.46], [0.66, 0.60, 0.42], hue);
    r.palette = [mul(base, 1.08), mul(base, 0.86), mul(base, 0.72), [0.9, 0.88, 0.8], mul(base, 0.95), mul(base, 0.8)];
    r.bands = 4;
    r.contrast = 0.4;
    r.turbulence = 0.8;
    r.storms = 0;
    r.spot = [0, 0, 0, 0];
  }
  // --- Solar System presets
  if (body.id === 'sol:jupiter') {
    r.jovian = 1;
    r.palette = [
      [0.78, 0.69, 0.54], [0.52, 0.32, 0.18], [0.34, 0.19, 0.11],
      [0.56, 0.61, 0.68], [0.44, 0.40, 0.38], [0.66, 0.33, 0.18],
    ];
    r.contrast = 1;
    r.turbulence = 1;
    r.storms = 0.9;
    r.spot = [-22, 200, 0.105, 1];
  } else if (body.id === 'sol:saturn') {
    r.palette = [
      [0.88, 0.75, 0.49], [0.76, 0.60, 0.35], [0.64, 0.49, 0.29],
      [0.80, 0.77, 0.64], [0.58, 0.57, 0.50], [0.92, 0.86, 0.70],
    ];
    r.bands = 11;
    r.contrast = 0.55;
    r.turbulence = 0.35;
    r.storms = 0.25;
    r.spot = [42, 80, 0.035, 0.6];
  } else if (body.id === 'sol:uranus') {
    r.palette = [
      [0.56, 0.80, 0.83], [0.50, 0.76, 0.80], [0.45, 0.71, 0.77],
      [0.80, 0.92, 0.94], [0.60, 0.83, 0.85], [0.40, 0.66, 0.74],
    ];
    r.bands = 4;
    r.contrast = 0.12;
    r.turbulence = 0.15;
    r.storms = 0.05;
    r.spot = [0, 0, 0, 0];
  } else if (body.id === 'sol:neptune') {
    r.palette = [
      [0.17, 0.33, 0.80], [0.12, 0.25, 0.68], [0.09, 0.19, 0.56],
      [0.85, 0.90, 0.98], [0.15, 0.29, 0.72], [0.035, 0.07, 0.26],
    ];
    r.bands = 6;
    r.contrast = 0.3;
    r.turbulence = 0.35;
    r.storms = 0.5;
    r.spot = [-20, 120, 0.085, 1];
  } else if (body.id === 'sol:venus') {
    r.palette = [
      [0.86, 0.77, 0.52], [0.76, 0.66, 0.42], [0.66, 0.56, 0.36],
      [0.92, 0.88, 0.74], [0.80, 0.72, 0.50], [0.7, 0.6, 0.4],
    ];
  }
  return r;
}

/* ------------------------------------------------------------------ all together */

export interface PlanetLook {
  /** Which bake path feeds the maps ('flat': no bake, one colour - knowledge-limited bodies). */
  source: 'earth' | 'solid' | 'gas' | 'flat';
  atmosphere: AtmosphereLook | null;
  clouds: CloudLook | null;
  rings: RingLook | null;
  surface: SurfaceLook;
  /** Procedural recipe (also the fallback for Earth if its source maps cannot be loaded). */
  recipe: Recipe;
  /** Mean colour used before anything is baked (linear RGB). */
  placeholder: RGB;
}

export function derivePlanetLook(body: BodyDescriptor, star?: StarDescriptor): PlanetLook {
  const surface = deriveSurface(body, star);
  const preset = hasPreset(body) || !body.recipe;
  const recipe: Recipe = surface.gas
    ? (preset ? gasRecipe(body) : gasRecipeFromDescriptor(body))
    : (preset ? solidRecipe(body) : solidRecipeFromDescriptor(body));
  const source = body.surfaceSource === 'earth' ? 'earth' : surface.gas ? 'gas' : 'solid';
  let placeholder: RGB;
  if (recipe.kind === 'gas') placeholder = mixRGB(recipe.palette[0], recipe.palette[1], 0.4);
  else if (surface.ocean && body.surface.waterCoverage > 0.4) placeholder = [0.03, 0.09, 0.2];
  else placeholder = recipe.colorMid;
  return {
    source,
    atmosphere: deriveAtmosphere(body),
    clouds: deriveClouds(body),
    rings: deriveRings(body),
    surface,
    recipe,
    placeholder,
  };
}

/** Neutral grey of a body seen only as a point of light / unresolved disc. */
const UNRESOLVED_GREY: RGB = [0.2, 0.2, 0.2];

/**
 * Limit a look to what the player knows (FrameInput.knowledge): level 1 is a neutral grey sphere
 * with no surface, clouds, rings or atmosphere; level 2 keeps the atmosphere, the cloud deck, the
 * overall colour and the rings but no surface features (a featureless disc of the disc-averaged
 * colour — what spectra and photometry tell, not a map). Level 3 is the full look.
 */
export function limitLook(look: PlanetLook, body: BodyDescriptor, knowledge: KnowledgeLevel): PlanetLook {
  if (knowledge >= 3) return look;
  const flatSurface: SurfaceLook = {
    ...look.surface,
    gas: true,
    ocean: 0,
    ice: 0,
    lunar: 0,
    glow: [2, 0],
    limbDarkening: look.surface.gas && knowledge >= 2 ? look.surface.limbDarkening : 0.15,
    nightAmbient: 0.002,
  };
  if (knowledge <= 1) {
    return { source: 'flat', atmosphere: null, clouds: null, rings: null, surface: flatSurface, recipe: look.recipe, placeholder: UNRESOLVED_GREY };
  }
  // Level 2: deck bodies keep their band pattern smoothed out (no storms or spots); solid bodies get the
  // disc-averaged colour of ground, seas, ice and cloud.
  if (look.recipe.kind === 'gas') {
    const r = look.recipe;
    const recipe: GasRecipe = { ...r, turbulence: r.turbulence * 0.25, storms: 0, spot: [0, 0, 0, 0], jovian: 0, contrast: r.contrast * 0.7 };
    return { ...look, rings: look.rings, clouds: null, recipe, surface: { ...look.surface, glow: [2, 0] } };
  }
  return { source: 'flat', atmosphere: look.atmosphere, clouds: null, rings: look.rings, surface: flatSurface, recipe: look.recipe, placeholder: discAverage(look, body) };
}

function discAverage(look: PlanetLook, body: BodyDescriptor): RGB {
  const r = look.recipe as SolidRecipe;
  const rec = body.recipe;
  const ocean = rec ? Math.min(Math.max(rec.cover.ocean, 0), 1) : body.surface.waterCoverage;
  const ice = rec ? Math.min(Math.max(rec.cover.ice, 0), 1) : body.surface.iceCoverage;
  const veg = rec ? Math.min(Math.max(rec.cover.vegetation, 0), 1) : 0;
  let c = mixRGB(r.colorMid, r.colorVegB, Math.min(veg / Math.max(1 - ocean, 0.05), 1) * 0.8);
  c = mixRGB(c, [look.surface.oceanMid[0] * 1.6, look.surface.oceanMid[1] * 1.6, look.surface.oceanMid[2] * 1.6], ocean);
  c = mixRGB(c, look.surface.snow, ice);
  const cloud = rec && rec.clouds.regime !== 'none' ? Math.min(Math.max(rec.clouds.cover, 0), 1) * 0.45 : 0;
  return mixRGB(c, rec ? cloudColor(rec.clouds.material) : [0.9, 0.9, 0.9], cloud);
}
