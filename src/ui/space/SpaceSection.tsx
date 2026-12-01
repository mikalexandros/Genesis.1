/**
 * Planet panel, Phase 6: the player's settlements on the selected body (population, growth, self-sufficiency,
 * upkeep, yields, risks, drivers, supply priority, abandon, upgrade path), anomalies noticed there, missions
 * that target it and "Plan mission here". All values from sim space views; actions are real commands.
 */
import { formatNumber } from '@/core/format';
import type { GameApp } from '@/app/GameApp';
import type { BodyId, CivState, GameState, SettlementView, SupplyPriority, SystemId } from '@/sim/types';
import { ConfirmButton, EffectList, Section } from '../common';
import { openPlanner } from '../ctx';
import { Icon } from '../icons';
import { Fact } from '../planetary/common';
import { GeoDrivers } from '../geo/common';
import { AnomalyCard, MissionCard, money, pct, planAt, when } from './common';

const SUPPLY: Record<SupplyPriority, string> = { minimal: 'Minimal', normal: 'Normal', high: 'High' };
const perYear = (v: number): string => `${v >= 0 ? '+' : '−'}${formatNumber(Math.abs(v) * 100, 'long', 2)} %/yr`;

function SettlementCard({ app, civ, s }: { app: GameApp; civ: CivState; s: SettlementView }) {
  const active = s.status === 'active';
  const supply = (priority: SupplyPriority): void => {
    const r = app.dispatch({ type: 'settlement.supply', civId: civ.id, settlementId: s.id, priority });
    if (!r.ok) app.pushNotice('error', r.error ?? 'Could not change the supply priority.');
  };
  const abandon = (): void => {
    const r = app.dispatch({ type: 'settlement.abandon', civId: civ.id, settlementId: s.id });
    if (!r.ok) app.pushNotice('error', r.error ?? 'Could not abandon the settlement.');
    else app.pushNotice('info', `${s.name} evacuated; its people return home.`);
  };
  return (
    <article class={`gx-settle is-${s.status}`} data-settlement={s.id} data-population={Math.round(s.population)}>
      <div class="gx-settle__head">
        <Icon id="home" size={16} />
        <div><strong>{s.name}</strong><small class="gx-dim">{s.kind === 'colony' ? 'Colony' : 'Outpost'} · {s.originText} · {s.status === 'active' ? s.habitat.replace('-', ' ') : s.status}</small></div>
      </div>
      <dl class="gx-facts is-three is-live">
        <Fact k="Population" v={`${formatNumber(s.population, 'long')} / ${formatNumber(s.capacity, 'long')}`} />
        <Fact k="Growth" v={active ? perYear(s.growthRate) : '—'} />
        <Fact k="Self-sufficiency" v={`${pct(s.selfSufficiency)} → ${pct(s.selfSufficiencyTarget)}`} />
        <Fact k="Upkeep" v={`${money(s.upkeep)}/yr`} />
        <Fact k="Suitability" v={s.suitability === null ? 'Unknown' : String(Math.round(s.suitability))} />
        <Fact k="Efficiency" v={pct(s.efficiency)} />
      </dl>
      {active && (
        <>
          <span class="gx-label">Yields</span>
          <p class="gx-dim gx-hint">
            {s.yields.research > 0 ? `${formatNumber(s.yields.research, 'short')} research points/yr` : 'No research'}
            {s.yields.treasury !== 0 ? ` · ${money(s.yields.treasury)}/yr` : ''}
            {s.yields.resources.length > 0 ? ` · works ${s.yields.resources.map((r) => r.name).join(', ')}` : ' · no assayed deposits worked'}
          </p>
          <EffectList effects={s.yields.effects} />
          <span class="gx-label">Risks</span>
          <p class="gx-dim gx-hint">Incident {pct(s.risk.incidentChancePerYear)} per year · loss {pct(s.risk.lossChancePerYear)} per year</p>
          <details class="gx-why">
            <summary>What drives it</summary>
            <span class="gx-label">Growth</span>
            <GeoDrivers drivers={s.drivers.growth} unit={perYear} />
            <span class="gx-label">Upkeep</span>
            <GeoDrivers drivers={s.drivers.upkeep} unit={money} />
            <span class="gx-label">Self-sufficiency</span>
            <GeoDrivers drivers={s.drivers.selfSufficiency} unit={(v) => `${v >= 0 ? '+' : '−'}${pct(Math.abs(v))}`} />
            <span class="gx-label">Incident risk (factors)</span>
            <GeoDrivers drivers={s.risk.causes} unit={(v) => `×${formatNumber(v, 'long', 2)}`} />
          </details>
          <span class="gx-label">Supply priority</span>
          <div class="gx-seg gx-settle__supply" role="group" aria-label="Supply priority">
            {s.supplyOptions.map((o) => (
              <button key={o.priority} type="button" aria-pressed={s.supply === o.priority} data-supply={o.priority} onClick={() => supply(o.priority)}
                title={`Upkeep ${money(o.upkeep)}/yr · growth ${perYear(o.growthRate)} · incidents ${pct(o.incidentChancePerYear)}/yr`}>
                {SUPPLY[o.priority]}<small>{money(o.upkeep)}</small>
              </button>
            ))}
          </div>
        </>
      )}
      {s.incidents.length > 0 && (
        <ul class="gx-incidents" aria-label="Incidents">
          {[...s.incidents].reverse().slice(0, 4).map((i, k) => <li key={k}><Icon id="alert" size={12} /><span>{when(i.age)} · {i.text}</span></li>)}
        </ul>
      )}
      {active && (
        <div class="gx-settle__acts">
          {s.upgrade && (
            <button type="button" class="gx-btn is-small" data-upgrade={s.upgrade.missionType} title={s.upgrade.reason ?? undefined}
              onClick={() => openPlanner({ type: s.upgrade!.missionType, target: { systemId: s.systemId, bodyId: s.bodyId } })}>
              <Icon id="rocket" size={12} />{s.kind === 'outpost' ? 'Grow into a colony' : 'Send more settlers'}{s.upgrade.feasible ? '' : ' (not yet)'}
            </button>
          )}
          {s.canAbandon && <ConfirmButton class="is-small is-ghost" icon="exit" label="Abandon" question={`Evacuate ${s.name}?${s.originText.startsWith('Founded with') ? ' It cannot be refounded by the technology.' : ''}`} confirmLabel="Abandon" onConfirm={abandon} />}
        </div>
      )}
      {active && s.upgrade && !s.upgrade.feasible && s.upgrade.reason && <p class="gx-dim gx-hint gx-settle__lock"><Icon id="lock" size={11} /><span>{s.upgrade.reason}</span></p>}
    </article>
  );
}

export function SpaceSection({ app, state, civ, bodyId, systemId }: { app: GameApp; state: GameState; civ: CivState; bodyId: BodyId; systemId: SystemId }) {
  void app.tick.value; // same props every refresh: subscribe to the sim tick
  const sim = app.sim;
  const settlements = sim.settlementViews(state, civ.id).filter((s) => s.bodyId === bodyId);
  const anomalies = sim.anomalyViews(state).filter((a) => a.bodyId === bodyId);
  const missions = sim.missionViews(state, civ.id).filter((m) => m.target.bodyId === bodyId).slice(0, 4);
  const sel = app.selectedMission.value;
  return (
    <Section title="Space programme" class="gx-spacesec" aside={
      <button type="button" class="gx-btn is-small gx-plan-here" data-plan={bodyId} onClick={() => planAt(app, state, civ.id, { systemId, bodyId })}><Icon id="rocket" size={12} />Plan mission here</button>
    }>
      {settlements.map((s) => <SettlementCard key={s.id} app={app} civ={civ} s={s} />)}
      {anomalies.length > 0 && (
        <>
          <span class="gx-label">Anomalies</span>
          <ul class="gx-anoms">{anomalies.map((a) => <AnomalyCard key={a.id} app={app} state={state} civ={civ} a={a} />)}</ul>
        </>
      )}
      {missions.length > 0 && (
        <>
          <span class="gx-label">Missions here</span>
          <ul class="gx-missions">{missions.map((m) => <MissionCard key={m.id} app={app} state={state} civId={civ.id} m={m} open={sel === m.id} onToggle={() => (app.selectedMission.value = sel === m.id ? null : m.id)} />)}</ul>
        </>
      )}
      {settlements.length === 0 && anomalies.length === 0 && missions.length === 0 && (
        <p class="gx-empty">No mission has been sent here, no anomaly is known and nobody of yours lives here.</p>
      )}
    </Section>
  );
}
