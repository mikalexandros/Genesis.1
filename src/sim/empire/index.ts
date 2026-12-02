/** Empire mode (the simple game): see types.ts. */
export * from './types';
export {
  EMPIRE_DAYS_PER_SECOND, EMP_BUILDINGS, EMP_RESEARCH, EMP_RESOURCES, EMP_ROCKETS, EMP_SUITS, EMP_TELESCOPES, RESOURCE_IDS, resourceName,
  CARGO_PER_TRIP, buildingResources, miningCost, surveyCost,
} from './data';
export { EMP_SITE_BUILDINGS, SITE_BUILDING_IDS, bodyUse, siteHousing, type EmpBodyUse, type EmpSiteBuildingDef, type EmpSiteBuildingId } from './sites';
export {
  advanceEmpire, attack, build, buildSite, siteView, survey, startMining, stopMining, buildingViews, catalogue, colonize, colonyCost, createEmpire, economyView, empireClock,
  emigrate, empireKnowledge, empireTimeRate, livable, peopleView, formatEmpireDate, formatTravel, goal, planetEnvironment, planetInfo, planetView, planetViews, researchViews, startResearch,
  validateEmpire, viewableSystems, winChance, yieldText,
} from './model';

import {
  attack, build, buildSite, siteView, survey, startMining, stopMining, buildingViews, colonize, economyView, emigrate, empireKnowledge, goal, peopleView, planetInfo, planetView, planetViews, researchViews,
  startResearch, viewableSystems, yieldText,
} from './model';
import { EMP_BUILDINGS, EMP_RESEARCH, EMP_RESOURCES, EMP_ROCKETS, EMP_SUITS, EMP_TELESCOPES } from './data';

/** The Empire part of the simulation facade (`sim.empire`). Actions mutate the state and log events. */
export const empireApi = {
  buildings: EMP_BUILDINGS,
  research: EMP_RESEARCH,
  resources: EMP_RESOURCES,
  rockets: EMP_ROCKETS,
  telescopes: EMP_TELESCOPES,
  suits: EMP_SUITS,
  build, buildSite, siteView, startResearch, colonize, attack, survey, startMining, stopMining, emigrate, peopleView,
  economyView, buildingViews, researchViews, planetViews, planetView, planetInfo: (seed: string, id: string) => planetInfo(seed, id),
  knowledge: empireKnowledge, viewableSystems, goal, yieldText,
};
export type EmpireApi = typeof empireApi;
