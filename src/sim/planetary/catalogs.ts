/**
 * Phase 4 catalogs: planet classes, resources, biomes and environmental hazards.
 * Names / descriptions are the single source for the UI. The sim builder may refine texts and add
 * entries (every id of the matching union in types.ts must have exactly one entry).
 */
import type { BiomeDef, EnvHazardDef, PlanetClassDef, ResourceDef } from '../types';

export const PLANET_CLASSES: readonly PlanetClassDef[] = [
  { id: 'terran', name: 'Terran world', description: 'Temperate rocky world with oceans and continents.' },
  { id: 'ocean', name: 'Ocean world', description: 'A global ocean with few or no exposed continents.' },
  { id: 'forest', name: 'Forest world', description: 'Warm, wet and covered in dense vegetation.' },
  { id: 'desert', name: 'Desert world', description: 'Arid rock and sand under a thin or dry atmosphere.' },
  { id: 'tundra', name: 'Tundra world', description: 'Cold world of permafrost, ice caps and brief thaws.' },
  { id: 'ice', name: 'Frozen world', description: 'A surface of ice, possibly over a hidden ocean.' },
  { id: 'volcanic', name: 'Volcanic world', description: 'Young crust torn by eruptions, lava lakes and sulfur plains.' },
  { id: 'lava', name: 'Lava world', description: 'A surface hot enough to stay molten.' },
  { id: 'toxic', name: 'Toxic greenhouse world', description: 'Crushing, poisonous atmosphere and a runaway greenhouse.' },
  { id: 'barren', name: 'Barren rock', description: 'Airless, cratered rock.' },
  { id: 'gasGiant', name: 'Gas giant', description: 'Hydrogen-helium giant with no solid surface.' },
  { id: 'iceGiant', name: 'Ice giant', description: 'Giant of water, ammonia and methane ices under a hydrogen envelope.' },
];

export const RESOURCE_DEFS: readonly ResourceDef[] = [
  { id: 'metals', name: 'Metals', description: 'Iron, nickel, copper, aluminium and other structural metals.', category: 'mineral', icon: 'mining' },
  { id: 'rareElements', name: 'Rare elements', description: 'Rare-earth and platinum-group elements for electronics and catalysts.', category: 'mineral', icon: 'atom' },
  { id: 'silicates', name: 'Silicates', description: 'Rock, sand and glass feedstock for construction.', category: 'mineral', icon: 'globe' },
  { id: 'hydrocarbons', name: 'Hydrocarbons', description: 'Oil, gas and organic carbon compounds.', category: 'energy', icon: 'fire' },
  { id: 'fissiles', name: 'Fissile materials', description: 'Uranium and thorium for fission power.', category: 'energy', icon: 'atom' },
  { id: 'helium3', name: 'Helium-3', description: 'Fusion fuel implanted by stellar wind or held in giant atmospheres.', category: 'energy', icon: 'energy' },
  { id: 'water', name: 'Water', description: 'Liquid or frozen water: life support, propellant, industry.', category: 'volatile', icon: 'water' },
  { id: 'volatiles', name: 'Volatiles', description: 'Nitrogen, carbon dioxide, ammonia, methane and other light compounds.', category: 'volatile', icon: 'climate' },
  { id: 'organics', name: 'Organics', description: 'Biomass and complex organic chemistry.', category: 'biological', icon: 'leaf' },
  { id: 'exotics', name: 'Exotic matter', description: 'Materials no known process explains.', category: 'exotic', icon: 'galaxy' },
];

export const BIOME_DEFS: readonly BiomeDef[] = [
  { id: 'ocean', name: 'Deep ocean', description: 'Open water far from any coast.', living: false },
  { id: 'shallowSea', name: 'Shallow seas', description: 'Continental shelves and lagoons.', living: false },
  { id: 'iceSheet', name: 'Ice sheet', description: 'Permanent ice on land or sea.', living: false },
  { id: 'tundra', name: 'Tundra', description: 'Frozen ground with a short thaw and low vegetation.', living: true },
  { id: 'borealForest', name: 'Boreal forest', description: 'Cold conifer forest.', living: true },
  { id: 'temperateForest', name: 'Temperate forest', description: 'Seasonal broadleaf and mixed forest.', living: true },
  { id: 'grassland', name: 'Grassland', description: 'Open plains of grasses and herbs.', living: true },
  { id: 'savanna', name: 'Savanna', description: 'Warm grassland with scattered trees and a dry season.', living: true },
  { id: 'rainforest', name: 'Rainforest', description: 'Hot, wet, dense multi-layered forest.', living: true },
  { id: 'wetland', name: 'Wetlands', description: 'Swamps, marshes and floodplains.', living: true },
  { id: 'microbialMats', name: 'Microbial mats', description: 'Coastal and shallow-water films of microbial life.', living: true },
  { id: 'hotDesert', name: 'Hot desert', description: 'Dry sand and rock baked by the sun.', living: false },
  { id: 'coldDesert', name: 'Cold desert', description: 'Dry, frozen plains of rock and dust.', living: false },
  { id: 'alpine', name: 'Highlands', description: 'Mountain ranges and high plateaus.', living: false },
  { id: 'barrenRock', name: 'Bare rock', description: 'Exposed bedrock with no soil.', living: false },
  { id: 'regolith', name: 'Cratered regolith', description: 'Impact-shattered dust and rubble of an airless surface.', living: false },
  { id: 'lavaField', name: 'Lava fields', description: 'Fresh or molten volcanic rock.', living: false },
  { id: 'sulfurPlains', name: 'Sulfur plains', description: 'Sulfur and sulfur-dioxide frost around eruptions.', living: false },
  { id: 'saltFlat', name: 'Salt flats', description: 'White evaporite basins of vanished seas.', living: false },
  { id: 'hydrocarbonSea', name: 'Hydrocarbon seas', description: 'Lakes and seas of liquid methane and ethane.', living: false },
  { id: 'cloudDeck', name: 'Cloud deck', description: 'No surface: only the top of a deep atmosphere can be seen.', living: false },
];

export const ENV_HAZARD_DEFS: readonly EnvHazardDef[] = [
  { id: 'vacuum', name: 'Vacuum', description: 'Too little air to breathe or to keep liquids from boiling.', icon: 'planet' },
  { id: 'crushingPressure', name: 'Crushing pressure', description: 'Atmospheric pressure that crushes unprotected structures.', icon: 'planet' },
  { id: 'toxicAir', name: 'Toxic atmosphere', description: 'Gases that are poisonous at the surface pressure.', icon: 'pollution' },
  { id: 'extremeHeat', name: 'Extreme heat', description: 'Surface temperatures beyond what unprotected life survives.', icon: 'fire' },
  { id: 'extremeCold', name: 'Extreme cold', description: 'Cold that freezes water and most volatiles.', icon: 'climate' },
  { id: 'radiation', name: 'Surface radiation', description: 'Cosmic, stellar or magnetospheric radiation reaching the ground.', icon: 'atom' },
  { id: 'stellarFlares', name: 'Stellar flares', description: 'Frequent violent flares from an active star.', icon: 'star' },
  { id: 'volcanism', name: 'Volcanism', description: 'Frequent eruptions and lava flows.', icon: 'fire' },
  { id: 'quakes', name: 'Quakes', description: 'Strong, frequent seismic shaking.', icon: 'disaster' },
  { id: 'storms', name: 'Storms', description: 'Strong winds and heavy weather; the most violent reach hurricane force.', icon: 'climate' },
  { id: 'dustStorms', name: 'Dust storms', description: 'Planet-wide storms of fine abrasive dust.', icon: 'climate' },
  { id: 'acidRain', name: 'Acid rain', description: 'Corrosive precipitation.', icon: 'pollution' },
  { id: 'impacts', name: 'Impacts', description: 'High rate of meteorite and comet impacts.', icon: 'disaster' },
  { id: 'tidalStress', name: 'Tidal stress', description: 'Tides strong enough to flex the crust.', icon: 'globe' },
];
