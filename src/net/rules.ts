/**
 * Phase 8: the rules of a world as sentences (lobby, players panel). Generated from MultiplayerRules — never hand-written
 * claims — so what players read is what the server enforces. Numbers are formatted with core/format.
 */
import { formatNumber } from '../core/format';
import type { MultiplayerRules } from '../sim/types';
import { findVictoryCondition } from '../sim/data/multiplayer';
import { WAR } from '../sim/multiplayer/model';
import { DEFAULT_PROPOSAL_MIN_REAL_SECONDS } from '../sim/multiplayer/rules';

const SPEED_NAMES = ['paused', 'slow', 'normal', 'fast', 'fastest'];
const pct = (x: number): string => `${formatNumber(Math.round(x * 100))} %`;

/** Real hours before an absent player's slot is released (0 = never). */
export const releaseAfterHoursOf = (r: MultiplayerRules): number => r.caretaker.releaseAfterHours ?? (r.mode === 'persistent' ? 72 : 168);

export function describeRules(r: MultiplayerRules): string[] {
  const out: string[] = [];
  out.push(
    r.mode === 'competitive' ? 'Competitive: civilizations compete for the highest score; the leaderboard is visible to everyone.'
      : r.mode === 'cooperative' ? 'Cooperative: no war between players; everyone works toward the shared goals.'
        : r.mode === 'persistent' ? 'Persistent: the world keeps running on the server and is saved while nobody is online.'
          : 'Shared universe: every player develops their own civilization in the same universe.',
  );
  out.push(r.speed.policy === 'fixed' ? `Time runs at a fixed speed (${SPEED_NAMES[r.speed.level]}), set by the server.`
    : r.speed.policy === 'host' ? `The host sets the speed (at most ${SPEED_NAMES[r.speed.maxLevel]}).`
      : `Speed is the median of the online players' votes (at most ${SPEED_NAMES[r.speed.maxLevel]}); with an even number of votes it is the average of the two middle votes, rounded up, so no single player can stop time alone.`);
  if (r.speed.pauseWhenEmpty) out.push('Time stops while no player is online.');
  out.push(`Offline players' civilizations keep growing under a caretaker: research continues${r.caretaker.maxSpendShare > 0 ? `, at most ${pct(r.caretaker.maxSpendShare)} of the treasury per year goes to civil projects` : ''}; it never declares war, launches missions or makes proposals.`);
  if (r.catchUp.enabled) out.push(`Catch-up: a civilization whose score is at or below ${pct(r.catchUp.fullBelowShare)} of the leader's gets up to +${pct(r.catchUp.maxBonus)} research and income, shrinking to nothing as it closes the gap.`);
  out.push(`Action budget: ${formatNumber(r.budget.commandsPerMinute)} orders per minute (bursts of ${formatNumber(r.budget.burst)}), ${formatNumber(r.budget.maxOpenProposals)} open proposals per civilization, ${formatNumber(r.budget.chatPerMinute)} chat lines per minute.`);
  out.push('Unclaimed civilizations are run by the same caretaker and answer proposals by a fixed rule: peace always, treaties when trust is high enough, trades of at least equal value.');
  const releaseH = releaseAfterHoursOf(r);
  out.push(`A player may give up their civilization when leaving; leaving the lobby, or leaving without having given a single order, frees the slot (so does an hour away after such a claim).${releaseH > 0 ? ` A slot whose player stays away for ${formatNumber(releaseH)} hours is released: the civilization stays in the world under the AI and anyone may take it over.` : ''}`);
  if (r.caretaker.idleMinutes > 0) out.push(`A connected player who gives no orders for ${formatNumber(r.caretaker.idleMinutes)} minutes counts as away (caretaker) until they act again.`);
  out.push(r.pvpConflict ? `Players may declare war on each other (abstract conflict; not while a non-aggression pact or alliance is in force). The stronger side gains ground each year; a war ends by capitulation (${pct(WAR.reparations)} of the loser\'s treasury as reparations), by accepted peace, or in an armistice after ${formatNumber(WAR.maxYears)} years.` : 'Players cannot declare war on each other.');
  out.push('Astronomical knowledge is shared: what one civilization observes, all know.');
  out.push('Each new player founds a civilization on the most Earth-like free world of a nearby star; late joiners start at the era (and with the technologies) of the weakest active civilization. Earth (slot 1) keeps its nations, the alien-life search and alien diplomacy.');
  const minSec = r.proposalMinRealSeconds ?? DEFAULT_PROPOSAL_MIN_REAL_SECONDS;
  out.push(`Proposals stay open for ${formatNumber(r.proposalTtlYears)} game years, and at least ${minSec >= 120 ? `${formatNumber(Math.round(minSec / 60))} minutes` : `${formatNumber(minSec)} seconds`} of real time even at the fastest allowed speed (the time left is shown on each proposal).`);
  const capShare = r.transferCap !== undefined ? r.transferCap : r.mode === 'competitive' ? 0.1 : null;
  if (capShare !== null) out.push(`Trade limit: a civilization may receive at most ${pct(capShare)} of its own yearly output per game year through trades, net of what it gives in return (credits against its GDP, research and technologies against its research rate), so extra civilizations cannot feed one main civilization.`);
  for (const v of r.victory) {
    const def = findVictoryCondition(v.id);
    if (def) out.push(`Victory — ${def.name}: ${def.description} (target: ${def.targetLabel === 'calendar year' ? `year ${v.target}` : `${formatNumber(v.target)} ${def.targetLabel}`}).`);
  }
  return out;
}
