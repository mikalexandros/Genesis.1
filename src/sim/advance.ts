/** The simulation step: sub-steps every civilization through all systems. */
import type { CivState, GameEvent, GameState, Years } from './types';
import * as balanceData from './data/balance';
import * as erasData from './data/eras';
import * as conditionsLib from './systems/conditions';
import type { Conditions } from './systems/conditions';
import * as developmentLib from './systems/development';
import * as disastersLib from './systems/disasters';
import * as environmentLib from './systems/environment';
import * as eventsLib from './systems/events';
import * as extLib from './systems/ext';
import * as historicLib from './systems/historic';
import * as historyLib from './systems/history';
import * as milestonesLib from './systems/milestones';
import * as populationLib from './systems/population';
import * as researchLib from './systems/research';
import * as societyLib from './systems/society';
import * as geoStepLib from './geo/step';
import * as lifeLib from './life/model';
import * as spaceLib from './space/model';
import * as galaxyLib from './galaxy/model';
import * as multiplayerLib from './multiplayer/model';

// Bindings read once at load: under the test runner's module transform every access to an imported name is a getter
// call, which made up much of the cost of a step in tests. (None of these modules imports this one.)
const { SUBSTEP_PACES } = balanceData;
const { eraById } = erasData;
const { evaluate } = conditionsLib;
const { AGE_EPSILON, completeUpgrades, nextCompletionAge } = developmentLib;
const { stepDisasters } = disastersLib;
const { stepEnvironment } = environmentLib;
const { boundLog } = eventsLib;
const { nextExpiryAge } = extLib;
const { checkSituations, stepHistoric } = historicLib;
const { recordHistory } = historyLib;
const { checkThresholds, snapshot } = milestonesLib;
const { stepPopulation, stepReserve } = populationLib;
const { stepResearch } = researchLib;
const { stepSociety } = societyLib;
const { nextGeoAge, stepGeo } = geoStepLib;
const { stepLife } = lifeLib;
const { stepSpace } = spaceLib;
const { stepGalaxy } = galaxyLib;
const { stepMultiplayer } = multiplayerLib;

function stepCiv(state: GameState, civ: CivState, c: Conditions, dt: number, ageBefore: number, due: boolean, out: GameEvent[]): void {
  civ.population = stepPopulation(civ.population, c.derived.carryingCapacity, c.intrinsicGrowth, dt);
  civ.resources.foodReserve = stepReserve(civ.resources.foodReserve, c.reserveFlow, c.reserveCapacity, dt);
  civ.treasury = Math.max(0, civ.treasury + c.derived.income * dt);
  stepResearch(state, civ, c.derived.researchRate * dt, out);
  stepSociety(civ, c.targets, dt);
  stepEnvironment(civ, c.rates, dt);
  if (due) completeUpgrades(state, civ, out);
  stepDisasters(state, civ, c.stats, ageBefore, out);
  stepHistoric(state, civ, c, ageBefore, out);
}

export function advance(state: GameState, dtYears: Years): GameEvent[] {
  const out: GameEvent[] = [];
  if (!(dtYears > 0) || !Number.isFinite(dtYears)) return out;
  const civs = Object.values(state.civs);
  if (civs.length === 0) {
    state.age += dtYears;
    stepLife(state, out);
    stepSpace(state, out);
    stepGalaxy(state, out);
    if (out.length) boundLog(state);
    return out;
  }
  const player = state.player.civId ? state.civs[state.player.civId] : undefined;
  // Thresholds are detected between consecutive evaluations; the stored derived values are the
  // evaluation of the state as the previous call left it.
  // Two snapshot buffers per civilization, swapped after every comparison.
  const before = civs.map((civ) => snapshot(civ));
  const spare = civs.map(() => snapshot(civs[0]));
  const conditions: Conditions[] = new Array(civs.length);
  // Discrete changes of the modifiers: project completions and the end of timed conditions.
  const nextChange = (): number => {
    let next = Infinity;
    for (const c of civs) next = Math.min(next, Math.min(nextCompletionAge(c), nextExpiryAge(c)));
    return next;
  };
  let nextDone = nextChange();
  let remaining = dtYears;

  // `hPrev` is the sub-step just taken (0 at the start of the call).
  const evaluateAll = (hPrev: number): void => {
    for (let i = 0; i < civs.length; i++) {
      const civ = civs[i];
      const old = conditions[i];
      let now = evaluate(civ);
      // Trapezoid correction of the two plain accumulators (treasury, research points): flows were
      // integrated at their start-of-step rate; add half the change over the step. Skipped across
      // discrete changes (new era, technology or upgrade level), where rates jump.
      if (hPrev > 0 && old.stats === now.stats) {
        civ.treasury = Math.max(0, civ.treasury + 0.5 * (now.derived.income - old.derived.income) * hPrev);
        const known = civ.research.completed.length;
        stepResearch(state, civ, 0.5 * (now.derived.researchRate - old.derived.researchRate) * hPrev, out);
        if (civ.research.completed.length !== known) now = evaluate(civ);
      }
      // Famine and unrest begin and end with the state as it is now; their consequences change it.
      if (checkSituations(state, civ, now, out)) now = evaluate(civ);
      conditions[i] = now;
      civ.derived = now.derived;
      const snap = snapshot(civ, spare[i]);
      checkThresholds(state, civ, before[i], snap, out);
      spare[i] = before[i];
      before[i] = snap;
    }
  };

  let h = 0;
  while (remaining > 1e-9) {
    evaluateAll(h);
    if (player) recordHistory(state, player);
    h = remaining;
    for (const civ of civs) h = Math.min(h, eraById(civ.era).paceYears * SUBSTEP_PACES);
    // Land exactly on the next project completion so effects start on time for any dt.
    const untilDone = nextDone - state.age;
    if (untilDone > AGE_EPSILON && untilDone < h) h = untilDone;
    // …and on the next geopolitics tick, so that nations move on a fixed grid of ages.
    const untilGeo = player ? nextGeoAge(state) - state.age : Infinity;
    if (untilGeo > AGE_EPSILON && untilGeo < h) h = untilGeo;
    // …and on the day the granaries run empty, so that hunger starts when it should.
    for (let i = 0; i < civs.length; i++) {
      const flow = conditions[i].reserveFlow;
      const untilEmpty = flow < 0 ? civs[i].resources.foodReserve / -flow : Infinity;
      if (untilEmpty > AGE_EPSILON && untilEmpty < h) h = untilEmpty;
    }
    const ageBefore = state.age;
    state.age += h;
    remaining -= h;
    const due = nextDone <= state.age + AGE_EPSILON;
    for (let i = 0; i < civs.length; i++) stepCiv(state, civs[i], conditions[i], h, ageBefore, due, out);
    // The nations of the home world: a tick may change the population (war) and the modifiers,
    // which are discrete changes — no trapezoid correction across them.
    if (player && stepGeo(state, player, out)) h = 0;
    // Alien civilizations and detection, on their own one-year grid (own random stream).
    stepLife(state, out);
    // Missions, orbital infrastructure, settlements (Phase 6), on their own grid and stream; a change of their
    // effects on the civilization is a discrete change of its modifiers (no trapezoid correction across it).
    if (stepSpace(state, out)) h = 0;
    // Galactic civilizations (Phase 7): diplomacy, expansion, remote colonies, large-scale events — own grid and stream;
    // treaty and event effects are discrete changes of the modifiers.
    if (stepGalaxy(state, out)) h = 0;
    // Phase 8: relations between player civilizations, wars, catch-up, victory (own grid and stream; null in singleplayer).
    if (state.multiplayer && stepMultiplayer(state, out)) h = 0;
    nextDone = nextChange();
  }
  evaluateAll(h);
  if (player) recordHistory(state, player);
  if (out.length) boundLog(state);
  return out;
}
