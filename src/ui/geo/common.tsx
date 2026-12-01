/** Building blocks shared by the geopolitics panels (World, Nation, Wars). */
import { useEffect, useState } from 'preact/hooks';
import { formatMoney, formatPercent, formatSigned } from '@/core/format';
import type { GameApp } from '@/app/GameApp';
import type { CivState, DriverView, GameState, GeoActionView, RelationStatus } from '@/sim/types';
import { useApp } from '../ctx';
import { Icon } from '../icons';

export const pct = (v: number, digits = 2): string => formatPercent(v, { digits });

/**
 * Like `useGame`, but re-renders at most once per `ms` while time runs: the geopolitics views
 * cover 176 nations and need not be rebuilt eight times a second. `refresh` re-renders at once
 * (after a command).
 */
export function useGeo(ms = 1000): { app: GameApp; state: GameState; civ: CivState; refresh: () => void } | null {
  const app = useApp();
  const [, setN] = useState(0);
  useEffect(() => {
    let last = performance.now();
    let timer = 0;
    let seen = app.tick.peek();
    const bump = (): void => { last = performance.now(); setN((n) => n + 1); };
    const stop = app.tick.subscribe((t) => {
      if (t === seen) return;
      seen = t;
      const wait = ms - (performance.now() - last);
      if (wait <= 0) bump();
      else if (!timer) timer = window.setTimeout(() => { timer = 0; bump(); }, wait);
    });
    return () => { stop(); window.clearTimeout(timer); };
  }, [app, ms]);
  const state = app.state;
  if (!state) return null;
  const civ = app.sim.playerCiv(state);
  if (!civ) return null;
  return { app, state, civ, refresh: () => setN((n) => n + 1) };
}

const STATUS_LABEL: Record<RelationStatus, string> = {
  war: 'At war', allied: 'Allied', friendly: 'Friendly', neutral: 'Neutral', tense: 'Tense', hostile: 'Hostile',
};
export function StatusTag({ status }: { status: RelationStatus }) {
  return <span class={`gx-tag gx-rel is-${status}`}>{STATUS_LABEL[status]}</span>;
}

/** The terms of a sum as the simulation reports them, largest first. `unit` formats one value. */
export function GeoDrivers({ drivers, unit }: { drivers: DriverView[]; unit: (v: number) => string }) {
  const terms = drivers.filter((d) => d.id !== 'target');
  const total = drivers.find((d) => d.id === 'target');
  const sorted = [...terms].sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const scale = Math.max(1e-9, ...sorted.map((d) => Math.abs(d.value)));
  if (!sorted.length && !total) return <p class="gx-empty">Nothing is moving it.</p>;
  return (
    <ul class="gx-drivers">
      {sorted.map((d) => (
        <li key={d.id} class={d.good ? 'is-good' : 'is-bad'}>
          <span class="gx-drivers__label">{d.label}</span>
          <span class="gx-drivers__bar"><i style={{ width: `${(Math.abs(d.value) / scale) * 100}%` }} /></span>
          <strong>{unit(d.value)}</strong>
        </li>
      ))}
      {total && (
        <li class="is-total">
          <span class="gx-drivers__label">{total.label}</span>
          <span />
          <strong>{unit(total.value)}</strong>
        </li>
      )}
    </ul>
  );
}
export const points = (v: number): string => `${formatSigned(v * 100, 2)} pts`;

/**
 * Player actions exactly as the simulation offers them: label, cost, what it does and what it
 * costs beyond money; unavailable ones are disabled with the simulation's reason. A click sends
 * the action's own command; a refusal is shown in place and as a notice.
 */
export function ActionList({ actions, onDone }: { actions: GeoActionView[]; onDone: () => void }) {
  const app = useApp();
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(null);
  if (!actions.length) return <p class="gx-empty">No actions are possible here.</p>;
  const run = (a: GeoActionView): void => {
    const r = app.dispatch(a.command);
    if (r.ok) {
      setFailed(null);
      app.pushNotice('success', `${a.label}: done${a.cost > 0 ? ` for ${formatMoney(a.cost)}` : ''}.`);
    } else {
      const text = r.error ?? 'The action was refused.';
      setFailed({ id: a.id, text });
      app.pushNotice('error', text);
    }
    onDone();
  };
  return (
    <ul class="gx-acts">
      {actions.map((a) => (
        <li key={a.id} class={`gx-act${a.available ? '' : ' is-off'}`} data-action={a.id}>
          <div class="gx-act__head">
            <button type="button" class="gx-btn is-small" disabled={!a.available} onClick={() => run(a)}>
              <Icon id={a.icon} size={14} />{a.label}
            </button>
            <span class={`gx-act__cost${a.affordable ? '' : ' gx-neg'}`}>{a.cost > 0 ? formatMoney(a.cost) : 'Free'}</span>
          </div>
          {!a.available && a.reason && <p class="gx-act__reason"><Icon id="lock" size={12} /><span>{a.reason}</span></p>}
          {failed?.id === a.id && <p class="gx-act__reason is-error" role="alert"><Icon id="alert" size={12} /><span>{failed.text}</span></p>}
          {(a.effects.length > 0 || a.tradeOffs.length > 0) && (
            <ul class="gx-act__fx">
              {a.effects.map((e, i) => <li key={`e${i}`} class="is-good"><span aria-hidden="true">▲</span><span>{e}</span></li>)}
              {a.tradeOffs.map((e, i) => <li key={`t${i}`} class="is-bad"><span aria-hidden="true">▼</span><span>{e}</span></li>)}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Shown by every geopolitics panel before the first states exist. */
export function LockedNote({ text, tech, onTech }: { text: string; tech: { id: string; name: string } | null; onTech: () => void }) {
  return (
    <div class="gx-note is-warn gx-geo-locked">
      <Icon id="lock" size={14} />
      <span>
        {text}
        {tech && <> The first states appear with <strong>{tech.name}</strong>. <button type="button" class="gx-btn is-small is-ghost" onClick={onTech}>Open Technology</button></>}
      </span>
    </div>
  );
}
