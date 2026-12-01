/**
 * Phase 4: SurfaceRecipe (physical inputs, no colours) -> bake + shading parameters.
 *
 * Used for every body that has no hand-tuned Solar System preset (see look.ts). Colours come from
 * mineralogy, temperature, liquid, pigment and cloud material; shapes from the terrain block,
 * tectonics and cover fractions. Everything is a pure function of the descriptor (and its seed).
 */
import type { BodyDescriptor, CloudMaterial, Mineral, StarDescriptor, SurfaceRecipe } from '@/sim/types';
import type { CloudLook, GasRecipe, RGB, SolidRecipe, SurfaceLook } from './look';

/* ------------------------------------------------------------------ helpers */

export function hash01(seed: number, i: number): number {
  let h = (seed ^ Math.imul(i + 1, 0x9e3779b9)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function mixRGB(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
export function mulRGB(c: RGB, k: number): RGB {
  return [c[0] * k, c[1] * k, c[2] * k];
}
const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const sat = (x: number) => clamp(x, 0, 1);
const fin = (x: number, d: number) => (Number.isFinite(x) ? x : d);

/* ------------------------------------------------------------------ mineral palette */

/** Linear-RGB albedo of each mineral family (as seen from orbit, not lab samples). */
const MINERAL_RGB: Record<Mineral, RGB> = {
  basalt: [0.065, 0.062, 0.06],
  anorthosite: [0.33, 0.32, 0.305],
  ironOxide: [0.44, 0.18, 0.075],
  silicate: [0.42, 0.34, 0.24],
  sulfur: [0.72, 0.58, 0.16],
  carbon: [0.032, 0.03, 0.028],
  tholin: [0.42, 0.18, 0.07],
  salt: [0.74, 0.72, 0.68],
  waterIce: [0.70, 0.78, 0.84],
};

export interface MineralPalette {
  low: RGB;
  mid: RGB;
  high: RGB;
  /** Dark secondary (maria, lineae, flows). */
  alt: RGB;
  /** Bright accent (salt pans, pyroclastic rings, frost). */
  extra: RGB;
  /** Mean albedo colour. */
  mean: RGB;
}

function luma(c: RGB): number {
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export function mineralPalette(body: BodyDescriptor): MineralPalette {
  const rec = body.recipe;
  const seed = rec.seed >>> 0;
  const entries = (Object.keys(MINERAL_RGB) as Mineral[])
    .map((m) => [m, Math.max(fin(rec.mineralogy[m] ?? 0, 0), 0)] as const)
    .filter(([, w]) => w > 0)
    .sort((a, b) => b[1] - a[1]);
  if (entries.length === 0) entries.push(['silicate', 1]);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  const mean: RGB = [0, 0, 0];
  for (const [m, w] of entries) for (let i = 0; i < 3; i++) mean[i] += (MINERAL_RGB[m][i]! * w) / total;
  // Darkest / brightest present mineral set the range; the dominant one the mid tone.
  let dark = MINERAL_RGB[entries[0]![0]];
  let bright = dark;
  for (const [m] of entries) {
    const c = MINERAL_RGB[m];
    if (luma(c) < luma(dark)) dark = c;
    if (luma(c) > luma(bright)) bright = c;
  }
  const dominant = MINERAL_RGB[entries[0]![0]];
  const secondary = entries[1] ? MINERAL_RGB[entries[1][0]] : mulRGB(dominant, 0.55);
  // Per-body hue jitter: two worlds of the same mineralogy are not the same paint.
  const j = (i: number) => 1 + (hash01(seed, 40 + i) - 0.5) * 0.16;
  const jit = (c: RGB): RGB => [c[0] * j(0), c[1] * j(1), c[2] * j(2)];
  const mid = jit(mixRGB(mean, dominant, 0.35));
  let low = jit(mixRGB(mulRGB(mid, 0.62), dark, 0.25));
  let high = jit(mixRGB(mulRGB(mid, 1.3), bright, 0.3));
  let alt = luma(secondary) < luma(mid) ? jit(mixRGB(secondary, mulRGB(mid, 0.4), 0.3)) : jit(mulRGB(mixRGB(mid, dark, 0.6), 0.55));
  let extra = jit(mixRGB(bright, [0.8, 0.78, 0.74], 0.3));

  // Hot surfaces: oxidised, darker, reddened; airless ones space-weathered (darker, flatter).
  const t = fin(body.surface.meanTempC, 0);
  if (t > 250) {
    const k = sat((t - 250) / 500);
    const burn = (c: RGB): RGB => mixRGB(c, [c[0] * 0.55 + 0.02, c[1] * 0.38, c[2] * 0.3], k * 0.6);
    low = burn(low);
    alt = burn(alt);
  }
  const p = body.atmosphere?.pressureBar ?? 0;
  if (p < 1e-3) {
    const w = (c: RGB): RGB => mixRGB(c, mulRGB([luma(c), luma(c), luma(c)], 0.9), 0.15);
    low = w(low);
    high = w(high);
  }
  return { low, mid, high, alt, extra, mean };
}

/* ------------------------------------------------------------------ solid bodies */

export const SOLID_STYLE = { barren: 0, desert: 1, terran: 2, ice: 3, lava: 4, volcanic: 5 } as const;

function solidStyle(body: BodyDescriptor): number {
  switch (body.class) {
    case 'terran': case 'forest': case 'ocean': case 'tundra': return SOLID_STYLE.terran;
    case 'desert': case 'toxic': return SOLID_STYLE.desert;
    case 'ice': return SOLID_STYLE.ice;
    case 'lava': return SOLID_STYLE.lava;
    case 'volcanic': return SOLID_STYLE.volcanic;
    default: {
      // A rocky body with seas or life still gets continents.
      const c = body.recipe.cover;
      return c.ocean > 0.15 || c.vegetation > 0.02 ? SOLID_STYLE.terran : SOLID_STYLE.barren;
    }
  }
}

/** Vegetation colours from the dominant pigment: green (Sun-like light) -> red-orange -> near-black (red dwarfs). */
function vegetationColors(pigment: number): [RGB, RGB] {
  const p = sat(pigment);
  const a0: RGB = [0.05, 0.11, 0.03], b0: RGB = [0.13, 0.19, 0.06];
  // Carotenoid / phycobilin crimson-rust: deeper and more saturated than any oxide desert, so it reads as
  // living cover; toward dim red-dwarf light the leaves absorb nearly everything (black-violet).
  const a1: RGB = [0.17, 0.035, 0.018], b1: RGB = [0.30, 0.085, 0.035];
  const a2: RGB = [0.022, 0.012, 0.026], b2: RGB = [0.06, 0.03, 0.065];
  // Chlorophyll stays green under Sun-like and K stars (pigment ≲ 0.2); red pigments take over toward 0.5.
  if (p < 0.5) { const t = (p * 2) ** 2; return [mixRGB(a0, a1, t), mixRGB(b0, b1, t)]; }
  return [mixRGB(a1, a2, (p - 0.5) * 2), mixRGB(b1, b2, (p - 0.5) * 2)];
}

/** Two equal polar caps covering `ice` of the sphere: |sin lat|^2.5 at the edge (> 1 = none). */
function iceEdge(ice: number, meanTempC: number): number {
  if (ice < 0.005 || meanTempC > 80) return 1.6;
  return Math.pow(Math.max(1 - ice, 0.02), 2.5);
}

export function solidRecipeFromDescriptor(body: BodyDescriptor): SolidRecipe {
  const rec: SurfaceRecipe = body.recipe;
  const seed = rec.seed >>> 0;
  const h = (i: number) => hash01(seed, i);
  const style = solidStyle(body);
  const t = rec.terrain;
  const geo = body.geophysics;
  const p = body.atmosphere?.pressureBar ?? 0;
  const pal = mineralPalette(body);
  const cover = rec.cover;
  const ocean = sat(fin(cover.ocean, 0));
  const land = Math.max(1 - ocean, 0.02);
  const meanT = fin(body.surface.meanTempC, 0);

  // Equator-to-pole contrast: weak heat transport (thin air, no ocean) means strong contrast.
  const transport = sat(fin(geo.heatTransport, 0.3));
  const tempGradient = 25 + 75 * (1 - transport);
  const lapse = 6.5 * Math.min(Math.pow(Math.max(p, 0), 0.3), 1.2);
  const erosion = sat(fin(t.erosion, 0.5));
  const relief = Math.max(fin(t.continentReliefKm, 2), 0.1);
  const mountains = Math.max(fin(t.mountainReliefKm, 2), 0);

  let seaLevelKm = 0;
  if (ocean > 0.01) {
    // Sea level from the wanted coverage (terrain heights roughly normal, sigma ~ 0.42 x 2.4 x amplitude / 2.4).
    const w = clamp(ocean, 0.02, 0.98);
    const z = Math.log(w / (1 - w)) * 0.5513;
    seaLevelKm = z * 0.42 * (style === SOLID_STYLE.terran ? relief : relief * 2.0);
  }

  // Shield volcanoes and rifts from the interior.
  const volc = sat(fin(body.surface.volcanism, 0));
  let volcanoes = 0;
  let volcanoHeight = 0;
  let rifts = 0;
  let riftDepth = 0;
  if (style !== SOLID_STYLE.terran && style !== SOLID_STYLE.ice) {
    if (geo.tectonics === 'stagnantLid' || geo.tectonics === 'episodic') {
      volcanoes = Math.round(1 + volc * 4 * h(60));
      volcanoHeight = clamp(mountains * 1.1, 2, 22);
    }
    if (geo.tectonics !== 'none' && fin(geo.seismicity, 0) > 0.15) {
      rifts = 1 + (h(61) < fin(geo.seismicity, 0) ? 1 : 0);
      riftDepth = clamp(mountains * 0.5, 1.5, 8);
    }
  }

  const [vegA, vegB] = vegetationColors(fin(rec.vegetationPigment, 0));
  const veg = body.life === 'vegetation' ? sat(fin(cover.vegetation, 0)) : 0;
  const vegShare = sat(veg / land);
  const desertShare = sat(fin(cover.desert, 0) / land);

  const r: SolidRecipe = {
    kind: 'solid',
    style,
    seed,
    continentFreq: clamp(fin(t.continentFrequency, 2), 0.6, 10) * (style === SOLID_STYLE.terran ? 0.8 : 1),
    continentAmpKm: relief,
    mountainAmpKm: mountains * (style === SOLID_STYLE.terran ? 0.65 : 0.4) * (1 - 0.4 * erosion),
    warp: 0.15 + 0.6 * sat(fin(t.roughness, 0.5)),
    seaLevelKm: ocean > 0.01 ? seaLevelKm : style === SOLID_STYLE.terran ? -50 : -50,
    craterDensity: sat(fin(t.craterDensity, 0)),
    craterDepthKm: 1.6 * (1 - 0.6 * erosion),
    // Ice shells with much dark (carbon / rock) material show dark provinces (Ganymede, Callisto).
    mariaAmount: style === SOLID_STYLE.ice
      ? Math.max(sat(fin(t.maria, 0)), Math.min(0.6, 1.2 * (fin(rec.mineralogy.carbon ?? 0, 0) + fin(rec.mineralogy.basalt ?? 0, 0) + fin(rec.mineralogy.silicate ?? 0, 0) * 0.5)))
      : sat(fin(t.maria, 0)),
    iceEdge: style === SOLID_STYLE.ice ? 1.6 : iceEdge(sat(fin(cover.ice, 0)), meanT),
    tempGradient,
    lapse,
    colorLow: pal.low,
    colorMid: pal.mid,
    colorHigh: pal.high,
    colorAlt: pal.alt,
    colorVegA: vegA,
    colorVegB: vegB,
    // Density of the plant cover where it grows; how much land it covers follows cover[0] in the bake.
    vegAmount: vegShare > 0 ? 0.6 + 0.4 * sat(vegShare * 2) : 0,
    landmarks: 0,
    reliefExaggeration: style === SOLID_STYLE.terran ? 4 : style === SOLID_STYLE.volcanic ? 3 : 5,
    colorExtra: pal.extra,
    cover: [vegShare, desertShare, sat(fin(cover.lava, 0)), erosion],
    // Moisture bias: a desert-dominated land is dry, a vegetated one wet. Equator temperature from the mean.
    biome: [
      0.3 - 0.95 * desertShare + 0.25 * vegShare,
      meanT + tempGradient / 3.5,
      style === SOLID_STYLE.desert ? sat(0.3 + 0.7 * desertShare) * (p > 1e-3 ? 1 : 0)
        // Ice shells: fracture (lineae / chaos) strength - strong on tidally flexed shells.
        : style === SOLID_STYLE.ice ? (geo.tectonics === 'tidal' ? 1 : geo.tectonics === 'none' ? 0.2 : 0.5) : 0,
      geo.tidallyLocked ? 1 : 0,
    ],
    features: [volcanoes, volcanoHeight, rifts, riftDepth],
  };
  if (style === SOLID_STYLE.terran) {
    // Terran arid ground is the dominant mineral sand; tundra / rock tones from the palette.
    r.colorAlt = mixRGB(pal.mid, [0.62, 0.50, 0.32], 0.35);
    r.colorLow = mixRGB(pal.low, [0.30, 0.25, 0.15], 0.5);
    r.colorMid = mixRGB(pal.mid, [0.36, 0.28, 0.17], 0.5);
    r.colorHigh = mixRGB(pal.high, [0.33, 0.30, 0.27], 0.4);
  }
  return r;
}

/* ------------------------------------------------------------------ cloud-deck bodies */

export const GAS_STYLE = { gasGiant: 0, iceGiant: 1, toxic: 2 } as const;

const CLOUD_RGB: Record<CloudMaterial, RGB> = {
  water: [0.88, 0.89, 0.91],
  ammonia: [0.84, 0.76, 0.6],
  methane: [0.62, 0.84, 0.9],
  sulfuricAcid: [0.86, 0.77, 0.52],
  silicate: [0.42, 0.36, 0.33],
  dust: [0.66, 0.46, 0.3],
};

export function cloudColor(m: CloudMaterial): RGB {
  return CLOUD_RGB[m] ?? CLOUD_RGB.water;
}

export function gasRecipeFromDescriptor(body: BodyDescriptor): GasRecipe {
  const rec = body.recipe;
  const seed = rec.seed >>> 0;
  const h = (i: number) => hash01(seed, i);
  const b = rec.bands;
  const t = fin(body.surface.meanTempC, -150);
  const comp = body.atmosphere?.composition ?? {};
  const giant = body.class === 'gasGiant' || body.class === 'iceGiant';
  const style = body.class === 'iceGiant' ? GAS_STYLE.iceGiant : giant ? GAS_STYLE.gasGiant : GAS_STYLE.toxic;
  const hue = h(10);
  let pal: [RGB, RGB, RGB, RGB, RGB, RGB];
  let bandStyle = b?.style ?? (style === GAS_STYLE.iceGiant ? 'uranian' : style === GAS_STYLE.toxic ? 'muted' : 'jovian');
  let gasStyle: number = style;
  switch (bandStyle) {
    case 'jovian': {
      // Sulfur / phosphorus chromophores: warmer giants are browner and redder.
      const zone = mixRGB([0.82, 0.73, 0.58], [0.80, 0.78, 0.70], hue);
      const belt = mixRGB(mixRGB([0.54, 0.32, 0.17], [0.44, 0.33, 0.30], hue), [0.60, 0.26, 0.12], sat((comp.H2S ?? 0) * 200));
      pal = [zone, belt, mulRGB(belt, 0.66), [0.58, 0.64, 0.72], mixRGB(belt, [0.42, 0.42, 0.46], 0.5), mixRGB([0.74, 0.28, 0.13], [0.86, 0.82, 0.74], hue * 0.6)];
      gasStyle = GAS_STYLE.gasGiant;
      break;
    }
    case 'saturnine': {
      const zone = mixRGB([0.87, 0.77, 0.53], [0.84, 0.80, 0.66], hue);
      const belt = mixRGB([0.74, 0.62, 0.40], [0.70, 0.64, 0.52], hue);
      pal = [zone, belt, mulRGB(belt, 0.86), [0.80, 0.78, 0.66], mulRGB(belt, 0.82), [0.93, 0.88, 0.72]];
      gasStyle = GAS_STYLE.gasGiant;
      break;
    }
    case 'hot': {
      // Hot giants: alkali absorption leaves a dark, blue-grey to maroon deck; silicate clouds streak it.
      const zone = mixRGB([0.20, 0.24, 0.36], [0.34, 0.22, 0.20], hue);
      const belt = mixRGB([0.09, 0.09, 0.15], [0.16, 0.08, 0.07], hue);
      pal = [zone, belt, mulRGB(belt, 0.6), [0.42, 0.40, 0.44], mulRGB(zone, 0.8), [0.50, 0.24, 0.12]];
      gasStyle = GAS_STYLE.gasGiant;
      break;
    }
    case 'neptunian': {
      const base = mixRGB([0.16, 0.32, 0.78], [0.10, 0.22, 0.62], hue);
      pal = [mulRGB(base, 1.08), mulRGB(base, 0.85), mulRGB(base, 0.7), [0.85, 0.9, 0.98], mulRGB(base, 0.95), mixRGB(base, [0.02, 0.05, 0.2], 0.65)];
      gasStyle = GAS_STYLE.iceGiant;
      break;
    }
    case 'uranian': {
      const base = mixRGB([0.52, 0.78, 0.82], [0.40, 0.66, 0.74], hue);
      pal = [mulRGB(base, 1.05), mulRGB(base, 0.94), mulRGB(base, 0.86), [0.82, 0.92, 0.94], mulRGB(base, 1.02), mixRGB(base, [0.1, 0.3, 0.4], 0.4)];
      gasStyle = GAS_STYLE.iceGiant;
      break;
    }
    default: {
      // Muted: colour of the condensate deck itself (water: white, ammonia: cream, methane: cyan, acid: yellow),
      // unless a thick photochemical haze sits on top (methane smog: orange tholin; sulfur smog: yellow).
      const hz = sat(fin(rec.haze, 0));
      // Sulfur smog deepens from pale cream to sulfur yellow-orange with the SO₂ / H₂S content.
      const sulfur = (comp.SO2 ?? 0) + (comp.H2S ?? 0);
      const smog: RGB | null = hz < 0.3 ? null : (comp.CH4 ?? 0) > 0.003 ? [0.78, 0.50, 0.22]
        : sulfur > 0.0005 ? mixRGB([0.88, 0.80, 0.56], [0.86, 0.60, 0.18], sat(Math.log10(sulfur / 5e-4) / 1.5)) : null;
      const deckRGB = smog && !giant ? mixRGB(cloudColor(rec.clouds.material), smog, sat(hz * 1.2)) : cloudColor(rec.clouds.material);
      let base = mulRGB(deckRGB, 0.96 + 0.08 * hue);
      if (!giant) {
        // Hothouse decks: the hotter the world, the warmer and dimmer the deck (deeper, drier cloud tops).
        const heat = sat((t - 300) / 500);
        base = mixRGB(base, [base[0] * 0.82, base[1] * 0.52, base[2] * 0.3], heat * 0.85);
      }
      pal = [mulRGB(base, 1.05), [base[0] * 0.86, base[1] * 0.8, base[2] * 0.72], [base[0] * 0.7, base[1] * 0.6, base[2] * 0.5], mixRGB(base, [0.92, 0.9, 0.86], 0.5), mulRGB(base, 0.95), mulRGB(base, 0.82)];
      bandStyle = 'muted';
      break;
    }
  }
  // Methane-rich cold giants absorb red; deep warm ones lose blue.
  if (giant && (comp.CH4 ?? 0) > 0.01 && gasStyle === GAS_STYLE.gasGiant && t < -150) {
    pal = pal.map((c) => [c[0] * 0.92, c[1], c[2] * 1.04] as RGB) as typeof pal;
  }
  const count = clamp(fin(b?.count ?? 4, 4), 1, 14);
  const r: GasRecipe = {
    kind: 'gas',
    style: gasStyle,
    seed,
    palette: pal,
    bands: Math.round(count * (gasStyle === GAS_STYLE.toxic ? 1 : 1.4)),
    // Toxic decks: thinner air shows more banding; crushing atmospheres smooth it out.
    contrast: gasStyle === GAS_STYLE.toxic ? clamp(0.55 - 0.2 * Math.log10(Math.max(1, fin(body.atmosphere?.pressureBar ?? 90, 90)) / 10), 0.12, 0.6) : sat(fin(b?.contrast ?? 0.4, 0.4)),
    turbulence: sat(fin(b?.turbulence ?? (gasStyle === GAS_STYLE.toxic ? 0.8 : 0.4), 0.4)),
    storms: sat(fin(b?.storms ?? 0, 0)),
    spot: b?.greatSpot
      ? [(h(5) > 0.5 ? 1 : -1) * (14 + 22 * h(6)), 360 * h(7), (gasStyle === GAS_STYLE.iceGiant ? 0.07 : 0.08) + 0.05 * h(8), 1]
      : [0, 0, 0, 0],
    jovian: 0,
  };
  if (gasStyle === GAS_STYLE.toxic) {
    r.storms = 0;
    r.spot = [0, 0, 0, 0];
  }
  return r;
}

/* ------------------------------------------------------------------ clouds of solid bodies */

export function cloudsFromRecipe(body: BodyDescriptor, base: CloudLook): CloudLook | null {
  const c = body.recipe.clouds;
  const p = body.atmosphere?.pressureBar ?? 0;
  if (c.regime === 'none' || p < 0.002 || fin(c.cover, 0) <= 0.01) return null;
  const cover = sat(fin(c.cover, 0));
  const color = cloudColor(c.material);
  switch (c.regime) {
    case 'sparse':
      return { ...base, threshold: 1.06 - 0.35 * cover, softness: 0.2, opacity: 0.55, streak: 0.8, cyclones: 0.3, zonal: 0.5, color };
    case 'overcast':
      // A solid-form body with an overcast deck: thick, nearly continuous cloud over a visible-at-gaps surface.
      return { ...base, threshold: 0.5 - 0.1 * cover, softness: 0.2, opacity: 0.97, streak: 0.5, cyclones: 0.2, zonal: 0.8, color };
    case 'banded':
      return { ...base, threshold: 1.0 - 0.45 * cover, streak: 1, cyclones: 0.1, zonal: 1, color };
    default:
      // Convective cells: Earth's ~0.67 cover sits at the Earth threshold (0.7).
      return {
        ...base,
        threshold: 1.0 - 0.45 * cover,
        opacity: c.material === 'water' ? 0.9 : 0.85,
        cyclones: c.material === 'water' ? 1 : 0.5,
        color,
      };
  }
}

/* ------------------------------------------------------------------ shading constants */

export function tuneSurface(body: BodyDescriptor, s: SurfaceLook, _star?: StarDescriptor): void {
  const rec = body.recipe;
  if (rec.oceanLiquid === 'hydrocarbon') {
    s.oceanShallow = [0.07, 0.045, 0.02];
    s.oceanMid = [0.025, 0.016, 0.008];
    s.oceanDeep = [0.008, 0.005, 0.003];
    s.oceanAlpha = 0.08;
  }
  const ocean = sat(fin(rec.cover.ocean, 0));
  s.ocean = ocean > 0.005 && rec.oceanLiquid !== 'none' ? 1 : 0;
  // Ice tint: cleaner and bluer when the ice is water ice; dusty where the ground is red.
  const tholin = fin(rec.mineralogy.tholin ?? 0, 0);
  const dust = fin(rec.mineralogy.ironOxide ?? 0, 0);
  s.snow = mixRGB([0.86, 0.89, 0.93], [0.80, 0.70, 0.60], sat(tholin + dust * 0.4));
  s.seaIce = mixRGB([0.74, 0.80, 0.86], [0.70, 0.64, 0.56], sat(tholin));
  const pal = mineralPalette(body);
  s.bareA = mulRGB(pal.low, 0.9);
  s.bareB = pal.mid;
  // Baseline lava (molten lakes, eruptive vents): threshold on the baked lava field and glow strength.
  const lava = sat(fin(rec.cover.lava, 0));
  const glow = sat(fin(rec.glow, 0));
  if (lava > 0.001 && glow > 0.001) {
    s.glow = [0.95 - 0.6 * Math.pow(lava, 0.7), 0.12 + 0.5 * glow];
  }
  if (body.class === 'lava' || body.class === 'volcanic') s.ice = rec.cover.ice > 0.01 ? 1 : 0;
  // Phase 5: native life and a place for settlements.
  s.settlements = body.surfaceSource !== 'earth';
  if (body.life !== 'none' && body.surfaceSource !== 'earth') {
    s.bloom = body.life === 'microbial' ? 1 : 0.45;
    s.bloomColor = bloomColor(fin(rec.vegetationPigment, 0));
  }
}

/**
 * Microbial bloom / mat tint (linear RGB) from the dominant pigment: cyanobacteria-like teal-green under
 * Sun-like light, carotenoid rust-orange toward K stars, bacteriochlorophyll purple under red dwarfs.
 */
export function bloomColor(pigment: number): RGB {
  const p = sat(pigment);
  const g: RGB = [0.05, 0.19, 0.09], o: RGB = [0.2, 0.085, 0.03], v: RGB = [0.11, 0.035, 0.13];
  return p < 0.5 ? mixRGB(g, o, p * 2) : mixRGB(o, v, (p - 0.5) * 2);
}
