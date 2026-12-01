/**
 * Phase 4 queries: systems, knowledge, conditions, climate, biomes, resources, hazards and
 * suitability. Every view is gated by the player's knowledge (KNOWLEDGE RULE, types.ts): what is
 * not known at the current level is null, never estimated.
 */
import type {
  BiomeView, BodyConditionsView, BodyId, ClimateView, EnvHazardView, Gas, GameState, KnowledgeLevel, KnowledgeView,
  ObservationView, ResourceAbundanceView, SpeciesId, SpeciesProfile, StarSystemView, SuitabilityOptions,
  SuitabilityView, SystemBodySummary, SystemId,
} from '../types';
import { getBody, getSystem, NEARBY_SYSTEM_IDS } from '../universe';
import { BIOME_DEFS, ENV_HAZARD_DEFS, PLANET_CLASSES, RESOURCE_DEFS } from './catalogs';
import { bodyDerived, presentAnomaly, presentClimate } from './derived';
import { bodyKnowledgeView, knowledgeLevel as level, observationView, sizeKnown, systemDistanceLy, systemKnowledgeView } from './knowledge';
import { insolationAt, solarDayHours } from './model';
import { speciesProfileOf, suitability, suitabilityScore } from './suitability';

export function knowledgeLevel(state: GameState, id: BodyId): KnowledgeLevel {
  return level(state, id);
}

export function knowledge(state: GameState, id: SystemId | BodyId): KnowledgeView {
  return id.includes(':') ? bodyKnowledgeView(state, id) : systemKnowledgeView(state, id);
}

export function observation(state: GameState): ObservationView {
  return observationView(state);
}

function orbitAuOf(state: GameState, id: BodyId): number {
  return bodyDerived(state.seed, getBody(state.seed, id)).ctx.orbitAu;
}

export function systemView(state: GameState, id: SystemId): StarSystemView {
  const sys = getSystem(state.seed, id);
  const s = sys.star;
  const bodies: SystemBodySummary[] = [];
  for (const b of sys.bodies) {
    const k = level(state, b.id);
    if (k === 0) continue;
    bodies.push({
      id: b.id, name: b.name, kind: b.kind, parentId: b.parentId, knowledge: k,
      class: k >= 2 ? b.class : null,
      radiusKm: sizeKnown(state, b.id) ? b.radiusKm : null,
      orbitAu: orbitAuOf(state, b.id),
      suitability: null, suitabilityMin: null,
    });
    const sc = k >= 2 ? suitabilityScore(state, b.id) : null;
    bodies[bodies.length - 1].suitability = sc?.score ?? null;
    bodies[bodies.length - 1].suitabilityMin = sc?.min ?? null;
  }
  const sqrtL = Math.sqrt(s.luminositySolar);
  return {
    id: sys.id, name: sys.name, isHome: sys.id === state.player.homeSystemId, origin: sys.origin,
    star: {
      id: s.id, name: s.name, spectralClass: s.spectralClass, temperatureK: s.temperatureK, luminositySolar: s.luminositySolar,
      massSolar: s.massSolar, radiusKm: s.radiusKm, color: s.color, ageYears: Math.max(0, state.age - s.formedAt),
    },
    distanceLy: systemDistanceLy(state.seed, state.player.homeSystemId, sys.id),
    habitableZoneAu: [0.95 * sqrtL, 1.67 * sqrtL],
    knowledge: systemKnowledgeView(state, sys.id),
    bodies,
  };
}

export function systemViews(state: GameState): StarSystemView[] {
  const home = state.player.homeSystemId;
  const others = NEARBY_SYSTEM_IDS.filter((id) => id !== home).map((id) => systemView(state, id));
  others.sort((a, b) => a.distanceLy - b.distanceLy);
  return [systemView(state, home), ...others];
}

export function bodyConditions(state: GameState, id: BodyId): BodyConditionsView {
  const b = getBody(state.seed, id);
  const d = bodyDerived(state.seed, b);
  const sysId = d.ctx.star.id.split(':')[0];
  const k = level(state, id);
  const at = (min: KnowledgeLevel) => k >= min;
  const au = d.ctx.orbitAu;
  const atm = b.atmosphere;
  return {
    bodyId: id, systemId: sysId, name: b.name, kind: b.kind, knowledge: bodyKnowledgeView(state, id),
    class: at(2) ? b.class : null,
    classLabel: at(2) ? PLANET_CLASSES.find((c) => c.id === b.class)?.name ?? b.class : 'Unclassified world',
    radiusKm: at(1) && sizeKnown(state, id) ? b.radiusKm : null,
    orbitAu: at(1) ? au : null,
    orbitalPeriodDays: at(1) ? b.orbit.periodYears * 365.25 : null,
    eccentricity: at(1) ? b.orbit.eccentricity : null,
    insolation: at(1) ? insolationAt(d.ctx.star, au) : null,
    massEarth: at(2) ? b.massEarth : null,
    gravityG: at(2) ? b.gravityG : null,
    dayLengthHours: at(2) ? solarDayHours(b, d.ctx) : null,
    axialTiltDeg: at(2) ? b.rotation.axialTiltDeg : null,
    tidallyLocked: at(2) ? b.geophysics.tidallyLocked : null,
    surfacePressureBar: at(2) ? atm?.pressureBar ?? 0 : null,
    atmosphere: at(2)
      ? Object.entries(atm?.composition ?? {}).map(([gas, f]) => ({ gas: gas as Gas, fraction: f ?? 0, partialPressureBar: (f ?? 0) * (atm?.pressureBar ?? 0) }))
        .sort((x, y) => y.fraction - x.fraction)
      : null,
    bondAlbedo: at(2) ? b.geophysics.bondAlbedo : null,
    meanTempC: at(2) ? b.surface.meanTempC + presentAnomaly(state, id) : null,
    waterCoverage: at(2) ? b.surface.waterCoverage : null,
    iceCoverage: at(2) ? b.surface.iceCoverage : null,
    magneticField: at(2) ? b.surface.magneticField : null,
    radiationMSvYr: at(2) ? b.surface.radiationMSvYr : null,
    tectonics: at(3) ? b.geophysics.tectonics : null,
    volcanism: at(3) ? b.surface.volcanism : null,
    waterInventoryKm: at(3) ? b.geophysics.waterInventoryKm : null,
    life: at(3) ? b.life : null,
    biospherePotential: at(3) ? Math.round(d.biosphere * 1000) / 1000 : null,
  };
}

export function climateView(state: GameState, id: BodyId): ClimateView | null {
  const b = getBody(state.seed, id);
  if (level(state, id) < 2) return null;
  const c = presentClimate(state, b).climate;
  return {
    bodyId: id, equilibriumTempK: c.equilibriumTempK, greenhouseK: c.greenhouseK, meanTempC: c.meanTempC,
    minTempC: c.minTempC, maxTempC: c.maxTempC, diurnalRangeK: c.diurnalRangeK, seasonalRangeK: c.seasonalRangeK,
    regime: c.regime, zones: c.zones.map((z) => ({ ...z })),
    weather: { cloudCover: c.cloudCover, precipitationMmYr: c.precipitationMmYr, windMs: c.windMs, storminess: c.storminess, summary: c.summary },
  };
}

export function biomeView(state: GameState, id: BodyId): BiomeView | null {
  const b = getBody(state.seed, id);
  if (level(state, id) < 3) return null;
  const f = presentClimate(state, b).biomes;
  const biomes = BIOME_DEFS.filter((def) => (f[def.id] ?? 0) > 0)
    .map((def) => ({ id: def.id, name: def.name, fraction: f[def.id] ?? 0, living: def.living }))
    .sort((x, y) => y.fraction - x.fraction);
  return { bodyId: id, biomes };
}

function grade(a: number): ResourceAbundanceView['grade'] {
  return a < 0.15 ? 'trace' : a < 0.35 ? 'poor' : a < 0.6 ? 'moderate' : a < 0.85 ? 'rich' : 'exceptional';
}

export function resourceView(state: GameState, id: BodyId): ResourceAbundanceView[] | null {
  const b = getBody(state.seed, id);
  if (level(state, id) < 3) return null;
  return RESOURCE_DEFS.filter((def) => (b.resources[def.id] ?? 0) > 0)
    .map((def) => { const a = b.resources[def.id] ?? 0; return { id: def.id, name: def.name, category: def.category, abundance: a, grade: grade(a) }; })
    .sort((x, y) => y.abundance - x.abundance);
}

export function envHazards(state: GameState, id: BodyId): EnvHazardView[] | null {
  const b = getBody(state.seed, id);
  const k = level(state, id);
  if (k < 2) return null;
  return bodyDerived(state.seed, b).hazards
    .filter((h) => k >= 3 || h.remote)
    .map((h) => {
      const def = ENV_HAZARD_DEFS.find((x) => x.id === h.id)!;
      return { id: h.id, name: def.name, icon: def.icon, severity: Math.round(h.severity * 1000) / 1000, text: h.text };
    });
}

export function speciesProfile(state: GameState, speciesId?: SpeciesId): SpeciesProfile {
  return speciesProfileOf(state, speciesId);
}

export function suitabilityView(state: GameState, bodyId: BodyId, opts?: SuitabilityOptions): SuitabilityView {
  return suitability(state, bodyId, opts);
}
