/** Military & wars: every war in progress and the finished ones, with what decides them. */
import { formatCalendar, formatDuration, formatMoney, formatNumber, formatSigned } from '@/core/format';
import type { WarSideView, WarView } from '@/sim/types';
import { Bar, PanelHeader, Section } from '../common';
import { openPanel, openWar } from '../ctx';
import { ActionList, LockedNote, pct, useGeo } from '../geo/common';
import { Icon } from '../icons';

function Side({ title, side, onSelect }: { title: string; side: WarSideView; onSelect: (id: string) => void }) {
  return (
    <div class="gx-war__side">
      <span class="gx-label">{title}</span>
      <button type="button" class="gx-link gx-war__leader" onClick={() => onSelect(side.leader.id)}>{side.leader.name}</button>
      {side.allies.length > 0 && (
        <div class="gx-links">
          <span class="gx-dim">with</span>
          {side.allies.map((a) => <button key={a.id} type="button" class="gx-link" onClick={() => onSelect(a.id)}>{a.name}</button>)}
        </div>
      )}
      <div class="gx-kv"><span>Lives lost</span><strong>{formatNumber(side.casualties, 'short')}</strong></div>
      <div class="gx-kv"><span>Cost</span><strong>{formatMoney(side.cost)} · {formatDuration(side.costGdpYears)} of GDP</strong></div>
      <div class="gx-kv"><span>War weariness</span><strong>{pct(side.exhaustion)}</strong></div>
      <div class="gx-kv"><span>Outside support</span><strong>{pct(side.support)}</strong></div>
    </div>
  );
}

function War({ w, open, onToggle, onSelect, onDone }: { w: WarView; open: boolean; onToggle: () => void; onSelect: (id: string) => void; onDone: () => void }) {
  return (
    <li class={`gx-war${w.active ? ' is-active' : ''}${open ? ' is-open' : ''}`} data-war={w.id}>
      <button type="button" class="gx-war__head" aria-expanded={open} onClick={onToggle}>
        <span class="gx-war__icon"><Icon id="military" size={15} /></span>
        <span class="gx-war__titles">
          <strong>{w.name}</strong>
          <span class="gx-dim">
            {formatCalendar(w.startedAge)}{w.endedAge !== null ? ` – ${formatCalendar(w.endedAge)}` : ' – ongoing'} · {w.outcome ? w.outcome.label : w.frontText}
          </span>
        </span>
        <Icon id="chevron" size={14} />
      </button>
      {open && (
        <div class="gx-war__body">
          <p class="gx-geo-text">{w.summary}</p>
          <div class="gx-kv"><span>Cause</span><strong class="gx-wrap">{w.causeText}</strong></div>
          <div class="gx-kv"><span>Duration</span><strong>{formatDuration(w.years)}</strong></div>

          <div class="gx-war__front" role="img" aria-label={`Front: ${w.frontText}`}>
            <div class="gx-war__track"><i style={{ left: `${((w.front + 1) / 2) * 100}%` }} /></div>
            <div class="gx-map__ends"><span>Defenders winning</span><span>{w.frontText}</span><span>Attackers winning</span></div>
          </div>

          <div class="gx-war__sides">
            <Side title="Attackers" side={w.attacker} onSelect={onSelect} />
            <Side title="Defenders" side={w.defender} onSelect={onSelect} />
          </div>

          <div>
            <span class="gx-label">What decides it</span>
            <ul class="gx-factors">
              {w.factors.map((f) => (
                <li key={f.id} title={f.description}>
                  <span class="gx-factors__label">{f.label}<small>weight {f.weight.toFixed(2)}</small></span>
                  <span class="gx-factors__bar" role="img" aria-label={`${f.label}: attackers ${pct(f.attacker)}, defenders ${pct(f.defender)}`}>
                    <i style={{ width: `${f.attacker * 100}%` }} />
                  </span>
                  <strong class={f.contribution > 0 ? 'is-att' : f.contribution < 0 ? 'is-def' : ''}>{formatSigned(f.contribution, 2)}</strong>
                </li>
              ))}
              <li class="is-total">
                <span class="gx-factors__label">Net advantage {w.advantage > 0 ? '(attackers)' : w.advantage < 0 ? '(defenders)' : ''}</span>
                <span />
                <strong>{formatSigned(w.advantage, 2)}</strong>
              </li>
            </ul>
            <p class="gx-dim gx-hint">Bars show the attackers' share of each factor (the mark is even); the number is its weighted contribution to the net advantage, positive for the attackers. Hover a factor for what it measures.</p>
          </div>

          {w.active && <div class="gx-kv"><span>Chance the next campaign ends in a negotiated peace</span><strong>{pct(w.peaceChance)}</strong></div>}

          {w.outcome && (
            <div class="gx-note">
              <Icon id="check" size={14} />
              <span>
                <strong>{w.outcome.label}</strong>{w.outcome.winner ? ` — ${w.outcome.winner.name} prevailed.` : ' — no winner.'}
                {w.outcome.terms.length > 0 && <ul class="gx-terms">{w.outcome.terms.map((t, i) => <li key={i}>{t}</li>)}</ul>}
              </span>
            </div>
          )}

          {w.battles.length > 0 && (
            <div>
              <span class="gx-label">Campaigns</span>
              <ol class="gx-battles">
                {[...w.battles].reverse().map((b, i) => (
                  <li key={`${b.age}-${i}`}>
                    <strong>{b.title}</strong>
                    <p>{b.text}</p>
                    <span class="gx-dim">Losses: attackers {formatNumber(b.attackerLosses, 'short')}, defenders {formatNumber(b.defenderLosses, 'short')}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {w.active && (
            <div>
              <span class="gx-label">What you can do</span>
              <ActionList actions={w.actions} onDone={onDone} />
            </div>
          )}
        </div>
      )}
    </li>
  );
}

export function WarsPanel({ onClose }: { onClose: () => void }) {
  const g = useGeo(1000);
  const expanded = openWar.value;
  if (!g) return null;
  const { app, state, refresh } = g;
  const status = app.sim.geoStatus(state);
  const wars = status.phase === 'locked' ? [] : app.sim.warViews(state);
  const active = wars.filter((w) => w.active);
  const past = wars.filter((w) => !w.active);
  const strongest = status.phase === 'locked' ? [] : [...app.sim.nationViews(state)].sort((a, b) => b.militaryShare - a.militaryShare).slice(0, 8);
  // With nothing chosen, the newest war in progress is unfolded.
  const shown = expanded !== null && wars.some((w) => w.id === expanded) ? expanded : active[0]?.id ?? null;
  const list = (items: WarView[]) => (
    <ul class="gx-wars">
      {items.map((w) => (
        <War key={w.id} w={w} open={w.id === shown} onToggle={() => (openWar.value = w.id === shown ? -1 : w.id)} onSelect={(id) => app.selectNation(id)} onDone={refresh} />
      ))}
    </ul>
  );
  return (
    <>
      <PanelHeader icon="military" kicker={status.phase === 'locked' ? 'Before the first states' : `${active.length} in progress · ${past.length} ended`} title="Military & wars" onClose={onClose} />
      <div class="gx-panel__body gx-scroll">
        {status.phase === 'locked' ? (
          <LockedNote text={status.text} tech={status.unlockTech} onTech={() => (openPanel.value = 'technology')} />
        ) : (
          <>
            <Section title="Wars in progress">
              {active.length ? list(active) : <p class="gx-empty">The world is at peace: no war is being fought.</p>}
            </Section>
            <Section title="Strongest armed forces">
              <ul class="gx-powers">
                {strongest.map((n) => (
                  <li key={n.id}>
                    <button type="button" class="gx-link" onClick={() => app.selectNation(n.id)}>{n.name}</button>
                    <Bar value={n.militaryShare / Math.max(1e-9, strongest[0].militaryShare)} label={`${n.name}: share of world military capability`} />
                    <strong>{pct(n.militaryShare)}</strong>
                  </li>
                ))}
              </ul>
              <p class="gx-dim gx-hint">Share of the world's military capability (spending × technology × readiness).</p>
            </Section>
            <Section title="Ended wars">
              {past.length ? list(past) : <p class="gx-empty">No war has ended in this game.</p>}
            </Section>
          </>
        )}
      </div>
    </>
  );
}
