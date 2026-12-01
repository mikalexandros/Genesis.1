/** Shared pieces of the space-exploration UI (Space programme panel, Planet panel, Overview). All values from sim views. */
import { formatCalendar, formatDuration, formatMoney, formatPercent } from '@/core/format';
import type { GameApp } from '@/app/GameApp';
import type { AnomalyView, CivId, CivState, GameState, KnowledgeLevel, MissionStatus, MissionTarget, MissionTypeId, MissionView } from '@/sim/types';
import { openPanel, openPlanner, spaceTab } from '../ctx';
import { Bar, ConfirmButton } from '../common';
import { Icon } from '../icons';

export const KNOW_LABEL: Record<KnowledgeLevel, string> = { 0: 'Unknown', 1: 'Detected', 2: 'Surveyed', 3: 'Explored' };
export const STATUS_LABEL: Record<MissionStatus, string> = {
  planned: 'In preparation', launched: 'Launching', 'in-transit': 'In transit', arrived: 'At target', completed: 'Completed', failed: 'Failed',
};

export const money = (v: number): string => formatMoney(v);
export const pts = (v: number): string => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(Math.abs(v) < 1 ? 2 : 1)} pts`;
export const pct = (v: number): string => formatPercent(v, { digits: 2 });

/** "Year 2061" for a sim age. */
export const when = (age: number): string => formatCalendar(age);

/** Years from now until `age`, as text ("in 9 months"). */
export function fromNow(state: GameState, age: number): string {
  const d = age - state.age;
  return d <= 0 ? 'now' : `in ${formatDuration(d)}`;
}

export const targetKey = (t: MissionTarget | null): string => (t ? `${t.systemId}|${t.bodyId ?? ''}` : '');
export const sameTarget = (a: MissionTarget | null, b: MissionTarget | null): boolean => targetKey(a) === targetKey(b);

/** Preferred order when the player asks for "a mission here" without choosing a type. */
const PREFERRED: MissionTypeId[] = [
  'probe-orbiter', 'probe-lander', 'probe-flyby', 'sample-return', 'crewed', 'survey-ship', 'outpost-ship', 'interstellar-probe', 'colony-ship',
  'satellite', 'space-station', 'sounding-rocket',
];

/**
 * The mission type the planner opens with for a target: the sim's suggestion when given, otherwise the first
 * feasible type in a sensible order, otherwise the first type that can reach the target's range at all.
 */
export function typeFor(app: GameApp, state: GameState, civId: CivId, target: MissionTarget, hint?: MissionTypeId | null): MissionTypeId {
  if (hint) return hint;
  let reachable: MissionTypeId | null = null;
  for (const id of PREFERRED) {
    const plan = app.sim.missionPlan(state, civId, id, target);
    if (plan.feasible) return id;
    const def = app.sim.missionTypes.find((d) => d.id === id);
    if (!reachable && plan.range && def && def.requiresByRange[plan.range] && (target.bodyId !== null || def.systemTarget)) reachable = id;
  }
  return reachable ?? 'probe-flyby';
}

/** Opens the planner on a target with the best type for it. */
export function planAt(app: GameApp, state: GameState, civId: CivId, target: MissionTarget, hint?: MissionTypeId | null): void {
  openPlanner({ type: typeFor(app, state, civId, target, hint), target });
}

export function openMission(app: GameApp, id: number): void {
  app.selectedMission.value = id;
  spaceTab.value = 'missions';
  openPanel.value = 'space';
}

/** Selects a settlement's body in the 3D view and opens the Planet panel on it. */
export function openSettlement(app: GameApp, id: number, bodyId: string): void {
  app.selectedSettlement.value = id;
  app.focusBody(bodyId);
  openPanel.value = 'planet';
}

/** One mission, compact or unfolded (status, dates, chance, outcome, failure, cancel). */
export function MissionCard({ app, state, civId, m, open, onToggle }: { app: GameApp; state: GameState; civId: CivId; m: MissionView; open: boolean; onToggle: () => void }) {
  const running = m.status !== 'completed' && m.status !== 'failed';
  const cancel = (): void => {
    const r = app.dispatch({ type: 'mission.cancel', civId, missionId: m.id });
    if (!r.ok) app.pushNotice('error', r.error ?? 'Could not cancel the mission.');
    else app.pushNotice('info', `Mission cancelled; ${money(m.cancelRefund)} returned to the treasury.`);
  };
  return (
    <li class={`gx-mission is-${m.status}${open ? ' is-open' : ''}`} data-mission={m.id} data-status={m.status} data-type={m.type}>
      <button type="button" class="gx-mission__head" aria-expanded={open} onClick={onToggle}>
        <span class="gx-mission__icon"><Icon id={m.icon} size={15} /></span>
        <span class="gx-mission__titles">
          <strong>{m.typeName} · {m.targetName}</strong>
          <span class="gx-dim">{m.statusText}</span>
        </span>
        <span class={`gx-tag is-${m.status}`}>{STATUS_LABEL[m.status]}</span>
      </button>
      {running && <Bar value={m.progress} tone="grad" label={`${m.typeName} progress`} />}
      {open && (
        <div class="gx-mission__body">
          <dl class="gx-facts is-three">
            <div class="gx-fact"><dt>Ordered</dt><dd>{when(m.createdAge)}</dd></div>
            <div class="gx-fact"><dt>{m.status === 'planned' ? 'Launch' : 'Launched'}</dt><dd>{when(m.launchAge)}</dd></div>
            <div class="gx-fact"><dt>{m.status === 'planned' || m.status === 'launched' || m.status === 'in-transit' ? 'Arrival' : 'Arrived'}</dt><dd>{m.failure && m.failure.phase !== 'operations' && m.failure.phase !== 'arrival' ? '—' : when(m.arriveAge)}</dd></div>
            <div class="gx-fact"><dt>Cost</dt><dd>{money(m.costPaid)}</dd></div>
            <div class="gx-fact"><dt>Success chance</dt><dd>{pct(m.successChance)}</dd></div>
            <div class="gx-fact"><dt>On board</dt><dd>{m.crew + m.settlers > 0 ? `${m.crew} crew${m.settlers ? ` · ${m.settlers.toLocaleString('en-US')} settlers` : ''}` : 'Robotic'}</dd></div>
          </dl>
          {m.payload && <p class="gx-dim gx-hint">Payload: {app.sim.infrastructureDefs.find((d) => d.id === m.payload)?.name ?? m.payload}</p>}
          {m.failure && (
            <p class="gx-note is-bad" data-failure={m.failure.phase}><Icon id="alert" size={15} /><span>Failed during {m.failure.phase}: {m.failure.cause}.{m.failure.crewLost > 0 ? ` ${m.failure.crewLost} people were lost.` : ''}</span></p>
          )}
          {m.outcome && m.outcome.text.length > 0 && (
            <ul class="gx-outcome" aria-label="Outcome">
              {m.outcome.text.map((t, i) => <li key={i}><Icon id="check" size={12} /><span>{t}</span></li>)}
            </ul>
          )}
          <div class="gx-mission__acts">
            {m.target.bodyId && <button type="button" class="gx-btn is-small" onClick={() => app.focusBody(m.target.bodyId!)}><Icon id="focus" size={13} />Show target</button>}
            {!m.target.bodyId && <button type="button" class="gx-btn is-small" onClick={() => app.viewSystem(m.target.systemId)}><Icon id="star" size={13} />View system</button>}
            {m.canCancel && (
              <ConfirmButton class="is-small" icon="close" label="Cancel" question={`Cancel and recover ${money(m.cancelRefund)}?`} confirmLabel="Cancel mission" onConfirm={cancel} />
            )}
          </div>
        </div>
      )}
    </li>
  );
}

/** One anomaly: hint, explanation and reward once investigated, and how to investigate it. */
export function AnomalyCard({ app, state, civ, a }: { app: GameApp; state: GameState; civ: CivState; a: AnomalyView }) {
  const open = app.selectedAnomaly.value === a.id;
  return (
    <li class={`gx-anom is-${a.status}${open ? ' is-open' : ''}`} data-anomaly={a.id} data-status={a.status}>
      <button type="button" class="gx-anom__head" aria-expanded={open} onClick={() => (app.selectedAnomaly.value = open ? null : a.id)}>
        <Icon id={a.icon} size={15} />
        <span><strong>{a.title}</strong><small class="gx-dim">{a.name} · {a.placeName} · found {when(a.discoveredAge)}</small></span>
        <span class={`gx-tag ${a.status === 'investigated' ? 'is-ok' : ''}`}>{a.status === 'investigated' ? 'Investigated' : 'Unexplained'}</span>
      </button>
      {open && (
        <div class="gx-anom__body">
          <p class="gx-dim">{a.hint}</p>
          {a.explanation && <p>{a.explanation}</p>}
          {a.reward && a.reward.length > 0 && (
            <ul class="gx-outcome" aria-label="Reward">{a.reward.map((r, i) => <li key={i}><Icon id="check" size={12} /><span>{r}</span></li>)}</ul>
          )}
          {a.investigate && (
            <p class="gx-anom__how"><span class="gx-dim">{a.investigate.text}</span>
              <button type="button" class="gx-btn is-small" data-investigate={a.id}
                onClick={() => planAt(app, state, civ.id, { systemId: a.systemId, bodyId: a.bodyId }, a.investigate!.missionTypes.find((t) => app.sim.missionPlan(state, civ.id, t, { systemId: a.systemId, bodyId: a.bodyId }).feasible) ?? a.investigate!.missionTypes[0])}
                title="Opens the planner for this place; the plan says what is still missing">
                <Icon id="rocket" size={12} />Plan investigation
              </button>
            </p>
          )}
          {a.bodyId && <button type="button" class="gx-btn is-small is-ghost" onClick={() => app.focusBody(a.bodyId!)}><Icon id="focus" size={12} />Show {a.placeName}</button>}
        </div>
      )}
    </li>
  );
}

