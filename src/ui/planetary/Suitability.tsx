/** Suitability card: how well a body suits the player's species, factor by factor, and what would improve it. */
import { formatNumber } from '@/core/format';
import type { CivState, GameState, SuitabilityFactorView, SuitabilityView, TechId } from '@/sim/types';
import type { GameApp } from '@/app/GameApp';
import { Section } from '../common';
import { Icon } from '../icons';
import { TechLink, techStatus } from './common';

const SETTLEMENT: Record<NonNullable<SuitabilityView['settlement']>, string> = {
  'open-air': 'Open-air settlement possible',
  'protective-gear': 'Settlement with protective gear',
  'sealed-habitats': 'Sealed habitats only',
  impossible: 'No settlement possible',
};
const STATUS_TEXT = { completed: 'Researched', active: 'In research', available: 'Available', locked: 'Locked' } as const;

function pts(n: number): string {
  return formatNumber(n, 'long', 2);
}

function gradeTone(grade: SuitabilityView['grade']): string {
  return grade === 'Ideal' || grade === 'Good' ? 'pos' : grade === 'Marginal' ? 'warn' : grade === 'Unknown' ? 'unknown' : 'neg';
}

function Factor({ app, f, foreign }: { app: GameApp; f: SuitabilityFactorView; foreign?: boolean }) {
  const share = f.maxPenalty > 0 ? f.penalty / f.maxPenalty : 0;
  const removed = f.maxPenalty > 0 ? (f.rawPenalty - f.penalty) / f.maxPenalty : 0;
  return (
    <li class={`gx-suit__factor is-${f.known ? f.severity : 'unknown'}`} data-factor={f.id}>
      <details>
        <summary>
          <span class="gx-suit__fname">{f.name}</span>
          <span class="gx-suit__fval">{f.valueText}</span>
          <span class="gx-suit__fbar" role="img" aria-label={`${f.name}: −${pts(f.penalty)} of at most ${pts(f.maxPenalty)} points`}>
            <i style={{ width: `${share * 100}%` }} />
            {removed > 0 && <b style={{ left: `${share * 100}%`, width: `${removed * 100}%` }} />}
          </span>
          <strong class="gx-suit__fpen" data-penalty={f.penalty}>{f.known ? (f.penalty > 0 ? `−${pts(f.penalty)}` : '0') : '?'}</strong>
        </summary>
        <div class="gx-suit__fbody">
          <p>{f.explanation}</p>
          <p class="gx-dim">Comfortable: {f.idealText} · at most −{pts(f.maxPenalty)} points{!foreign && f.rawPenalty > f.penalty ? ` · −${pts(f.rawPenalty)} before your adaptations` : ''}</p>
          {!foreign && f.mitigatedBy.length > 0 && (
            <ul class="gx-suit__mit">
              {f.mitigatedBy.map((m) => (
                <li key={m.techId} class={m.researched ? 'is-done' : ''}>
                  {m.researched && <Icon id="check" size={12} />}
                  <TechLink app={app} id={m.techId}>{m.name}</TechLink>
                  <span class="gx-dim">−{pts(m.reduction)} pts{m.researched ? ' (applied)' : ''}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
    </li>
  );
}

function Improvement({ app, state, civ, techId, name, gain }: { app: GameApp; state: GameState; civ: CivState; techId: TechId; name: string; gain: number }) {
  const st = techStatus(app, state, civ, techId);
  const research = (): void => {
    const r = app.dispatch({ type: 'research.select', civId: civ.id, techId });
    if (!r.ok) app.pushNotice('error', r.error ?? 'Could not select this technology.');
  };
  const queue = (): void => {
    const r = app.dispatch({ type: 'research.queue', civId: civ.id, queue: [...civ.research.queue, techId] });
    if (!r.ok) app.pushNotice('error', r.error ?? 'Could not change the research queue.');
  };
  return (
    <li class="gx-suit__imp" data-tech={techId}>
      <TechLink app={app} id={techId}>{name}</TechLink>
      <span class="gx-suit__gain">+{pts(gain)}</span>
      <span class="gx-suit__acts">
        {st.status === 'available' && <button type="button" class="gx-btn is-small" onClick={research}>Research</button>}
        {st.status === 'locked' && !st.queued && <button type="button" class="gx-btn is-small" onClick={queue}>Queue</button>}
        {(st.status === 'active' || st.queued) && <span class="gx-dim">{st.status === 'active' ? STATUS_TEXT.active : 'Queued'}</span>}
      </span>
    </li>
  );
}

/**
 * `title` overrides the section title; `foreign` rates for a species other than the player's (alien
 * profiles): no "your adaptations" line and no research buttons, since the player's research does not apply to them.
 */
export function SuitabilityCard({ app, state, civ, view, title, foreign }: { app: GameApp; state: GameState; civ: CivState; view: SuitabilityView; title?: string; foreign?: boolean }) {
  const tone = gradeTone(view.grade);
  const adapted = !foreign && view.score !== null && view.baseScore !== null && view.score - view.baseScore >= 0.05;
  const unknownCount = view.factors.filter((f) => !f.known).length;
  return (
    <Section title={title ?? `Suitability for ${view.speciesName.toLowerCase()}`} class="gx-suit" aside={view.confidence === 'partial' ? <span class="gx-tag is-k1">Partly known</span> : undefined}>
      <div class={`gx-suit__head is-${tone}`}>
        <div class="gx-suit__score" data-score={view.score ?? ''}>
          <strong>{view.score === null ? '?' : Math.round(view.score)}</strong><small>/ 100</small>
        </div>
        <div class="gx-suit__what">
          <span class="gx-suit__grade">{view.grade}</span>
          {view.settlement && <span class="gx-dim">{SETTLEMENT[view.settlement]}</span>}
          {adapted && <span class="gx-dim">{Math.round(view.baseScore!)} without your adaptations</span>}
        </div>
      </div>
      <p class="gx-suit__summary">{view.summary}</p>
      {view.confidence === 'partial' && (
        <p class="gx-dim gx-hint">{unknownCount} {unknownCount === 1 ? 'factor is' : 'factors are'} not known yet: the real score lies between {Math.round(view.minScore ?? 0)} (if they are as bad as possible) and {Math.round(view.score ?? 0)}.</p>
      )}
      {view.score !== null && (
        <ul class="gx-suit__factors" aria-label="Suitability factors">
          {view.factors.map((f) => <Factor key={f.id} app={app} f={f} foreign={foreign} />)}
        </ul>
      )}
      {!foreign && view.improvements.length > 0 && (
        <div class="gx-suit__imps">
          <span class="gx-label">Adaptation research that would help</span>
          <ul>
            {view.improvements.slice(0, 6).map((i) => <Improvement key={i.techId} app={app} state={state} civ={civ} techId={i.techId} name={i.name} gain={i.gain} />)}
          </ul>
        </div>
      )}
    </Section>
  );
}
