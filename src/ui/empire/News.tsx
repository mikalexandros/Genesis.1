/** Empire mode News: every event of the empire in one list, newest first, grouped by date, with filters. */
import { signal } from '@preact/signals';
import { formatEmpireDate } from '@/sim/empire';
import type { GameEvent, GameState } from '@/sim/types';
import { PanelHeader } from '../common';
import { empNewsFilter, openPanel } from '../ctx';
import { Icon } from '../icons';
import { t, tr, trDate } from '../i18n';
import { openEmpirePlanet, openResearch, openUpgrades, useEmpire } from './common';

type NewsFilter = typeof empNewsFilter.value;

const FILTERS: { id: NewsFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'research', label: 'Research' },
  { id: 'planets', label: 'Planets' },
  { id: 'military', label: 'Military' },
  { id: 'economy', label: 'Economy' },
];

/** Which filter an event belongs to. */
export function newsTopic(e: GameEvent): Exclude<NewsFilter, 'all'> {
  if (e.kind === 'tech') return 'research';
  if (e.icon === 'military' || e.icon === 'shield' || e.kind === 'disaster') return 'military';
  if (e.kind === 'upgrade' || e.kind === 'economy') return e.title.startsWith('Shipyard') ? 'military' : 'economy';
  return 'planets';
}

/** Last event id the player has seen in the News panel (per loaded game; not saved). */
const seen = signal<{ state: GameState | null; id: number }>({ state: null, id: 0 });

function lastId(state: GameState): number {
  return state.log.length ? state.log[state.log.length - 1].id : 0;
}

/** Unread news (not counting plain upgrade receipts) for the rail badge. */
export function unreadNews(state: GameState | null): number {
  if (!state?.empire) return 0;
  const s = seen.peek();
  if (s.state !== state) {
    // A new or loaded game starts with nothing unread.
    seen.value = { state, id: lastId(state) };
    return 0;
  }
  let n = 0;
  for (let i = state.log.length - 1; i >= 0 && state.log[i].id > s.id; i--) if (state.log[i].severity !== 'info') n++;
  return n;
}

function markRead(state: GameState): void {
  const id = lastId(state);
  if (seen.peek().state !== state || seen.peek().id !== id) seen.value = { state, id };
}

function openFrom(e: GameEvent, state: GameState): void {
  const id = e.ref?.bodyId;
  if (id && state.empire?.planets[id]) { openEmpirePlanet(id); return; }
  const topic = newsTopic(e);
  if (topic === 'research') openResearch('space');
  else if (topic === 'economy') openUpgrades('economy');
  else if (topic === 'military') openPanel.value = 'emp-military';
  else openPanel.value = 'emp-planets';
}

export function EmpNewsPanel({ onClose }: { onClose: () => void }) {
  const ctx = useEmpire();
  if (!ctx) return null;
  const { state } = ctx;
  markRead(state);
  const filter = empNewsFilter.value;
  const items = state.log.filter((e) => filter === 'all' || newsTopic(e) === filter).slice().reverse();
  const groups: { date: string; items: GameEvent[] }[] = [];
  for (const e of items.slice(0, 250)) {
    const date = formatEmpireDate(e.age);
    const g = groups[groups.length - 1];
    if (g && g.date === date) g.items.push(e);
    else groups.push({ date, items: [e] });
  }
  return (
    <>
      <PanelHeader icon="timeline" kicker={t('{n} messages', { n: state.log.length })} title={t('News')} onClose={onClose} />
      <div class="gx-tabs" role="tablist" aria-label={t('News')}>
        {FILTERS.map((f) => (
          <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} class={filter === f.id ? 'is-active' : ''} onClick={() => (empNewsFilter.value = f.id)}>{t(f.label)}</button>
        ))}
      </div>
      <div class="gx-panel__body gx-scroll">
        {groups.length === 0 ? (
          <p class="gx-muted">{t('No news yet. Discoveries, research, colonies and battles will show up here.')}</p>
        ) : groups.map((g) => (
          <section class="gx-emp-news__day" key={g.date}>
            <h3 class="gx-label">{trDate(g.date)}</h3>
            <ul class="gx-emp-news">
              {g.items.map((e) => (
                <li key={e.id}>
                  <button type="button" class={`gx-emp-news__item is-${e.severity} is-${newsTopic(e)}`} data-news={e.id} onClick={() => openFrom(e, state)}>
                    <span class="gx-emp-news__icon"><Icon id={e.icon} size={15} /></span>
                    <span class="gx-emp-news__body">
                      <strong>{tr(e.title)}</strong>
                      {e.text && <span>{tr(e.text)}</span>}
                      {e.consequences && e.consequences.length > 0 && (
                        <ul>{e.consequences.map((c, i) => <li key={i}>{tr(c)}</li>)}</ul>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
