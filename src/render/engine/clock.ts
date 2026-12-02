/**
 * Visual clock. Simulated time may run at days or at millions of years per real second, so the
 * picture never follows it literally: orbital motion and spin run on their own capped clocks, and
 * all of them stand still while the game is paused.
 */
import { expStep } from './vec';
import { HOURS_PER_YEAR } from './system-model';

export interface ClockLimits {
  /** Upper bound on orbital visual time, years per real second. */
  orbitCapYearsPerSec: number;
  /** Rotation period (hours, positive) of the body whose spin sets the pace. */
  spinReferenceHours: number;
  /** Follow simulated time exactly (no caps): one game day = one turn of Earth. */
  realTime?: boolean;
}

/** Real seconds one revolution of the pace-setting orbit may take at the very least. */
export const FASTEST_ORBIT_SECONDS = 50;
/** A planet's own year when it is the focus: the lighting must drift, not sweep. */
export const FOCUS_YEAR_SECONDS = 600;
/** A tidally locked moon in focus turns once per orbit, so its orbit takes the calm spin pace. */
export const LOCKED_FOCUS_ORBIT_SECONDS = 110;

/** Real seconds per rotation of the focused body: 150 s at a slow simulation, 90 s at an extreme one. */
export function spinSecondsPerTurn(simRate: number): number {
  const t = Math.min(1, Math.max(0, (Math.log10(Math.max(simRate, 1e-12)) + 2) / 6));
  return 150 - 60 * t;
}

export class VisualClock {
  /** Years of orbital visual time (drives core/orbits.ts positions). */
  orbitYears = 0;
  /** Hours of rotational visual time (drives spin of bodies that are not tidally locked). */
  spinHours = 0;
  /** Seconds of visual time for clouds, shimmer and other surface animation. */
  seconds = 0;
  /** Current smoothed rates, exposed for inspection. */
  orbitRate = 0;
  spinRate = 0;

  advance(dtReal: number, simRate: number, limits: ClockLimits): void {
    if (!(simRate > 0) || !(dtReal > 0)) {
      // Paused: everything stands still immediately; rates restart from rest on resume.
      this.orbitRate = 0;
      this.spinRate = 0;
      return;
    }
    const orbitTarget = limits.realTime ? simRate : Math.min(simRate, limits.orbitCapYearsPerSec);
    const spinTarget = limits.realTime ? simRate * HOURS_PER_YEAR : Math.min(simRate * HOURS_PER_YEAR, limits.spinReferenceHours / spinSecondsPerTurn(simRate));
    // Ease rate changes (resume, focus change) so nothing lurches.
    const k = expStep(dtReal, 0.6);
    this.orbitRate += (orbitTarget - this.orbitRate) * k;
    this.spinRate += (spinTarget - this.spinRate) * k;
    this.orbitYears += this.orbitRate * dtReal;
    this.spinHours += this.spinRate * dtReal;
    this.seconds += dtReal;
  }

  reset(): void {
    this.orbitYears = 0;
    this.spinHours = 0;
    this.seconds = 0;
    this.orbitRate = 0;
    this.spinRate = 0;
  }
}
