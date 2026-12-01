/**
 * Natural hazards. `chance` is the probability per roll (one roll per DISASTER_GRID_PACES of an
 * era) in the pre-industrial climate; `climate` raises the frequency per °C of warming and `sea`
 * per metre of sea-level rise. Losses are shares of what exists, scaled by the "disaster losses"
 * stat (preparedness), by the random magnitude and — for climate-driven hazards — by the warming.
 */
import type { IconId } from '../types';

export interface DisasterSpec {
  id: string;
  name: string;
  icon: IconId;
  chance: number;
  /** Relative increase of the frequency per °C of climate anomaly. */
  climate: number;
  /** Relative increase of the frequency per metre of sea-level rise. */
  sea: number;
  /** Multipliers on the base loss fraction. */
  lives: number;
  wealth: number;
  /** Years of stored food destroyed per unit of loss fraction (harvest failures). */
  food: number;
  /** Events of at least this magnitude (0..1) are followed by years of failed harvests. */
  harvestFailureFrom?: number;
  /** Biodiversity (0..1 points) and pollution (index points) changed per unit of loss fraction. */
  biodiversity: number;
  pollution: number;
  text: string;
}

export const DISASTERS: readonly DisasterSpec[] = [
  { id: 'drought', name: 'Great drought', icon: 'climate', chance: 0.05, climate: 0.5, sea: 0, lives: 1, wealth: 0.6, food: 15, biodiversity: 0.3, pollution: 0, harvestFailureFrom: 0.55,
    text: 'The rains fail for years on end and harvests wither' },
  { id: 'flood', name: 'Catastrophic floods', icon: 'water', chance: 0.05, climate: 0.35, sea: 0.5, lives: 0.8, wealth: 1.4, food: 6, biodiversity: 0, pollution: 0.5,
    text: 'Rivers and seas break their bounds and drown fields and towns' },
  { id: 'earthquake', name: 'Major earthquake', icon: 'disaster', chance: 0.04, climate: 0, sea: 0, lives: 1, wealth: 1.6, food: 0, biodiversity: 0, pollution: 0,
    text: 'The ground shakes whole cities into rubble' },
  { id: 'storm', name: 'Violent storms', icon: 'climate', chance: 0.05, climate: 0.4, sea: 0.2, lives: 0.6, wealth: 1.2, food: 4, biodiversity: 0, pollution: 0,
    text: 'A season of violent storms batters coasts and harvests' },
  { id: 'volcano', name: 'Volcanic winter', icon: 'fire', chance: 0.025, climate: 0, sea: 0, lives: 1.2, wealth: 0.5, food: 20, biodiversity: 0.5, pollution: 2, harvestFailureFrom: 0.3,
    text: 'Ash from a great eruption dims the sun and summers fail' },
  { id: 'wildfire', name: 'Great wildfires', icon: 'fire', chance: 0.035, climate: 0.7, sea: 0, lives: 0.3, wealth: 0.8, food: 2, biodiversity: 1.5, pollution: 1.5,
    text: 'Fires of unheard-of size burn through forests and settlements' },
];

export function findDisaster(id: string): DisasterSpec | undefined {
  return DISASTERS.find((d) => d.id === id);
}
