/** Time control and the calendar. */
import { formatCalendar, formatDuration, formatUniverseAge } from '../core/format';
import type { ClockView, EraDef, GameState, SpeedLevel } from './types';
import { ERAS, findEra } from './data/eras';

/** Multiplier of each speed level on the Normal rate. */
export const SPEED_FACTORS: readonly number[] = [0, 0.25, 1, 4, 20];
/** At Normal speed one era pace passes in this many real seconds. */
export const SECONDS_PER_PACE = 10;

export function currentEra(state: GameState): EraDef {
  const civ = state.player.civId ? state.civs[state.player.civId] : undefined;
  return (civ && findEra(civ.era)) || ERAS[0];
}

export function timeRate(state: GameState, speed: SpeedLevel): number {
  return (currentEra(state).paceYears / SECONDS_PER_PACE) * (SPEED_FACTORS[speed] ?? 0);
}

export function clock(state: GameState, speed: SpeedLevel): ClockView {
  const era = currentEra(state);
  const rate = timeRate(state, speed);
  // Calendar labels are rounded when whole centuries pass every second.
  const resolution = Math.pow(10, Math.max(0, Math.floor(Math.log10(era.paceYears / 20))));
  return {
    primary: formatCalendar(state.age, resolution),
    secondary: `Universe age ${formatUniverseAge(state.age)}`,
    eraName: era.name,
    rateText: rate > 0 ? `1 s = ${formatDuration(rate)}` : 'Paused',
  };
}
