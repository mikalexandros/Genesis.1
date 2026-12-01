/**
 * Technology catalog, part three (Phase 4): observing other star systems and adapting to other
 * worlds. Observation technologies raise the reach stats (`observe*Ly`) that decide how much the
 * player knows about the planets of nearby stars; adaptation technologies raise the `adapt*` stats,
 * each the share of one suitability penalty they remove (sim/planetary/suitability.ts). Every entry
 * also has a small effect on the home civilization, so researching it always changes something now.
 * Entries are merged with the rest of the catalog by date (see techs.ts).
 */
import type { EffectDef, TechId } from '../types';
import { add, mul } from './stats';
import type { TechEntry } from './techsExpansion';

export const PLANETARY: TechEntry[] = [
  /* ------------------------------------------------------------ observation */
  {
    id: 'exoplanet-detection', name: 'Exoplanet Detection', domain: 'science', era: 'information', icon: 'eye', year: 1995,
    requires: ['computing', 'satellites'],
    effects: [add('observeDetectLy', 20), mul('research', 0.01)],
    description: 'Precise stellar wobbles and transits reveal planets around other stars: their orbits and sizes.',
    discoveryText: 'A star wobbles, a star dims for a few hours: other suns have planets. The nearest systems begin to fill with worlds.',
  },
  {
    id: 'space-telescopes', name: 'Space Telescope Spectroscopy', domain: 'space', era: 'information', icon: 'eye', year: 2021,
    requires: ['exoplanet-detection', 'space-station'],
    effects: [add('observeDetectLy', 15), add('observeSurveyLy', 6), mul('research', 0.02)],
    description: 'Infrared telescopes beyond the atmosphere read the light filtered through nearby planets\' air: composition, temperature, clouds.',
    discoveryText: 'Starlight that grazed another world\'s atmosphere carries its fingerprints. The nearest planets get climates and skies.',
  },
  {
    id: 'planet-imagers', name: 'Planet-Imaging Telescopes', domain: 'space', era: 'intelligence', icon: 'eye', year: 2070,
    requires: ['space-telescopes', 'materials'],
    effects: [add('observeDetectLy', 40), add('observeSurveyLy', 20), mul('research', 0.02)],
    description: 'Starshades and giant mirrors block a star\'s glare and photograph its planets directly.',
    discoveryText: 'Pale dots beside a masked star: for the first time, other worlds are photographed rather than inferred.',
  },
  {
    id: 'interferometers', name: 'Space Interferometer Arrays', domain: 'space', era: 'fusion', icon: 'satellite', year: 2130,
    requires: ['planet-imagers', 'orbital-industry'],
    effects: [add('observeSurveyLy', 30), add('observeExploreLy', 6), mul('research', 0.03)],
    description: 'Fleets of telescopes flying in formation act as one mirror kilometres wide, resolving continents on the nearest worlds.',
    discoveryText: 'A blurred map of another planet: oceans, ice caps, the colour of its land. The nearest worlds can be studied like our own.',
  },
  {
    id: 'gravity-lens', name: 'Solar Gravitational Lens', domain: 'space', era: 'interplanetary', icon: 'star', year: 2550,
    requires: ['interstellar-probes'],
    effects: [add('observeSurveyLy', 40), add('observeExploreLy', 40), mul('research', 0.05)],
    description: 'Telescopes 550 AU out use the Sun\'s gravity as a lens to map distant planets in detail.',
    discoveryText: 'The Sun itself becomes a telescope. Surfaces dozens of light-years away are mapped kilometre by kilometre.',
  },

  /* ------------------------------------------------------------ adaptation */
  {
    id: 'closed-ecology', name: 'Closed-Loop Life Support', domain: 'science', era: 'intelligence', icon: 'leaf', year: 2048,
    requires: ['synbio', 'space-station'],
    effects: [add('adaptAtmosphere', 0.2), add('adaptWater', 0.2), mul('resourceUse', -0.01)],
    description: 'Sealed systems that recycle air, water and food for years without resupply.',
    discoveryText: 'Air, water and food circulate in a closed loop. People can live where nothing outside would keep them alive.',
  },
  {
    id: 'pressure-habitats', name: 'Pressurised Habitats', domain: 'space', era: 'intelligence', icon: 'home', year: 2061,
    requires: ['lunar-base'],
    effects: [add('adaptPressure', 0.3), add('adaptCold', 0.1), mul('habitat', 0.01)],
    description: 'Inflatable and buried pressure vessels for living in vacuum or thin air.',
    discoveryText: 'Domes and buried halls hold an Earth atmosphere against the vacuum outside.',
  },
  {
    id: 'radiation-shielding', name: 'Radiation Shielding', domain: 'science', era: 'intelligence', icon: 'shield', year: 2066,
    requires: ['lunar-base'],
    effects: [add('adaptRadiation', 0.35), add('health', 0.002)],
    description: 'Regolith berms, water walls and active magnetic shields against cosmic rays and flares.',
    discoveryText: 'Water walls and magnetic fields turn deadly doses into tolerable ones.',
  },
  {
    id: 'thermal-engineering', name: 'Extreme-Climate Engineering', domain: 'industry', era: 'fusion', icon: 'climate', year: 2085,
    requires: ['materials'],
    effects: [add('adaptCold', 0.25), add('adaptHeat', 0.2), mul('climateDamage', -0.02)],
    description: 'Insulation, heat pumps and refrigeration that keep settlements liveable from polar night to desert noon.',
    discoveryText: 'Buildings and suits that shrug off a hundred degrees of frost or heat.',
  },
  {
    id: 'high-g-medicine', name: 'High-Gravity Medicine', domain: 'advanced', era: 'fusion', icon: 'heart', year: 2096,
    requires: ['bci', 'materials'],
    effects: [add('adaptHighGravity', 0.35), add('health', 0.002)],
    description: 'Powered exoskeletons and cardiovascular therapies for bodies under heavy gravity.',
    discoveryText: 'Exoskeletons and new drugs carry the weight: twice Earth\'s gravity becomes survivable for years.',
  },
  {
    id: 'isru', name: 'In-Situ Resource Utilisation', domain: 'space', era: 'fusion', icon: 'mining', year: 2108,
    requires: ['mars-outpost', 'asteroid-prospecting'],
    effects: [add('adaptResources', 0.35), add('adaptWater', 0.2), mul('resourceUse', -0.02)],
    description: 'Living off the land: water from ice, oxygen from rock, fuel from air, metals from regolith.',
    discoveryText: 'Settlements stop waiting for supply ships. Ice becomes water, rock becomes oxygen and steel.',
  },
  {
    id: 'low-g-physiology', name: 'Low-Gravity Physiology', domain: 'science', era: 'fusion', icon: 'heart', year: 2112,
    requires: ['mars-outpost', 'longevity'],
    effects: [add('adaptLowGravity', 0.4), add('health', 0.002)],
    description: 'Treatments that stop bone and muscle loss and let children grow up healthy in weak gravity.',
    discoveryText: 'Bones stay strong and hearts stay healthy at a third of Earth\'s gravity.',
  },
  {
    id: 'xenobiology', name: 'Xenobiology & Biocontainment', domain: 'science', era: 'fusion', icon: 'dna', year: 2115,
    requires: ['mars-outpost', 'synbio'],
    effects: [add('adaptBiology', 0.45), mul('epidemic', -0.03)],
    description: 'Biosafety, soil engineering and food crops for worlds whose chemistry and microbes are not our own.',
    discoveryText: 'Crops grow in alien soil and quarantines hold. Strange biospheres become neighbours rather than threats.',
  },
  {
    id: 'hazard-engineering', name: 'Hazard-Proof Construction', domain: 'industry', era: 'fusion', icon: 'shield', year: 2140,
    requires: ['materials', 'adaptive-coasts'],
    effects: [add('adaptHazards', 0.35), mul('disasterLoss', -0.04)],
    description: 'Structures that ride out quakes, eruptions, superstorms and impacts.',
    discoveryText: 'Cities that flex with quakes and shed superstorms: violent worlds become merely difficult.',
  },
  {
    id: 'genetic-adaptation', name: 'Genetic Adaptation', domain: 'advanced', era: 'interplanetary', icon: 'dna', year: 2235,
    requires: ['longevity', 'xenobiology', 'high-g-medicine'],
    effects: [
      add('adaptCold', 0.15), add('adaptHeat', 0.1), add('adaptHighGravity', 0.15), add('adaptLowGravity', 0.2),
      add('adaptRadiation', 0.15), add('adaptAtmosphere', 0.1), add('health', 0.003),
    ],
    description: 'Heritable changes that fit human bodies to other gravities, temperatures, air and radiation.',
    discoveryText: 'Humanity begins to diverge: children are born suited to the worlds they will live on.',
  },
  {
    id: 'atmosphere-processors', name: 'Atmosphere Processors', domain: 'advanced', era: 'interplanetary', icon: 'planet', year: 2270,
    requires: ['geoengineering'],
    effects: [add('adaptAtmosphere', 0.25), add('adaptPressure', 0.2), add('adaptHeat', 0.1), mul('carbonSink', 0.05)],
    description: 'Factories that crack, scrub and release gases on a planetary scale — the first step of terraforming.',
    discoveryText: 'Machines the size of towns begin to rewrite an atmosphere, molecule by molecule.',
  },
];

/** Observation and adaptation effects of technologies from the earlier catalogs (appended to their effects). */
export const PLANETARY_EXTRA_EFFECTS: Readonly<Record<TechId, EffectDef[]>> = {
  'space-station': [add('adaptLowGravity', 0.1)],
  'lunar-base': [add('adaptPressure', 0.1), add('adaptRadiation', 0.05)],
  'mars-outpost': [add('adaptCold', 0.1), add('adaptAtmosphere', 0.1), add('adaptHazards', 0.1)],
  'desalination': [add('adaptWater', 0.15)],
  'asteroid-mining': [add('adaptResources', 0.25)],
  'planetary-defence': [add('adaptHazards', 0.1)],
  'orbital-habitats': [add('adaptLowGravity', 0.2), add('adaptRadiation', 0.1)],
  'weather-control': [add('adaptHazards', 0.1)],
  'terraforming': [add('adaptAtmosphere', 0.3), add('adaptPressure', 0.2), add('adaptWater', 0.3), add('adaptCold', 0.2), add('adaptHeat', 0.15)],
  'interstellar-probes': [add('observeSurveyLy', 10), add('observeExploreLy', 15)],
  'stellar-shield': [add('adaptRadiation', 0.2)],
};
