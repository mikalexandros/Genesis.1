/** Small shared building blocks. */
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { EffectView } from '@/sim/types';
import { Icon, type AnyIcon } from './icons';

export function Bar({ value, tone, tall, label }: { value: number; tone?: 'grad' | 'pos' | 'warn' | 'neg'; tall?: boolean; label?: string }) {
  const pct = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0)) * 100;
  return (
    <div
      class={`gx-bar${tone ? ` is-${tone}` : ''}${tall ? ' is-tall' : ''}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
    >
      <i style={{ width: `${pct}%` }} />
    </div>
  );
}

/** A destructive or irreversible action asks again in place (no browser dialogs — they do not exist in sandboxed hosts). */
export function ConfirmButton(props: {
  label: ComponentChildren;
  question: string;
  confirmLabel: string;
  onConfirm: () => void;
  class?: string;
  icon?: AnyIcon;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" class={`gx-btn ${props.class ?? ''}`} aria-label={props.ariaLabel} disabled={props.disabled} onClick={() => setAsking(true)}>
        {props.icon && <Icon id={props.icon} size={15} />}
        {props.label}
      </button>
    );
  }
  return (
    <span class="gx-confirm" role="group" aria-label={props.question}>
      <span>{props.question}</span>
      <button type="button" class="gx-btn is-small is-danger" onClick={() => { setAsking(false); props.onConfirm(); }}>{props.confirmLabel}</button>
      <button type="button" class="gx-btn is-small is-ghost" onClick={() => setAsking(false)}>Keep</button>
    </span>
  );
}

/** Benefits and consequences exactly as the simulation reports them. */
export function EffectList({ effects, class: cls }: { effects: readonly EffectView[]; class?: string }) {
  if (!effects.length) return null;
  return (
    <ul class={`gx-effects ${cls ?? ''}`}>
      {effects.map((e) => (
        <li key={e.stat + e.label} class={e.good ? 'is-good' : 'is-bad'}>
          <span class="gx-effects__mark" aria-hidden="true">{e.good ? '▲' : '▼'}</span>
          <span class="gx-effects__label">{e.label}</span>
          <span class="gx-effects__value">{e.valueText}</span>
          <span class="gx-sr">{e.good ? '(benefit)' : '(consequence)'}</span>
        </li>
      ))}
    </ul>
  );
}

/** Minimal trend line for the last samples of a history series. Renders nothing until two samples exist. */
export function Sparkline({ values, width = 64, height = 20, tone }: { values: readonly number[]; width?: number; height?: number; tone?: string }) {
  const n = values.length;
  if (n < 2) return <span class="gx-spark is-empty" style={{ width: `${width}px`, height: `${height}px` }} />;
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const span = hi - lo || Math.abs(hi) || 1;
  const flat = hi - lo < Math.abs(hi) * 1e-4;
  let d = '';
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * (width - 2) + 1;
    const y = flat ? height / 2 : height - 2 - ((values[i] - lo) / span) * (height - 4);
    d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return (
    <svg class="gx-spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path d={d} fill="none" stroke={tone ?? 'var(--series-1)'} stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

export function tail<T>(arr: readonly T[] | undefined, n: number): readonly T[] {
  if (!arr) return [];
  return arr.length > n ? arr.slice(arr.length - n) : arr;
}

export function PanelHeader({ icon, title, kicker, onClose, children }: { icon: AnyIcon; title: string; kicker?: string; onClose: () => void; children?: ComponentChildren }) {
  return (
    <header class="gx-panel__head">
      <span class="gx-panel__icon"><Icon id={icon} size={18} /></span>
      <div class="gx-panel__titles">
        {kicker && <span class="gx-label">{kicker}</span>}
        <h2>{title}</h2>
      </div>
      {children}
      <button type="button" class="gx-btn is-ghost is-icon" aria-label="Close panel" onClick={onClose}><Icon id="close" size={16} /></button>
    </header>
  );
}

export function Section({ title, aside, children, class: cls }: { title: string; aside?: ComponentChildren; children: ComponentChildren; class?: string }) {
  return (
    <section class={`gx-section ${cls ?? ''}`}>
      <div class="gx-section__head">
        <h3 class="gx-label">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}
