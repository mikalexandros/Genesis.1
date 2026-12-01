/**
 * Player actions in geopolitics. Each action is described by one plan — what it costs, whether
 * the nations concerned accept it, what it will do and what it costs beyond money — and the same
 * plan is used to validate and apply the command and to describe it to the player, so the UI can
 * never promise something the simulation does not do.
 */
import { clamp } from '../../core/math';
import { formatMoney } from '../../core/format';
import type { CivState, CommandResult, GameEvent, GameState, GeoActionView, GeoCommand, GeoState, IconId, PairState, WarState } from '../types';
import * as G from '../data/geo';
import { findTech } from '../data/techs';
import { refreshDerived } from '../systems/conditions';
import { blocMasks, contextOf, infoOf, markHot, nationIndex, opennessGap, pairIndex, relationTargets, touchBlocs, worldAggregates } from './model';
import { refreshWorld } from './step';
import { geoEvent, peaceChance, warBalance, warSides } from './war';

interface Plan {
  /** Pairs whose facts the action changes: their opinion and tension respond at once (see `settleAfter`). */
  pairs?: PairState[];
  label: string;
  icon: IconId;
  cost: number;
  reason: string | null;
  effects: string[];
  tradeOffs: string[];
  run: (out: GameEvent[]) => void;
}

const pts = (x: number): string => `${x >= 0 ? '+' : '−'}${Math.abs(Math.round(x * 100))} pts`;
const pct = (x: number, digits = 1): string => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(digits)}%`;

/** ¤ for an action involving nations with the given combined share of world output. */
export function actionCost(civ: CivState, weight: number, scale = 1): number {
  return G.COST_SHARE * civ.derived.gdp * (0.3 + 3 * Math.sqrt(Math.max(0, weight))) * scale;
}

function blocked(label: string, icon: IconId, reason: string): Plan {
  return { label, icon, cost: 0, reason, effects: [], tradeOffs: [], run: () => undefined };
}

function warBetween(geo: GeoState, i: number, j: number): WarState | undefined {
  return geo.wars.find((w) => (w.attacker.leader === i && w.defender.leader === j) || (w.attacker.leader === j && w.defender.leader === i));
}

/** Share of the world's potential trade that one pair accounts for. */
function pairWeight(geo: GeoState, pair: PairState): number {
  let total = 0;
  for (const p of geo.pairs) total += Math.sqrt(geo.nations[p.a].gdpShare * geo.nations[p.b].gdpShare);
  return total > 0 ? Math.sqrt(geo.nations[pair.a].gdpShare * geo.nations[pair.b].gdpShare) / total : 0;
}

function plan(state: GameState, civ: CivState, cmd: GeoCommand): Plan {
  const geo = state.geo!;
  const info = infoOf(geo);
  const nations = geo.nations;
  const find = (id: string): number => nationIndex(geo, id);
  const sides = warSides(geo, info.n);

  const twoNations = (label: string, icon: IconId, a: string, b: string): { i: number; j: number; pair: PairState; fail?: undefined } | { fail: Plan } => {
    const i = find(a), j = find(b);
    if (i < 0 || j < 0) return { fail: blocked(label, icon, `Unknown nation "${i < 0 ? a : b}".`) };
    if (i === j) return { fail: blocked(label, icon, 'Two different nations are needed.') };
    const p = pairIndex(geo, i, j);
    if (p < 0) return { fail: blocked(label, icon, `${nations[i].name} and ${nations[j].name} have no direct dealings with each other.`) };
    return { i, j, pair: geo.pairs[p] };
  };

  switch (cmd.type) {
    case 'geo.home': {
      const label = cmd.nationId === null ? 'View the world as humanity' : `Adopt the point of view of ${nations[find(cmd.nationId)]?.name ?? cmd.nationId}`;
      if (cmd.nationId !== null && find(cmd.nationId) < 0) return blocked(label, 'eye', `Unknown nation "${cmd.nationId}".`);
      return {
        label, icon: 'eye', cost: 0, reason: null,
        effects: ['Events involving the home nation are reported as notable news', 'Views mark the home nation'],
        tradeOffs: [], run: () => { geo.homeId = cmd.nationId; },
      };
    }
    case 'geo.trade': {
      const label = 'Broker a trade agreement';
      const r = twoNations(label, 'trade', cmd.a, cmd.b);
      if (r.fail) return r.fail;
      const { i, j, pair } = r;
      const A = nations[i], B = nations[j];
      let reason: string | null = null;
      if (pair.trade) reason = `${A.name} and ${B.name} already have a trade agreement.`;
      else if (warBetween(geo, i, j)) reason = `${A.name} and ${B.name} are at war.`;
      else if (A.embargo || B.embargo) reason = `${A.embargo ? A.name : B.name} is under embargo.`;
      else if (pair.opinion < G.ACCEPT_TRADE) reason = `${A.name} and ${B.name} are on too poor terms (opinion ${pts(pair.opinion)}; ${pts(G.ACCEPT_TRADE)} or better is needed). Mediate first.`;
      const gain = G.WORLD_TRADE_GAIN * pairWeight(geo, pair);
      return {
        label, icon: 'trade', cost: actionCost(civ, A.gdpShare + B.gdpShare), reason, pairs: [pair],
        effects: ['Opinion between them +15 pts and tension −8 pts as the agreement takes hold', `World trade integration rises: economic productivity ${pct(gain, 2)}`,
          'Both gain from trade (potential output up to +12% for a nation whose every partner trades with it) and technology spreads to the less advanced partner'],
        tradeOffs: ['Lapses if their relations sour (opinion below −25 pts) and is suspended by an embargo or war', 'The gain to the world is lost again if it lapses'],
        run: (out) => {
          pair.trade = true;
          geoEvent(state, out, { topic: 'trade', icon: 'trade', nations: [i, j], always: true, title: `Trade agreement brokered: ${A.name} and ${B.name}`, text: `At humanity's urging, ${A.name} and ${B.name} have signed a trade agreement.` });
        },
      };
    }
    case 'geo.science': {
      const label = 'Broker a scientific partnership';
      const r = twoNations(label, 'science', cmd.a, cmd.b);
      if (r.fail) return r.fail;
      const { i, j, pair } = r;
      const A = nations[i], B = nations[j];
      let reason: string | null = null;
      if (pair.science) reason = `${A.name} and ${B.name} already have a scientific partnership.`;
      else if (!civ.research.completed.includes(G.GEO_SCIENCE_TECH)) reason = `Requires ${findTech(G.GEO_SCIENCE_TECH)?.name ?? G.GEO_SCIENCE_TECH}.`;
      else if (warBetween(geo, i, j)) reason = `${A.name} and ${B.name} are at war.`;
      else if (pair.opinion < G.ACCEPT_SCIENCE) reason = `${A.name} and ${B.name} do not trust each other enough (opinion ${pts(pair.opinion)}; ${pts(G.ACCEPT_SCIENCE)} or better is needed).`;
      const gain = G.WORLD_SCIENCE_GAIN * pairWeight(geo, pair);
      return {
        label, icon: 'science', cost: actionCost(civ, A.gdpShare + B.gdpShare), reason, pairs: [pair],
        effects: ['Opinion between them +10 pts as the partnership takes hold', `World scientific cooperation rises: research output ${pct(gain, 2)}`, 'Both nations\' technology level rises (up to +5 pts with four partnerships)'],
        tradeOffs: ['Lapses if mistrust returns (opinion below −15 pts)', 'Technology is also military capability: a partner that becomes a rival keeps what it learned'],
        run: (out) => {
          pair.science = true;
          geoEvent(state, out, { topic: 'science', icon: 'science', nations: [i, j], always: true, title: `Scientific partnership brokered: ${A.name} and ${B.name}`, text: `${A.name} and ${B.name} will share research and exchange scholars.` });
        },
      };
    }
    case 'geo.end': {
      const label = cmd.what === 'trade' ? 'End the trade agreement' : 'End the scientific partnership';
      const icon: IconId = cmd.what === 'trade' ? 'trade' : 'science';
      const r = twoNations(label, icon, cmd.a, cmd.b);
      if (r.fail) return r.fail;
      const { i, j, pair } = r;
      const A = nations[i], B = nations[j];
      const has = cmd.what === 'trade' ? pair.trade : pair.science;
      const loss = (cmd.what === 'trade' ? G.WORLD_TRADE_GAIN : G.WORLD_SCIENCE_GAIN) * pairWeight(geo, pair);
      return {
        label, icon, cost: 0, reason: has ? null : `${A.name} and ${B.name} have no such agreement.`, pairs: [pair],
        effects: [`Opinion between them ${cmd.what === 'trade' ? '−15' : '−10'} pts over time`],
        tradeOffs: [`${cmd.what === 'trade' ? 'Economic productivity' : 'Research output'} ${pct(-loss, 2)}`, 'They may sign again on their own if they stay on good terms'],
        run: (out) => {
          if (cmd.what === 'trade') pair.trade = false; else pair.science = false;
          geoEvent(state, out, { topic: cmd.what, icon, nations: [i, j], always: true, title: `${cmd.what === 'trade' ? 'Trade agreement' : 'Scientific partnership'} ended: ${A.name} and ${B.name}`, text: `The agreement between ${A.name} and ${B.name} has been wound up.` });
        },
      };
    }
    case 'geo.alliance.form': {
      const label = 'Found a defensive alliance';
      const r = twoNations(label, 'shield', cmd.a, cmd.b);
      if (r.fail) return r.fail;
      const { i, j, pair } = r;
      const A = nations[i], B = nations[j];
      const [mil] = blocMasks(geo, info.n);
      let reason: string | null = null;
      if ((mil[i] & mil[j]) !== 0) reason = `${A.name} and ${B.name} are already allies.`;
      else if (sides[i] !== 0 || sides[j] !== 0) reason = 'Alliances cannot be founded while one of the two is at war.';
      else if (geo.blocs.filter((b) => b.kind === 'military').length >= G.MAX_BLOCS_PER_KIND) reason = 'The world already has as many alliances as it can keep track of.';
      else if (pair.opinion < G.ACCEPT_ALLIANCE) reason = `${A.name} and ${B.name} are not close enough (opinion ${pts(pair.opinion)}; ${pts(G.ACCEPT_ALLIANCE)} or better is needed).`;
      return {
        label, icon: 'shield', cost: actionCost(civ, A.gdpShare + B.gdpShare, 1.5), reason, pairs: [pair],
        effects: ['Opinion between them +35 pts and tension −25 pts as the alliance takes hold', 'Neither can go to war with the other', 'If one is attacked, the other joins its defence'],
        tradeOffs: ['A war against one now draws in the other: conflicts widen', 'Members leave on their own if they become estranged'],
        run: (out) => {
          const bloc = { id: geo.nextId++, name: `${A.name}–${B.name} Pact`, kind: 'military' as const, members: [i, j].sort((x, y) => x - y), foundedAge: state.age };
          geo.blocs.push(bloc);
          touchBlocs(geo);
          geoEvent(state, out, { topic: 'alliance', icon: 'shield', nations: [i, j], blocId: bloc.id, always: true, severity: 'notable', title: `New alliance: ${bloc.name}`, text: `${A.name} and ${B.name} have pledged to defend each other.` });
        },
      };
    }
    case 'geo.alliance.join': {
      const bloc = geo.blocs.find((b) => b.id === cmd.blocId);
      const i = find(cmd.nationId);
      const label = `Join ${bloc?.name ?? 'the bloc'}`;
      const icon: IconId = bloc?.kind === 'economic' ? 'trade' : 'shield';
      if (!bloc) return blocked(label, icon, 'That bloc no longer exists.');
      if (i < 0) return blocked(label, icon, `Unknown nation "${cmd.nationId}".`);
      const N = nations[i];
      let sum = 0, count = 0, worst = 1;
      for (const m of bloc.members) {
        const p = pairIndex(geo, i, m);
        if (p < 0) continue;
        sum += geo.pairs[p].opinion; count++; worst = Math.min(worst, geo.pairs[p].opinion);
      }
      let reason: string | null = null;
      if (bloc.members.includes(i)) reason = `${N.name} is already a member of ${bloc.name}.`;
      else if (sides[i] !== 0) reason = `${N.name} is at war.`;
      else if (count === 0) reason = `${N.name} has no dealings with any member of ${bloc.name}.`;
      else if (sum / count < G.ACCEPT_JOIN) reason = `The members of ${bloc.name} are not willing (mean opinion ${pts(sum / count)}; ${pts(G.ACCEPT_JOIN)} or better is needed).`;
      else if (worst < -0.3) reason = `A member of ${bloc.name} is hostile to ${N.name} and vetoes its accession.`;
      const military = bloc.kind === 'military';
      return {
        label, icon, cost: actionCost(civ, N.gdpShare, military ? 1.5 : 1), reason,
        effects: military
          ? ['Opinion with every member +35 pts and tension −25 pts over time', 'The members defend it if it is attacked, and it defends them']
          : ['Opinion with every member +15 pts over time', 'Members readily sign trade agreements and scientific partnerships with it'],
        tradeOffs: military ? ['It is drawn into the wars of every member that is attacked'] : ['It leaves again if it becomes estranged from the members'],
        run: (out) => {
          bloc.members.push(i);
          bloc.members.sort((x, y) => x - y);
          touchBlocs(geo);
          geoEvent(state, out, { topic: 'alliance', icon, nations: [i], blocId: bloc.id, always: true, severity: 'notable', title: `${N.name} joins ${bloc.name}`, text: `${N.name} has been admitted to ${bloc.name}.` });
        },
      };
    }
    case 'geo.alliance.leave': {
      const bloc = geo.blocs.find((b) => b.id === cmd.blocId);
      const i = find(cmd.nationId);
      const label = `Leave ${bloc?.name ?? 'the bloc'}`;
      if (!bloc) return blocked(label, 'diplomacy', 'That bloc no longer exists.');
      if (i < 0) return blocked(label, 'diplomacy', `Unknown nation "${cmd.nationId}".`);
      const N = nations[i];
      return {
        label, icon: 'diplomacy', cost: 0, reason: bloc.members.includes(i) ? null : `${N.name} is not a member of ${bloc.name}.`,
        effects: [`${N.name} is no longer bound by ${bloc.name}`],
        tradeOffs: bloc.kind === 'military'
          ? ['Opinion with the members −35 pts and tension +25 pts over time', 'It faces its enemies alone', ...(bloc.members.length <= 2 ? [`${bloc.name} dissolves`] : [])]
          : ['Opinion with the members −15 pts over time', ...(bloc.members.length <= 2 ? [`${bloc.name} dissolves`] : [])],
        run: (out) => {
          bloc.members = bloc.members.filter((m) => m !== i);
          touchBlocs(geo);
          geoEvent(state, out, { topic: 'alliance', icon: 'diplomacy', nations: [i], blocId: bloc.id, always: true, severity: 'notable', title: `${N.name} leaves ${bloc.name}`, text: `${N.name} has withdrawn from ${bloc.name}.` });
          if (bloc.members.length < 2) geo.blocs = geo.blocs.filter((b) => b !== bloc);
        },
      };
    }
    case 'geo.mediate': {
      const label = 'Mediate';
      const r = twoNations(label, 'diplomacy', cmd.a, cmd.b);
      if (r.fail) return r.fail;
      const { i, j, pair } = r;
      const A = nations[i], B = nations[j];
      const war = warBetween(geo, i, j);
      const cost = actionCost(civ, A.gdpShare + B.gdpShare, war ? 2 : 1);
      if (war) {
        const before = peaceChance(geo, war);
        const strength = Math.min(1, war.mediation + G.MEDIATION_STRENGTH);
        const after = clamp(before + 0.35 * (strength - war.mediation), 0, 0.9);
        return {
          label: 'Mediate a peace', icon: 'diplomacy', cost, reason: war.mediation > 0.5 ? 'Peace talks are already being mediated.' : war.ticks < 1 ? 'Neither side will talk before the first campaign has been fought.' : null,
          effects: [`Chance of a negotiated peace after the next campaign: ${Math.round(before * 100)}% → ${Math.round(after * 100)}%`, 'After the war, the mediation keeps lowering tension between them'],
          tradeOffs: ['The effort fades by 30% with every campaign', 'Peace is made on the terms the front dictates: whoever is ahead keeps its gains'],
          run: (out) => {
            war.mediation = strength;
            geoEvent(state, out, { topic: 'diplomacy', icon: 'diplomacy', nations: [i, j], warId: war.id, always: true, title: `Peace talks: ${war.name}`, text: `Mediators have brought ${A.name} and ${B.name} to the table.` });
          },
        };
      }
      return {
        label, icon: 'diplomacy', cost, reason: pair.mediation > 0.5 ? 'Mediation between them is already under way.' : null, pairs: [pair],
        effects: [`Tension between them ${pts(-0.2 * G.MEDIATION_STRENGTH)} and opinion ${pts(0.2 * G.MEDIATION_STRENGTH)} while it lasts`, 'Makes trade agreements and dispute negotiations possible sooner'],
        tradeOffs: ['Fades over about eight years (at today\'s pace) unless the causes of the tension are removed'],
        run: (out) => {
          pair.mediation = Math.min(1, pair.mediation + G.MEDIATION_STRENGTH);
          geoEvent(state, out, { topic: 'diplomacy', icon: 'diplomacy', nations: [i, j], always: true, title: `Mediation: ${A.name} and ${B.name}`, text: `Envoys are working to lower the tension between ${A.name} and ${B.name} (now ${Math.round(pair.tension * 100)}%).` });
        },
      };
    }
    case 'geo.negotiate': {
      const label = 'Sponsor dispute negotiations';
      const r = twoNations(label, 'diplomacy', cmd.a, cmd.b);
      if (r.fail) return r.fail;
      const { i, j, pair } = r;
      const A = nations[i], B = nations[j];
      const what = pair.disputeName ? `the dispute over ${pair.disputeName}` : 'their territorial dispute';
      let reason: string | null = null;
      if (pair.dispute <= 0) reason = `${A.name} and ${B.name} have no territorial dispute.`;
      else if (warBetween(geo, i, j)) reason = `${A.name} and ${B.name} are at war: mediate a peace first.`;
      else if (pair.opinion < -0.3) reason = `${A.name} and ${B.name} are too hostile to sit down together (opinion ${pts(pair.opinion)}; −30 pts or better is needed). Mediate first.`;
      const after = pair.dispute - 0.35 <= 0.1 ? 0 : pair.dispute - 0.35;
      return {
        label, icon: 'diplomacy', cost: actionCost(civ, A.gdpShare + B.gdpShare, 1 + pair.dispute), reason, pairs: [pair],
        effects: [after === 0 ? `Settles ${what} for good` : `Severity of ${what}: ${Math.round(pair.dispute * 100)}% → ${Math.round(after * 100)}%`,
          `Tension between them ${pts(-0.7 * (pair.dispute - after))} and opinion ${pts(0.55 * (pair.dispute - after))} over time`],
        tradeOffs: ['The more severe the dispute, the more it costs to move'],
        run: (out) => {
          pair.dispute = after;
          if (after === 0) pair.disputeName = '';
          geoEvent(state, out, {
            topic: 'dispute', icon: 'diplomacy', nations: [i, j], always: true, severity: after === 0 ? 'notable' : 'info',
            title: after === 0 ? `Dispute settled: ${A.name} and ${B.name}` : `Negotiations: ${A.name} and ${B.name}`,
            text: after === 0 ? `Sponsored negotiations have ended ${what}.` : `Sponsored negotiations have narrowed ${what}; it is not yet settled.`,
          });
        },
      };
    }
    case 'geo.sanction': {
      const i = find(cmd.nationId);
      const label = cmd.on ? 'Impose a world embargo' : 'Lift the embargo';
      if (i < 0) return blocked(label, 'defense', `Unknown nation "${cmd.nationId}".`);
      const N = nations[i];
      const before = worldAggregates(geo).integration;
      N.embargo = !N.embargo;
      const delta = worldAggregates(geo).integration - before;
      N.embargo = !N.embargo;
      const productivity = G.WORLD_TRADE_GAIN * delta;
      if (!cmd.on) {
        return {
          label, icon: 'defense', cost: 0, reason: N.embargo ? null : `${N.name} is not under embargo.`,
          effects: ['Sanctions fade over about five years (at today\'s pace); its trade agreements resume', `Economic productivity ${pct(productivity, 2)}`],
          tradeOffs: ['The pressure on it is gone'],
          run: (out) => {
            N.embargo = false;
            geoEvent(state, out, { topic: 'sanction', icon: 'diplomacy', nations: [i], always: true, title: `Embargo on ${N.name} lifted`, text: `The world embargo on ${N.name} has been lifted.` });
          },
        };
      }
      return {
        label, icon: 'defense', cost: actionCost(civ, N.gdpShare, 0.5), reason: N.embargo ? `${N.name} is already under embargo.` : null,
        effects: [`Sanctions on ${N.name} rise to ${Math.round(G.EMBARGO_STRENGTH * 100)}% strength: its potential output ${pct(-0.4 * G.EMBARGO_STRENGTH, 0)}, its stability ${pts(-0.25 * G.EMBARGO_STRENGTH)}`,
          'In war, its supply is cut and its people tire sooner', 'Its trade agreements are suspended'],
        tradeOffs: [`World trade integration falls: economic productivity ${pct(productivity, 2)}`, 'Its opinion of every partner falls by 10 pts', 'An unstable nation is a more dangerous neighbour: tension on its borders rises as its stability falls'],
        run: (out) => {
          N.embargo = true;
          geoEvent(state, out, { topic: 'sanction', icon: 'defense', nations: [i], always: true, severity: 'notable', title: `World embargo on ${N.name}`, text: `Humanity has closed its markets to ${N.name}.` });
        },
      };
    }
    case 'geo.support': {
      const war = geo.wars.find((w) => w.id === cmd.warId);
      const label = 'Fund and supply this side';
      if (!war) return blocked(label, 'military', 'That war is over.');
      if (cmd.side !== 'attacker' && cmd.side !== 'defender') return blocked(label, 'military', 'Choose the attacker or the defender.');
      const side = war[cmd.side];
      const L = nations[side.leader];
      const ctx = contextOf(geo, civ);
      const before = warBalance(geo, info, ctx, war).advantage;
      const was = side.support;
      side.support = Math.min(1.5, was + G.SUPPORT_STEP);
      const after = warBalance(geo, info, ctx, war).advantage;
      const next = side.support;
      side.support = was;
      return {
        label: `Fund and supply ${L.name}`, icon: 'military', cost: actionCost(civ, L.gdpShare, 3), reason: was > 1 ? `${L.name} cannot absorb more support right now.` : null,
        effects: [`Net advantage in the war (above 0 favours the attackers): ${before.toFixed(2)} → ${after.toFixed(2)}`, `${L.name}'s war economy and supply are strengthened`],
        tradeOffs: ['Support is used up: it fades by 40% with every campaign', 'Evening the odds makes a war longer and costlier in lives; tipping them makes it shorter'],
        run: (out) => {
          side.support = next;
          geoEvent(state, out, { topic: 'war', icon: 'military', nations: [side.leader], warId: war.id, always: true, title: `Support for ${L.name}`, text: `Money and supplies are flowing to ${L.name} in the ${war.name}.` });
        },
      };
    }
    case 'geo.invest': {
      const i = find(cmd.nationId);
      const label = 'Invest in development';
      if (i < 0) return blocked(label, 'infrastructure', `Unknown nation "${cmd.nationId}".`);
      const N = nations[i];
      const next = Math.min(1, N.aid + G.AID_STEP);
      return {
        label: `Invest in ${N.name}`, icon: 'infrastructure', cost: actionCost(civ, N.popShare, 2), reason: N.aid > 0.75 ? `The investment programme in ${N.name} is already at full scale.` : null,
        effects: [`While it lasts: capital grows about ${pct(0.02 * next, 1)} per year faster, infrastructure ${pts(0.15 * next)}, stability ${pts(0.1 * next)}`, 'A richer, steadier nation is a better trade partner and a calmer neighbour'],
        tradeOffs: ['Fades over about fifteen years (at today\'s pace)', 'A stronger economy also pays for stronger armed forces'],
        run: (out) => {
          N.aid = next;
          geoEvent(state, out, { topic: 'nation', icon: 'infrastructure', nations: [i], always: true, title: `Investment in ${N.name}`, text: `A development programme has begun in ${N.name}.` });
        },
      };
    }
    default:
      return blocked('Unknown action', 'diplomacy', `Unknown command "${(cmd as { type?: string }).type}".`);
  }
}

/** How far a relation moves toward its new footing on the day an agreement is made: the rest follows with time. */
const IMMEDIATE = 0.5;

/** After an action has changed the facts of some pairs, their opinion and tension respond at once, part of the way. */
function settleAfter(geo: GeoState, civ: CivState, pairs: readonly PairState[]): void {
  const info = infoOf(geo);
  const ctx = contextOf(geo, civ);
  const [mil, eco] = blocMasks(geo, info.n);
  const out = new Float64Array(2);
  for (const pair of pairs) {
    const A = geo.nations[pair.a], B = geo.nations[pair.b];
    if (warBetween(geo, pair.a, pair.b)) continue;
    relationTargets(pair, A, B, info, opennessGap(A, B), ctx.friction, (mil[pair.a] & mil[pair.b]) !== 0, (eco[pair.a] & eco[pair.b]) !== 0, out);
    pair.opinion += (out[0] - pair.opinion) * IMMEDIATE;
    pair.tension += (out[1] - pair.tension) * IMMEDIATE;
    markHot(geo, pairIndex(geo, pair.a, pair.b));
  }
}

export function isGeoCommand(cmd: { type: string }): cmd is GeoCommand {
  return typeof cmd.type === 'string' && cmd.type.startsWith('geo.');
}

export function applyGeoCommand(state: GameState, civ: CivState, cmd: GeoCommand): CommandResult {
  if (!state.geo) return { ok: false, error: 'There are no states yet: geopolitics begins with the first cities.' };
  if (civ.id !== state.player.civId) return { ok: false, error: 'Only the civilization of the home world can act in its geopolitics.' };
  const p = plan(state, civ, cmd);
  if (p.reason) return { ok: false, error: p.reason };
  if (p.cost > civ.treasury) return { ok: false, error: `${p.label} costs ${formatMoney(p.cost)}; the treasury holds ${formatMoney(civ.treasury)}.` };
  civ.treasury -= p.cost;
  const out: GameEvent[] = [];
  p.run(out);
  touchBlocs(state.geo);
  if (p.pairs) settleAfter(state.geo, civ, p.pairs);
  refreshWorld(state.geo, civ);
  refreshDerived(civ);
  return { ok: true };
}

/** A command as the UI should offer it. */
export function actionView(state: GameState, civ: CivState, cmd: GeoCommand, id: string): GeoActionView {
  const p = plan(state, civ, cmd);
  const affordable = p.cost <= civ.treasury;
  return {
    id, label: p.label, icon: p.icon, command: cmd, cost: p.cost, affordable, available: !p.reason && affordable,
    reason: p.reason ?? (affordable ? null : `Costs ${formatMoney(p.cost)}; the treasury holds ${formatMoney(civ.treasury)}.`),
    effects: p.effects, tradeOffs: p.tradeOffs,
  };
}
