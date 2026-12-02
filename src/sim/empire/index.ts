/** Empire mode (the simple game): see types.ts. */
export * from './types';
export {
  EMPIRE_DAYS_PER_SECOND, EMP_BUILDINGS, EMP_RESEARCH, EMP_RESOURCES, EMP_ROCKETS, EMP_SUITS, EMP_TELESCOPES, RESOURCE_IDS, resourceName,
} from './data';
export {
  advanceEmpire, attack, build, buildingViews, catalogue, colonize, colonyCost, createEmpire, economyView, empireClock,
  empireKnowledge, empireTimeRate, formatEmpireDate, formatTravel, goal, planetEnvironment, planetInfo, planetView, planetViews, researchViews, startResearch,
  validateEmpire, viewableSystems, winChance, yieldText,
} from './model';

import {
  attack, build, buildingViews, colonize, economyView, empireKnowledge, goal, planetInfo, planetView, planetViews, researchViews,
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
  build, startResearch, colonize, attack,
  economyView, buildingViews, researchViews, planetViews, planetView, planetInfo: (seed: string, id: string) => planetInfo(seed, id),
  knowledge: empireKnowledge, viewableSystems, goal, yieldText,
};
export type EmpireApi = typeof empireApi;
