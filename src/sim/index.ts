/** The simulation facade — the only door into the simulation (see sim/api.ts). */
import { advance } from './advance';
import { advanceEmpire, empireApi, empireClock, empireTimeRate } from './empire';
import type { SimApi } from './api';
import { applyCommand } from './commands';
import { ERAS } from './data/eras';
import { POLICIES } from './data/policies';
import { SCENARIOS } from './data/scenarios';
import { TECHS } from './data/techs';
import { UPGRADES } from './data/upgrades';
import { createGame } from './game';
import { bodyInfo, bodyVisual, economyView, playerCiv, societyView, techViews, upgradeViews } from './queries';
import { deserialize, serialize } from './serialize';
import { clock, timeRate } from './time';
import { getBody, getSystem } from './universe';
import { BIOME_DEFS, ENV_HAZARD_DEFS, PLANET_CLASSES, RESOURCE_DEFS } from './planetary/catalogs';
import {
  biomeView, bodyConditions, climateView, envHazards, knowledge, knowledgeLevel, observation, resourceView,
  speciesProfile, suitabilityView, systemView, systemViews,
} from './planetary/views';
import { LIFE_STAGES, LIFE_TARGET_REACH, SIGNATURE_DEFS } from './data/life';
import { PROGRAMME_EFFECT, PROGRAMME_TECH } from './life/commands';
import { alienCivView, alienCivViews, discoveries, lifeStats, lifeView, observedVisual, speciesView, speciesViews } from './life/views';
import { ANOMALY_DEFS, INFRASTRUCTURE_DEFS, MISSION_TYPES, SPACE_STAGES } from './data/space';
import {
  anomalyView, anomalyViews, explorationView, infrastructureViews, missionPlan, missionTargets, missionView, missionViews,
  populationSplit, settlementView, settlementViews, spaceProgress, spaceVisual,
} from './space/views';
import { COLONY_CHARTERS, DRIVE_TIERS, GALACTIC_EVENT_DEFS, TREATY_DEFS } from './data/galaxy';
import { galaxyInfo } from './galaxy/catalog';
import { charterBlock } from './galaxy/commands';
import {
  alienDiplomacyView, alienDiplomacyViews, galacticEventView, galacticEventViews, galaxyMap, galaxySystem, worldsView,
} from './galaxy/views';
import { GEO_MAP_MODES, blocViews, geoMap, geoNews, geoStatus, nationView, nationViews, relationView, territoryViews, warView, warViews } from './geo/views';

import { PLAYER_TREATY_DEFS, VICTORY_CONDITION_DEFS, defaultRules } from './data/multiplayer';
import { caretakerCommands, createMultiplayer, leaderboard, playerCivViews, playerProposalViews, viewerState } from './multiplayer';

export const sim: SimApi = {
  scenarios: SCENARIOS,
  eras: ERAS,
  upgrades: UPGRADES,
  techs: TECHS,
  policies: POLICIES,
  empire: empireApi,
  createGame,
  advance: (state, dt) => (state.empire ? advanceEmpire(state, dt) : advance(state, dt)),
  applyCommand,
  timeRate: (state, speed) => (state.empire ? empireTimeRate(speed) : timeRate(state, speed)),
  clock: (state, speed) => (state.empire ? empireClock(state, speed) : clock(state, speed)),
  system: (state, id) => getSystem(state.seed, id),
  body: (state, id) => getBody(state.seed, id),
  bodyVisual,
  bodyInfo,
  playerCiv,
  upgradeViews,
  techViews,
  economyView,
  societyView,
  geoMapModes: GEO_MAP_MODES,
  geoStatus,
  geoNews,
  territories: territoryViews,
  nationViews,
  nationView,
  relationView,
  blocViews,
  warViews,
  warView,
  geoMap,
  planetClasses: PLANET_CLASSES,
  resourceDefs: RESOURCE_DEFS,
  biomeDefs: BIOME_DEFS,
  envHazardDefs: ENV_HAZARD_DEFS,
  systemViews,
  systemView,
  knowledge,
  knowledgeLevel,
  observation,
  bodyConditions,
  climateView,
  biomeView,
  resourceView,
  envHazards,
  speciesProfile,
  suitabilityView,
  lifeStages: LIFE_STAGES,
  signatureDefs: SIGNATURE_DEFS,
  lifeProgramme: { techId: PROGRAMME_TECH, reachFactor: LIFE_TARGET_REACH, effect: PROGRAMME_EFFECT },
  lifeView,
  speciesViews,
  speciesView,
  alienCivViews,
  alienCivView,
  discoveries,
  lifeStats,
  observedVisual,
  missionTypes: MISSION_TYPES,
  infrastructureDefs: INFRASTRUCTURE_DEFS,
  anomalyDefs: ANOMALY_DEFS,
  spaceStages: SPACE_STAGES,
  missionTargets,
  missionPlan,
  missionViews,
  missionView,
  infrastructureViews,
  settlementViews,
  settlementView,
  populationSplit,
  anomalyViews,
  anomalyView,
  spaceProgress,
  explorationView,
  spaceVisual,
  driveTiers: DRIVE_TIERS,
  treatyDefs: TREATY_DEFS,
  colonyCharters: COLONY_CHARTERS,
  galacticEventDefs: GALACTIC_EVENT_DEFS,
  galaxyInfo: (state) => galaxyInfo(state.seed),
  galaxyMap,
  galaxySystem,
  worldsView,
  colonyCharterBlock: (state, civId, settlementId, charter) => {
    const civ = state.civs[civId];
    return civ ? charterBlock(state, civ, settlementId, charter) : 'Unknown civilization.';
  },
  alienDiplomacyViews,
  alienDiplomacyView,
  galacticEventViews,
  galacticEventView,
  playerTreatyDefs: PLAYER_TREATY_DEFS,
  victoryConditionDefs: VICTORY_CONDITION_DEFS,
  defaultRules,
  createMultiplayerGame: (opts, rules) => {
    const state = createGame(opts);
    state.multiplayer = createMultiplayer(state, rules);
    return state;
  },
  viewerState,
  caretakerCommands,
  leaderboard,
  playerCivViews,
  playerProposalViews,
  serialize,
  deserialize,
};
