/**
 * Worlds (Phase 7): every world of the player's civilization across star systems (sim.worldsView) — population,
 * growth, self-sufficiency, yields, upkeep, risks, distance and the light delay of reports and orders, charter,
 * loyalty and independence — with jump-to and the light-delayed charter order ('colony.charter').
 */
import { formatNumber, formatPercent } from '@/core/format';
import type { GameApp } from '@/app/GameApp';
import type { CivState, ColonyCharter, GameState, WorldEntryView } from '@/sim/types';
import { Bar, PanelHeader, Section } from '../common';
import { openPanel, useGame } from '../ctx';
import { Icon } from '../icons';
import { Fact } from '../planetary/common';
import { GeoDrivers } from '../geo/common';
import { fromNow, money, when } from '../space/common';
import { ly, openGalaxySystem, years } from '../galaxy/common';

const KIND_LABEL: Record<string, string> = { home: 'Home world', outpost: 'Outpost', colony: 'Colony' };
const STATUS_LABEL: Record<string, string> = { home: 'Home', active: 'Active', abandoned: 'Abandoned', lost: 'Lost', independent: 'Independent' };
const perYear = (v: number) => `${formatPercent(v, { digits: 2, signed: true })} / yr`;

function Charter({ app, state, civ, w }: { app: GameApp; state: GameState; civ: CivState; w: WorldEntryView }) {
  if (w.settlementId === null || w.commsDelayYears <= 0 || w.status !== 'active') return null;
  const id = w.settlementId;
  const send = (c: ColonyCharter) => {
    const r = app.dispatch({ type: 'colony.charter', civId: civ.id, settlementId: id, charter: c });
    app.pushNotice(r.ok ? 'success' : 'error', r.ok ? `Order sent to ${w.bodyName}: it arrives ${fromNow(state, state.age + w.commsDelayYears)}.` : r.error ?? 'Refused.');
  };
  return (
    <div class="gx-wcharter">
      <span class="gx-label">Charter (orders take {years(w.commsDelayYears)} to arrive)</span>
      <div class="gx-wcharter__opts">
        {app.sim.colonyCharters.map((def) => {
          const block = app.sim.colonyCharterBlock(state, civ.id, id, def.id);
          const cur = w.charter === def.id;
          return (
            <button key={def.id} type="button" class={`gx-wcharter__opt${cur ? ' is-current' : ''}`} data-charter={def.id} disabled={!!block} title={block ?? undefined} aria-pressed={cur} onClick={() => send(def.id)}>
              <strong>{def.name}</strong>
              <span class="gx-dim">{Math.round(def.yieldShare * 100)} % of yields home · growth ×{formatNumber(def.growthFactor, 'long', 2)} · upkeep ×{formatNumber(def.upkeepFactor, 'long', 2)}</span>
              {block && !cur && <span class="gx-dim gx-hint"><Icon id="lock" size={10} /> {block}</span>}
            </button>
          );
        })}
      </div>
      <p class="gx-dim gx-hint">{app.sim.colonyCharters.find((c) => c.id === w.charter)?.description}</p>
    </div>
  );
}

function WorldCard({ app, state, civ, w }: { app: GameApp; state: GameState; civ: CivState; w: WorldEntryView }) {
  const remote = w.commsDelayYears > 0;
  const cap = w.capacity;
  return (
    <li class={`gx-world is-${w.status}`} data-world={w.settlementId ?? 'home'} data-body={w.bodyId} data-delay={w.commsDelayYears}>
      <div class="gx-world__head">
        <span class="gx-mission__icon"><Icon id={w.kind === 'home' ? 'home' : w.kind === 'colony' ? 'society' : 'planet'} size={15} /></span>
        <div class="gx-world__titles">
          <strong>{w.bodyName}</strong>
          <span class="gx-dim">{KIND_LABEL[w.kind] ?? w.kind} · {w.systemName}{remote ? ` · ${ly(w.distanceLy)}` : ''}</span>
        </div>
        <span class={`gx-tag ${w.status === 'active' || w.status === 'home' ? 'is-ok' : 'is-blocked'}`}>{STATUS_LABEL[w.status] ?? w.status}</span>
      </div>
      <dl class="gx-facts is-three">
        <Fact k="Population" v={`${formatNumber(w.population, 'long')}${cap !== null ? ` / ${formatNumber(cap, 'long')}` : ''}`} />
        <Fact k="Growth" v={perYear(w.growthRate)} />
        <Fact k="Self-sufficient" v={formatPercent(w.selfSufficiency)} />
        <Fact k="Research home" v={`${formatNumber(w.yields.research, 'short')} / yr`} />
        <Fact k="Treasury home" v={`${money(w.yields.treasury)} / yr`} />
        <Fact k="Upkeep" v={`${money(w.upkeep)} / yr`} />
        <Fact k="Comms delay" v={remote ? years(w.commsDelayYears) : 'none'} />
        <Fact k="Incident risk" v={`${formatPercent(w.risk.incidentChancePerYear, { digits: 2 })} / yr`} />
        <Fact k="Loss risk" v={`${formatPercent(w.risk.lossChancePerYear, { digits: 2 })} / yr`} />
      </dl>
      <Bar value={w.selfSufficiency} tone="grad" label="Self-sufficiency" />
      {remote && <p class="gx-dim gx-hint" data-report={w.reportAge}>Numbers are from the newest report, sent {when(w.reportAge)} ({years(state.age - w.reportAge)} ago).</p>}
      {w.risk.top && <p class="gx-dim gx-hint"><Icon id="alert" size={11} /> {w.risk.top}</p>}
      {w.loyalty !== null && (
        <div class="gx-world__loyal">
          <div class="gx-kv"><span class="gx-label">Loyalty</span><span>{formatPercent(w.loyalty)}</span></div>
          <Bar value={w.loyalty} tone={w.loyalty > 0.6 ? 'pos' : w.loyalty > 0.3 ? 'warn' : 'neg'} label="Loyalty" />
          {w.independence && (
            <details class="gx-why">
              <summary>Independence: {formatPercent(w.independence.chancePerYear, { digits: 2 })} chance per year</summary>
              <GeoDrivers drivers={w.independence.drivers} unit={(v) => `${v > 0 ? '+' : '−'}${formatPercent(Math.abs(v), { digits: 2 })}`} />
            </details>
          )}
        </div>
      )}
      {w.pendingOrders.length > 0 && (
        <ul class="gx-outcome gx-world__orders">
          {w.pendingOrders.map((o, i) => <li key={i}><Icon id="clock" size={11} /><span>{o.kind === 'charter' ? `Charter “${app.sim.colonyCharters.find((c) => c.id === o.value)?.name ?? o.value}”` : `Supply “${o.value}”`} on its way, arrives {when(o.arriveAge)} ({fromNow(state, o.arriveAge)})</span></li>)}
        </ul>
      )}
      <Charter app={app} state={state} civ={civ} w={w} />
      <div class="gx-gciv__acts">
        <button type="button" class="gx-btn is-small" data-jump={w.bodyId} onClick={() => { app.enterSystem(w.systemId); app.focusBody(w.bodyId); openPanel.value = 'planet'; }}><Icon id="focus" size={12} />Show world</button>
        {w.systemId !== state.player.homeSystemId && <button type="button" class="gx-btn is-small" onClick={() => openGalaxySystem(app, w.systemId)}><Icon id="galaxy" size={12} />On the map</button>}
      </div>
    </li>
  );
}

export function WorldsPanel({ onClose }: { onClose: () => void }) {
  const g = useGame();
  if (!g) return null;
  const { app, state, civ } = g;
  const v = app.sim.worldsView(state, civ.id);
  const t = v.totals;
  return (
    <>
      <PanelHeader icon="planet" kicker={`${t.worlds} world${t.worlds === 1 ? '' : 's'} in ${t.systems} system${t.systems === 1 ? '' : 's'}`} title="Worlds" onClose={onClose} />
      <div class="gx-panel__body gx-scroll">
        <Section title="Our civilization">
          <dl class="gx-facts is-three">
            <Fact k="Population" v={formatNumber(t.population, 'long')} />
            <Fact k="Off-world" v={formatNumber(t.offWorld, 'long')} />
            <Fact k="Systems" v={String(t.systems)} />
            <Fact k="Research from colonies" v={`${formatNumber(t.research, 'short')} / yr`} />
            <Fact k="Treasury from colonies" v={`${money(t.treasury)} / yr`} />
            <Fact k="Upkeep" v={`${money(t.upkeep)} / yr`} />
          </dl>
          {t.worlds === 1 && <p class="gx-dim gx-hint">Only the home world so far. Outposts and colonies founded by the space programme appear here.</p>}
        </Section>
        <ul class="gx-worlds">{v.worlds.map((w) => <WorldCard key={w.settlementId ?? 'home'} app={app} state={state} civ={civ} w={w} />)}</ul>
      </div>
    </>
  );
}
