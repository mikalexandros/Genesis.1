/**
 * Space programme (Phase 6): the progression ladder, launch capability, orbital infrastructure, settlements,
 * missions, the mission planner (sim.missionPlan → 'mission.launch') and the exploration interface
 * (discovered / unknown worlds, known systems, life signatures, anomalies, the advisor's suggestions).
 * Every number comes from a sim space view; nothing launches unless the player presses Launch.
 */
import { useRef, useState } from 'preact/hooks';
import { formatDuration, formatNumber } from '@/core/format';
import type { GameApp } from '@/app/GameApp';
import type {
  CivState, ExplorationBodyEntry, ExplorationView, GameState, InfrastructureId, MissionRange, MissionTargetOption, MissionTypeId, SpaceProgressView,
} from '@/sim/types';
import { EffectList, PanelHeader, Section } from '../common';
import { openPanel, openPlanner, planPayload, planSettlers, planTarget, planType, spaceTab, useGame } from '../ctx';
import { Icon } from '../icons';
import { Fact, TechLink } from '../planetary/common';
import { GeoDrivers } from '../geo/common';
import { openLife } from '../life/common';
import { AnomalyCard, KNOW_LABEL, MissionCard, fromNow, money, openSettlement, pct, planAt, pts, sameTarget, targetKey, when } from '../space/common';

const RANGE_LABEL: Record<MissionRange, string> = { orbit: 'Home orbit', moon: 'Moons of the home world', planets: 'Home system', interstellar: 'Other stars' };
const LIST_STEP = 30;

/* ------------------------------------------------------------------ programme */

function Ladder({ app, p }: { app: GameApp; p: SpaceProgressView }) {
  const typeName = (id: MissionTypeId): string => app.sim.missionTypes.find((d) => d.id === id)?.name ?? id;
  return (
    <Section title="Progression" aside={<span class="gx-dim">Stage {p.stage} of {p.stages.length}</span>}>
      <ol class="gx-sladder" aria-label="Space stages">
        {p.stages.map((s) => {
          const cur = s.def.stage === p.stage;
          const next = p.next?.def.stage === s.def.stage;
          return (
            <li key={s.def.stage} class={`gx-sladder__step${s.reached ? ' is-reached' : ''}${cur ? ' is-current' : ''}${next ? ' is-next' : ''}`} data-stage={s.def.stage} data-reached={s.reached ? '1' : '0'}>
              <span class="gx-sladder__dot">{s.reached ? <Icon id="check" size={11} /> : s.def.stage}</span>
              <div class="gx-sladder__body">
                <div class="gx-kv"><strong>{s.def.name}</strong><span class="gx-dim">{s.reached ? (s.reachedAge !== null ? when(s.reachedAge) : 'Reached') : next ? 'Next' : ''}</span></div>
                {(cur || next) && <p class="gx-dim">{s.def.description}</p>}
                {(cur || next) && s.unlocks.length > 0 && (
                  <ul class="gx-sladder__unlocks">{s.unlocks.map((u, i) => <li key={i}><Icon id="chevron" size={10} />{u}</li>)}</ul>
                )}
                {next && !s.reached && (s.missingTechIds.length > 0 || s.missingMission) && (
                  <p class="gx-sladder__needs">
                    <span class="gx-dim">Needs</span>
                    {s.missingTechIds.map((t) => <TechLink key={t} app={app} id={t} />)}
                    {s.missingMission && s.def.missionTypes && (
                      <button type="button" class="gx-techlink" data-plan-type={s.def.missionTypes[0]} onClick={() => openPlanner({ type: s.def.missionTypes![0] })}>
                        <Icon id="rocket" size={12} />a completed {s.def.missionTypes.map(typeName).join(' or ').toLowerCase()}
                      </button>
                    )}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </Section>
  );
}

function Programme({ app, state, civ, p }: { app: GameApp; state: GameState; civ: CivState; p: SpaceProgressView }) {
  void app.tick.value; // same props every refresh: subscribe to the sim tick (signals skip prop-equal re-renders)
  const infra = app.sim.infrastructureViews(state, civ.id);
  const settlements = app.sim.settlementViews(state, civ.id);
  const home = state.player.homeBodyId;
  const l = p.launch;
  return (
    <>
      <Ladder app={app} p={p} />
      <Section title="Launch capability" class="gx-launch">
        <dl class="gx-facts is-three">
          <Fact k="Launch cost" v={`×${formatNumber(l.costFactor, 'long', 2)}`} />
          <Fact k="Mission risk" v={`×${formatNumber(l.riskFactor, 'long', 2)}`} />
          <Fact k="Missions at once" v={`${l.active} / ${l.capacity}`} />
          <Fact k="Probe speed" v={l.probeSpeedC > 0 ? `${formatNumber(l.probeSpeedC, 'long', 2)} c` : 'None'} />
          <Fact k="Starship drive" v={p.drive && p.drive.tier.id !== 'none' ? `${p.drive.tier.name} · ${formatNumber(p.drive.tier.speedC, 'long', 2)} c` : 'None'} />
          <Fact k="Completed" v={String(p.missions.completed)} />
          <Fact k="Failed" v={String(p.missions.failed)} />
        </dl>
        {l.drivers.length > 0 && (
          <details class="gx-why">
            <summary>What sets these</summary>
            <GeoDrivers drivers={l.drivers} unit={(v) => (Math.abs(v) < 1 && v % 1 !== 0 ? `${v > 0 ? '+' : '−'}${Math.round(Math.abs(v) * 100)} %` : `${v > 0 ? '+' : '−'}${Math.abs(v)} slot${Math.abs(v) === 1 ? '' : 's'}`)} />
          </details>
        )}
      </Section>
      <Section title="Population" class="gx-popsplit">
        <dl class="gx-facts is-three">
          <Fact k="Home world" v={formatNumber(p.population.home, 'long')} />
          <Fact k="Off-world" v={p.population.offWorld > 0 ? `${formatNumber(p.population.offWorld, 'long')} in ${p.population.settlements}` : 'None'} />
          <Fact k="Total" v={formatNumber(p.population.total, 'long')} />
        </dl>
      </Section>
      <Section title="Orbital infrastructure" aside={<span class="gx-dim">{infra.reduce((n, v) => n + v.units, 0)} units</span>}>
        <ul class="gx-infra">
          {infra.map((v) => (
            <li key={v.def.id} class={`gx-infra__item${v.units > 0 ? ' is-active' : ''}`} data-infra={v.def.id} data-units={v.units}>
              <div class="gx-infra__head">
                <Icon id={v.def.icon} size={15} />
                <strong>{v.def.name}</strong>
                <span class="gx-dim">{v.units} / {v.def.maxUnits}</span>
                <button type="button" class="gx-btn is-small" disabled={!v.canBuild || !home} title={v.lockedReason ?? undefined} data-deploy={v.def.id}
                  onClick={() => { openPlanner({ type: v.def.builtBy, target: { systemId: state.player.homeSystemId, bodyId: home } }); planPayload.value = v.def.id; }}>
                  <Icon id="plus" size={12} />Deploy
                </button>
              </div>
              <p class="gx-dim gx-hint">{v.def.description}</p>
              {v.units > 0 ? <EffectList effects={v.effects} /> : <><span class="gx-label">Each unit</span><EffectList effects={v.perUnit} /></>}
              <p class="gx-dim gx-hint">
                Upkeep {money(v.units > 0 ? v.upkeep : v.def.upkeep)} per year{v.units > 0 ? '' : ' per unit'}
                {v.def.lifetimeYears !== null && ` · service life ${formatDuration(v.def.lifetimeYears)}`}
                {v.nextRetireAge !== null && ` · next retires ${when(v.nextRetireAge)}`}
                {v.def.provides.length > 0 && ` · provides ${v.def.provides.join(', ')}`}
              </p>
              {!v.canBuild && v.lockedReason && <p class="gx-dim gx-hint gx-infra__lock"><Icon id="lock" size={11} /> {v.lockedReason}</p>}
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Settlements" aside={<span class="gx-dim">{settlements.filter((s) => s.status === 'active').length} active</span>}>
        {settlements.length === 0 ? (
          <p class="gx-empty">No outposts or colonies yet. An outpost ship (after Lunar Base) or the Lunar Base technology itself founds the first one.</p>
        ) : (
          <ul class="gx-settlements">
            {settlements.map((s) => (
              <li key={s.id} data-settlement={s.id} class={`is-${s.status}`}>
                <button type="button" onClick={() => openSettlement(app, s.id, s.bodyId)}>
                  <Icon id="home" size={14} />
                  <span><strong>{s.name}</strong><small class="gx-dim">{s.bodyName} · {s.kind} · {s.status === 'active' ? s.habitat.replace('-', ' ') : s.status}</small></span>
                  <span class="gx-settlements__pop">{formatNumber(s.population, 'long')}<small class="gx-dim"> / {formatNumber(s.capacity, 'long')}</small></span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ missions */

function Missions({ app, state, civ }: { app: GameApp; state: GameState; civ: CivState }) {
  void app.tick.value; // same props every refresh: subscribe to the sim tick (signals skip prop-equal re-renders)
  const list = app.sim.missionViews(state, civ.id);
  const sel = app.selectedMission.value;
  const active = list.filter((m) => m.status !== 'completed' && m.status !== 'failed');
  const past = list.filter((m) => m.status === 'completed' || m.status === 'failed');
  const toggle = (id: number): void => { app.selectedMission.value = sel === id ? null : id; };
  return (
    <>
      <Section title="Active missions" aside={<button type="button" class="gx-btn is-small" onClick={() => (spaceTab.value = 'plan')}><Icon id="plus" size={12} />Plan a mission</button>}>
        {active.length === 0 ? <p class="gx-empty">Nothing is being prepared or in flight. Missions start only when you launch them.</p> : (
          <ul class="gx-missions">{active.map((m) => <MissionCard key={m.id} app={app} state={state} civId={civ.id} m={m} open={sel === m.id} onToggle={() => toggle(m.id)} />)}</ul>
        )}
      </Section>
      <Section title="Past missions" aside={<span class="gx-dim">{past.length}</span>}>
        {past.length === 0 ? <p class="gx-empty">No mission has ended yet.</p> : (
          <ul class="gx-missions">{past.map((m) => <MissionCard key={m.id} app={app} state={state} civId={civ.id} m={m} open={sel === m.id} onToggle={() => toggle(m.id)} />)}</ul>
        )}
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ planner */

/** missionTargets is a few ms (hundreds of systems): recomputed at most once a second per type. */
function useTargets(app: GameApp, state: GameState, civ: CivState, type: MissionTypeId): MissionTargetOption[] {
  const cache = useRef<{ type: MissionTypeId; state: GameState; at: number; list: MissionTargetOption[] } | null>(null);
  const now = performance.now();
  const c = cache.current;
  if (c && c.type === type && c.state === state && now - c.at < 1000) return c.list;
  const list = app.sim.missionTargets(state, civ.id, type);
  cache.current = { type, state, at: now, list };
  return list;
}

function Planner({ app, state, civ }: { app: GameApp; state: GameState; civ: CivState }) {
  void app.tick.value; // same props every refresh: subscribe to the sim tick (signals skip prop-equal re-renders)
  const sim = app.sim;
  const type = planType.value;
  const def = sim.missionTypes.find((d) => d.id === type) ?? sim.missionTypes[0];
  const targets = useTargets(app, state, civ, def.id);
  // A target the player chose stays chosen even when this type cannot go there: the plan then says why (never a silent swap).
  let target = planTarget.value;
  if (!target) target = (targets.find((o) => o.feasible) ?? targets[0])?.target ?? null;
  const unlisted = !!target && !targets.some((o) => sameTarget(o.target, target!));
  const payload = def.builds?.length ? planPayload.value : null;
  const settlers = def.founds ? planSettlers.value : null;
  const plan = target ? sim.missionPlan(state, civ.id, def.id, target, { payload: payload ?? undefined, settlers: settlers ?? undefined }) : null;
  const infra = def.builds?.length ? sim.infrastructureViews(state, civ.id).filter((v) => def.builds!.includes(v.def.id)) : [];
  const groups = new Map<MissionRange, MissionTargetOption[]>();
  for (const o of targets) {
    const g = groups.get(o.range);
    if (g) g.push(o); else groups.set(o.range, [o]);
  }
  const launch = (): void => {
    if (!plan || !target) return;
    const r = app.dispatch({ type: 'mission.launch', civId: civ.id, mission: def.id, target, payload: plan.payload, settlers: plan.settlers || undefined });
    if (!r.ok) { app.pushNotice('error', r.error ?? 'The mission could not be launched.'); return; }
    const last = app.sim.missionViews(state, civ.id).reduce<number | null>((a, m) => (a === null || m.id > a ? m.id : a), null);
    app.pushNotice('success', `${def.name} to ${plan.targetName} ordered — launch ${when(plan.launchWindow.launchAge)}.`);
    app.selectedMission.value = last;
    spaceTab.value = 'missions';
  };
  const choose = (id: MissionTypeId): void => {
    planType.value = id; planPayload.value = null; planSettlers.value = null;
    // Changing the type by hand keeps the target only where the new type can go.
    const t = planTarget.value;
    if (t && !sim.missionTargets(state, civ.id, id).some((o) => sameTarget(o.target, t))) planTarget.value = null;
  };
  return (
    <div class="gx-planner" data-type={def.id} data-target={targetKey(target)}>
      <Section title="Mission">
        <label class="gx-label" for="gx-plan-type">Type</label>
        <select id="gx-plan-type" class="gx-select" value={def.id} onChange={(e) => choose((e.currentTarget as HTMLSelectElement).value as MissionTypeId)}>
          {sim.missionTypes.map((d) => <option key={d.id} value={d.id}>Stage {d.stage} · {d.name}</option>)}
        </select>
        <p class="gx-dim gx-hint">{def.description}</p>
        <label class="gx-label" for="gx-plan-target">Target</label>
        {targets.length === 0 && !unlisted ? <p class="gx-empty">No target in reach for this mission type.</p> : (
          <select id="gx-plan-target" class="gx-select" value={targetKey(target)} onChange={(e) => {
            const k = (e.currentTarget as HTMLSelectElement).value;
            planTarget.value = targets.find((o) => targetKey(o.target) === k)?.target ?? null;
          }}>
            {unlisted && target && <option value={targetKey(target)} data-unlisted="1">{plan?.targetName ?? targetKey(target)} · out of reach for this type</option>}
            {[...groups].map(([range, list]) => (
              <optgroup key={range} label={RANGE_LABEL[range]}>
                {list.map((o) => (
                  <option key={targetKey(o.target)} value={targetKey(o.target)}>
                    {o.name}{o.target.bodyId === null ? ' (whole system)' : ` · ${KNOW_LABEL[o.knowledge]}`}{o.travelYears > 0 ? ` · ${formatDuration(o.travelYears)}` : ''}{o.feasible ? '' : ' · not possible'}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        )}
        {infra.length > 0 && (
          <>
            <label class="gx-label" for="gx-plan-payload">Payload</label>
            <select id="gx-plan-payload" class="gx-select" value={plan?.payload ?? ''} onChange={(e) => (planPayload.value = ((e.currentTarget as HTMLSelectElement).value || null) as InfrastructureId | null)}>
              {infra.map((v) => <option key={v.def.id} value={v.def.id}>{v.def.name} ({v.units} / {v.def.maxUnits}){v.canBuild ? '' : ' · locked'}</option>)}
            </select>
          </>
        )}
        {def.founds && (
          <>
            <label class="gx-label" for="gx-plan-settlers">Settlers</label>
            <input id="gx-plan-settlers" class="gx-input" type="number" min={1} step={1} value={plan?.settlers ?? planSettlers.value ?? ''}
              onChange={(e) => { const v = Math.round(Number((e.currentTarget as HTMLInputElement).value)); planSettlers.value = Number.isFinite(v) && v > 0 ? v : null; }} />
          </>
        )}
      </Section>
      {plan && <PlanView app={app} state={state} plan={plan} onLaunch={launch} />}
    </div>
  );
}

function PlanView({ app, state, plan, onLaunch }: { app: GameApp; state: GameState; plan: NonNullable<ReturnType<GameApp['sim']['missionPlan']>>; onLaunch: () => void }) {
  const w = plan.launchWindow;
  return (
    <Section title={`Plan · ${plan.targetName}`} class="gx-plan" aside={<span class={`gx-tag ${plan.feasible ? 'is-ok' : 'is-blocked'}`} data-feasible={plan.feasible ? '1' : '0'}>{plan.feasible ? 'Ready to launch' : 'Not possible yet'}</span>}>
      {plan.reasons.length > 0 && (
        <ul class="gx-reasons" aria-label="Why it cannot launch">
          {plan.reasons.map((r, i) => <li key={i}><Icon id="lock" size={12} /><span>{r}</span></li>)}
        </ul>
      )}
      <dl class="gx-facts is-three gx-plan__facts">
        <div class="gx-fact" data-k="cost" data-value={plan.cost.treasury}><dt>Cost</dt><dd class={plan.cost.affordable ? '' : 'is-bad'}>{money(plan.cost.treasury)}</dd></div>
        <div class="gx-fact" data-k="chance" data-value={plan.successChance}><dt>Success chance</dt><dd>{pct(plan.successChance)}</dd></div>
        <div class="gx-fact" data-k="build" data-value={plan.buildYears}><dt>Preparation</dt><dd>{formatDuration(plan.buildYears)}</dd></div>
        <div class="gx-fact" data-k="launch" data-value={w.launchAge}><dt>Launch window</dt><dd>{when(w.launchAge)}{w.waitYears > 0.01 ? ` (+${formatDuration(w.waitYears)} wait)` : ''}</dd></div>
        <div class="gx-fact" data-k="travel" data-value={plan.travelYears}><dt>Travel</dt><dd>{plan.travelYears > 0 ? formatDuration(plan.travelYears) : 'Ascent only'}</dd></div>
        <div class="gx-fact" data-k="arrive" data-value={plan.arriveAge}><dt>Arrival</dt><dd>{when(plan.arriveAge)} · {fromNow(state, plan.arriveAge)}</dd></div>
        <div class="gx-fact"><dt>Operations</dt><dd>{plan.operationsYears > 0 ? formatDuration(plan.operationsYears) : 'None'}</dd></div>
        <div class="gx-fact"><dt>Windows every</dt><dd>{w.synodicYears === null ? 'Any time' : formatDuration(w.synodicYears)}</dd></div>
        <div class="gx-fact"><dt>On board</dt><dd>{plan.crew + plan.settlers > 0 ? `${plan.crew} crew${plan.settlers ? ` · ${plan.settlers.toLocaleString('en-US')} settlers` : ''}` : 'Robotic'}</dd></div>
      </dl>
      {plan.expected.text.length > 0 && (
        <>
          <span class="gx-label">If it succeeds</span>
          <ul class="gx-outcome" aria-label="Expected outcomes">
            {plan.expected.text.map((t, i) => <li key={i}><Icon id="chevron" size={12} /><span>{t}</span></li>)}
          </ul>
        </>
      )}
      {plan.cost.drivers.length > 0 && (
        <details class="gx-why">
          <summary>Cost breakdown</summary>
          <GeoDrivers drivers={plan.cost.drivers} unit={money} />
        </details>
      )}
      {plan.factors.length > 0 && (
        <details class="gx-why" open>
          <summary>Failure risk ({pct(1 - plan.successChance)})</summary>
          <GeoDrivers drivers={plan.factors} unit={pts} />
        </details>
      )}
      <div class="gx-plan__acts">
        {plan.target.bodyId && <button type="button" class="gx-btn is-small" onClick={() => app.focusBody(plan.target.bodyId!)}><Icon id="focus" size={13} />Show target</button>}
        <button type="button" class="gx-btn is-primary gx-plan__launch" disabled={!plan.feasible} onClick={onLaunch} aria-label={`Launch ${plan.targetName} mission`}>
          <Icon id="rocket" size={15} />Launch for {money(plan.cost.treasury)}
        </button>
      </div>
    </Section>
  );
}

/* ------------------------------------------------------------------ exploration */

function BodyList({ app, state, civ, list, label }: { app: GameApp; state: GameState; civ: CivState; list: ExplorationBodyEntry[]; label: string }) {
  const [shown, setShown] = useState(LIST_STEP);
  const n = Math.min(list.length, shown);
  return (
    <>
      <ul class="gx-xbodies" aria-label={label}>
        {list.slice(0, n).map((b) => (
          <li key={b.bodyId} data-body={b.bodyId} data-knowledge={b.knowledge}>
            <button type="button" class="gx-xbodies__main" onClick={() => app.focusBody(b.bodyId)} aria-label={`Show ${b.name}`}>
              <span class="gx-xbodies__name"><strong>{b.name}</strong><small class="gx-dim">{b.distanceLy > 0 ? `${formatNumber(b.distanceLy, 'long')} ly` : 'Home system'}{b.className ? ` · ${b.className}` : ''}</small></span>
              <span class={`gx-tag is-k${b.knowledge}`}>{KNOW_LABEL[b.knowledge]}</span>
              <span class="gx-xbodies__marks">
                {b.suitability !== null && <span class="gx-xbodies__suit" title="Suitability for your species (0–100)">Suit. {Math.round(b.suitability)}<small>/100</small></span>}
                {b.settlementIds.length > 0 && <span title="Your settlement"><Icon id="home" size={11} /></span>}
                {b.lifeSignatures > 0 && <span title="Life signatures"><Icon id="leaf" size={11} />{b.lifeSignatures}</span>}
                {b.anomalies > 0 && <span title="Anomalies"><Icon id="eye" size={11} />{b.anomalies}</span>}
                {b.missions > 0 && <span title="Missions sent"><Icon id="rocket" size={11} />{b.missions}</span>}
              </span>
            </button>
            <button type="button" class="gx-btn is-small is-ghost" data-plan={b.bodyId} title={b.nextMission ? `Plan: ${app.sim.missionTypes.find((d) => d.id === b.nextMission)?.name}` : 'Plan a mission'}
              onClick={() => planAt(app, state, civ.id, { systemId: b.systemId, bodyId: b.bodyId }, b.nextMission)}>
              <Icon id="rocket" size={12} />Plan
            </button>
          </li>
        ))}
      </ul>
      {list.length > n && <button type="button" class="gx-btn is-small is-ghost gx-more" onClick={() => setShown(shown + LIST_STEP * 3)}>Show {Math.min(LIST_STEP * 3, list.length - n)} more of {list.length - n}</button>}
    </>
  );
}

function Explore({ app, state, civ, ex }: { app: GameApp; state: GameState; civ: CivState; ex: ExplorationView }) {
  void app.tick.value; // same props every refresh: subscribe to the sim tick (signals skip prop-equal re-renders)
  return (
    <>
      <Section title="Advisor" aside={<span class="gx-dim gx-hint">Suggestions only — nothing launches by itself</span>}>
        {ex.suggestions.length === 0 ? <p class="gx-empty">No mission worth suggesting is possible right now.</p> : (
          <ul class="gx-suggest">
            {ex.suggestions.map((s) => (
              <li key={s.type + targetKey(s.target)} data-suggest={s.type}>
                <div><strong>{app.sim.missionTypes.find((d) => d.id === s.type)?.name} · {s.targetName}</strong><p class="gx-dim">{s.reason}</p>
                  <small class="gx-dim">{money(s.cost)} · {pct(s.successChance)} success · {s.travelYears > 0 ? formatDuration(s.travelYears) : 'to orbit'}</small></div>
                <button type="button" class="gx-btn is-small" onClick={() => openPlanner({ type: s.type, target: s.target })}><Icon id="rocket" size={12} />Plan</button>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Known star systems" aside={<span class="gx-dim">{ex.systems.length}</span>}>
        <ul class="gx-xsys">
          {ex.systems.map((s) => (
            <li key={s.systemId} data-system={s.systemId}>
              <button type="button" onClick={() => { app.viewSystem(s.systemId); openPanel.value = 'systems'; }}>
                <strong>{s.name}</strong>
                <span class="gx-dim">{s.distanceLy > 0 ? `${formatNumber(s.distanceLy, 'long')} ly` : 'Home'}</span>
                <span class="gx-dim">{s.knownBodies} worlds</span>
                <span class="gx-xbodies__marks">
                  {s.lifeSignatures > 0 && <span><Icon id="leaf" size={11} />{s.lifeSignatures}</span>}
                  {s.anomalies > 0 && <span><Icon id="eye" size={11} />{s.anomalies}</span>}
                  {s.activeMissions > 0 && <span><Icon id="rocket" size={11} />{s.activeMissions}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Potential life signatures" aside={<span class="gx-dim">{ex.lifeSignatures.length}</span>}>
        {ex.lifeSignatures.length === 0 ? <p class="gx-empty">No life signature has been found. Landers search in place; telescopes read atmospheres from afar.</p> : (
          <ul class="gx-xlife">
            {ex.lifeSignatures.map((l) => (
              <li key={l.bodyId} data-body={l.bodyId}>
                <span><strong>{l.name}</strong><small class="gx-dim">{l.kinds.map((k) => app.sim.signatureDefs.find((d) => d.id === k)?.name ?? k).join(', ')}</small></span>
                <button type="button" class="gx-btn is-small is-ghost" onClick={() => app.focusBody(l.bodyId)}><Icon id="focus" size={12} />Show</button>
                <button type="button" class="gx-btn is-small is-ghost" onClick={() => openLife(app, { civId: l.alienCivId })}><Icon id="dna" size={12} />Life</button>
                <button type="button" class="gx-btn is-small is-ghost" onClick={() => planAt(app, state, civ.id, { systemId: l.systemId, bodyId: l.bodyId })}><Icon id="rocket" size={12} />Plan</button>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Anomalies" aside={<span class="gx-dim">{ex.anomalies.length}</span>}>
        {ex.anomalies.length === 0 ? <p class="gx-empty">No anomaly has been noticed. Orbiters, landers and deep observation reveal them.</p> : (
          <ul class="gx-anoms">{ex.anomalies.map((a) => <AnomalyCard key={a.id} app={app} state={state} civ={civ} a={a} />)}</ul>
        )}
      </Section>
      <Section title="Discovered worlds" aside={<span class="gx-dim">{ex.discovered.length} surveyed or explored</span>}>
        {ex.discovered.length === 0 ? <p class="gx-empty">No world beyond home has been surveyed.</p> : <BodyList app={app} state={state} civ={civ} list={ex.discovered} label="Discovered worlds" />}
      </Section>
      <Section title="Unknown worlds" aside={<span class="gx-dim">{ex.unknown.length} detected only</span>}>
        {ex.unknown.length === 0 ? <p class="gx-empty">Every detected world has been characterised.</p> : <BodyList app={app} state={state} civ={civ} list={ex.unknown} label="Unknown worlds" />}
      </Section>
      <Section title="Exploration missions" aside={<button type="button" class="gx-btn is-small is-ghost" onClick={() => (spaceTab.value = 'missions')}>All missions<Icon id="chevron" size={12} /></button>}>
        {ex.missions.active.length + ex.missions.recent.length === 0 ? <p class="gx-empty">No missions yet.</p> : (
          <ul class="gx-missions">
            {[...ex.missions.active, ...ex.missions.recent].map((m) => (
              <MissionCard key={m.id} app={app} state={state} civId={civ.id} m={m} open={app.selectedMission.value === m.id} onToggle={() => (app.selectedMission.value = app.selectedMission.peek() === m.id ? null : m.id)} />
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ panel */

export function SpacePanel({ onClose }: { onClose: () => void }) {
  const g = useGame();
  if (!g) return null;
  const { app, state, civ } = g;
  const tab = spaceTab.value;
  const p = app.sim.spaceProgress(state, civ.id);
  const ex = tab === 'explore' ? app.sim.explorationView(state) : null;
  const t = (id: typeof tab, label: string, badge?: number) => (
    <button type="button" role="tab" data-tab={id} aria-selected={tab === id} class={tab === id ? 'is-active' : ''} onClick={() => (spaceTab.value = id)}>
      {label}{badge !== undefined && badge > 0 && <span class="gx-tabs__badge">{badge}</span>}
    </button>
  );
  return (
    <>
      <PanelHeader icon="rocket" kicker={p.stage > 0 ? `Stage ${p.stage} · ${p.stageName}` : 'Before spaceflight'} title="Space programme" onClose={onClose} />
      <div class="gx-panel__body gx-scroll">
        <div class="gx-tabs" role="tablist">
          {t('programme', 'Programme')}
          {t('missions', 'Missions', p.missions.active)}
          {t('plan', 'Plan mission')}
          {t('explore', 'Exploration')}
        </div>
        {tab === 'programme' && <Programme app={app} state={state} civ={civ} p={p} />}
        {tab === 'missions' && <Missions app={app} state={state} civ={civ} />}
        {tab === 'plan' && <Planner app={app} state={state} civ={civ} />}
        {tab === 'explore' && ex && <Explore app={app} state={state} civ={civ} ex={ex} />}
      </div>
    </>
  );
}
