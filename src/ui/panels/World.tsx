/** World & diplomacy: the state of the world, the nations, their blocs and the news. */
import { useMemo, useState } from 'preact/hooks';
import { formatCalendar, formatDuration, formatMoney, formatNumber } from '@/core/format';
import type { BlocView, GameEvent, NationSummaryView } from '@/sim/types';
import { EffectList, PanelHeader, Section } from '../common';
import { openPanel, worldTab } from '../ctx';
import { LockedNote, pct, useGeo } from '../geo/common';
import { Icon } from '../icons';

type SortKey = 'rank' | 'name' | 'population' | 'gdp' | 'gdpPerCapita' | 'tech' | 'stability' | 'militaryShare';
const COLUMNS: { key: SortKey; label: string; title: string }[] = [
  { key: 'rank', label: '#', title: 'Rank by GDP' },
  { key: 'name', label: 'Nation', title: 'Name' },
  { key: 'population', label: 'People', title: 'Population' },
  { key: 'gdp', label: 'GDP', title: 'Output per year' },
  { key: 'gdpPerCapita', label: 'Per head', title: 'GDP per person' },
  { key: 'tech', label: 'Tech', title: 'Technology relative to the world frontier' },
  { key: 'stability', label: 'Stab.', title: 'Stability' },
  { key: 'militaryShare', label: 'Mil.', title: 'Share of world military capability' },
];

function Nations({ nations, selected, onSelect }: { nations: NationSummaryView[]; selected: string | null; onSelect: (id: string) => void }) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'rank', desc: false });
  const [query, setQuery] = useState('');
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? nations.filter((n) => n.name.toLowerCase().includes(q) || n.id.toLowerCase() === q || n.region.toLowerCase().includes(q)) : [...nations];
    const dir = sort.desc ? -1 : 1;
    list.sort((a, b) => (sort.key === 'name' ? a.name.localeCompare(b.name) : (a[sort.key] as number) - (b[sort.key] as number)) * dir);
    return list;
  }, [nations, sort, query]);
  const by = (key: SortKey): void => setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== 'rank' && key !== 'name' }));
  return (
    <>
      <input class="gx-input gx-nations__search" type="search" placeholder="Find a nation or region" aria-label="Find a nation or region" value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
      <div class="gx-nations gx-scroll" aria-label="Nations">
        <div class="gx-nations__row is-head">
          {COLUMNS.map((c) => (
            <button key={c.key} type="button" title={c.title} data-sort={c.key} aria-sort={sort.key === c.key ? (sort.desc ? 'descending' : 'ascending') : 'none'} onClick={() => by(c.key)}>
              {c.label}{sort.key === c.key && <span aria-hidden="true">{sort.desc ? ' ▾' : ' ▴'}</span>}
            </button>
          ))}
        </div>
        {rows.map((n) => (
          <button key={n.id} type="button" class={`gx-nations__row${n.id === selected ? ' is-selected' : ''}`} data-nation={n.id} onClick={() => onSelect(n.id)}>
            <span class="gx-dim">{n.rank}</span>
            <span class="gx-nations__name">
              {n.name}
              {n.isHome && <i class="gx-nations__mark is-home" title="Home nation" />}
              {n.atWar && <i class="gx-nations__mark is-war" title="At war" />}
            </span>
            <span>{formatNumber(n.population, 'short')}</span>
            <span>{formatMoney(n.gdp)}</span>
            <span>{formatMoney(n.gdpPerCapita)}</span>
            <span>{pct(n.tech)}</span>
            <span class={n.stability < 0.4 ? 'gx-neg' : ''}>{pct(n.stability)}</span>
            <span>{pct(n.militaryShare)}</span>
          </button>
        ))}
        {rows.length === 0 && <p class="gx-empty">No nation matches “{query}”.</p>}
      </div>
      <p class="gx-dim gx-hint">{rows.length} of {nations.length} nations. Click a row — or a country on the globe while a map mode is on — to open it.</p>
    </>
  );
}

function Blocs({ blocs, onSelect }: { blocs: BlocView[]; onSelect: (id: string) => void }) {
  if (!blocs.length) return <p class="gx-empty">No alliances or common markets exist.</p>;
  return (
    <ul class="gx-blocs">
      {blocs.map((b) => (
        <li key={b.id} class="gx-bloc" data-bloc={b.id}>
          <details>
            <summary>
              <span class="gx-bloc__name">{b.name}</span>
              <span class="gx-tag">{b.kind === 'military' ? 'Mutual defence' : 'Common market'}</span>
              <span class="gx-dim">{b.members.length} members</span>
            </summary>
            <div class="gx-kv"><span>Population</span><strong>{formatNumber(b.population, 'short')}</strong></div>
            <div class="gx-kv"><span>Output</span><strong>{formatMoney(b.gdp)}/yr</strong></div>
            <div class="gx-kv"><span>Share of world military capability</span><strong>{pct(b.militaryShare)}</strong></div>
            <div class="gx-kv"><span>Founded</span><strong>{formatCalendar(b.foundedAge)}</strong></div>
            <div class="gx-links">
              {b.members.map((m) => <button key={m.id} type="button" class="gx-link" onClick={() => onSelect(m.id)}>{m.name}</button>)}
            </div>
          </details>
        </li>
      ))}
    </ul>
  );
}

export function NewsList({ news, empty }: { news: GameEvent[]; empty: string }) {
  if (!news.length) return <p class="gx-empty">{empty}</p>;
  return (
    <ol class="gx-news">
      {news.map((e) => (
        <li key={e.id} class={`is-${e.severity}`}>
          <span class="gx-news__icon"><Icon id={e.icon} size={14} /></span>
          <div>
            <div class="gx-news__head"><strong>{e.title}</strong><span class="gx-dim">{formatCalendar(e.age)}</span></div>
            <p>{e.text}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function WorldPanel({ onClose }: { onClose: () => void }) {
  const g = useGeo(1000);
  const tab = worldTab.value;
  if (!g) return null;
  const { app, state, civ, refresh } = g;
  const selected = app.selectedNation.value;
  const status = app.sim.geoStatus(state);
  const locked = status.phase === 'locked';
  const home = status.homeId ? app.sim.nationView(state, status.homeId) : null;
  const clearHome = (): void => {
    const r = app.dispatch({ type: 'geo.home', civId: civ.id, nationId: null });
    if (!r.ok) app.pushNotice('error', r.error ?? 'Could not change the point of view.');
    refresh();
  };
  return (
    <>
      <PanelHeader icon="globe" kicker={locked ? 'Before the first states' : status.phase === 'cultures' ? 'Regional cultures' : 'Sovereign nations'} title="World & diplomacy" onClose={onClose} />
      {!locked && (
        <div class="gx-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'nations'} class={tab === 'nations' ? 'is-active' : ''} onClick={() => (worldTab.value = 'nations')}>Nations<span class="gx-tabs__badge">{status.nationCount}</span></button>
          <button type="button" role="tab" aria-selected={tab === 'blocs'} class={tab === 'blocs' ? 'is-active' : ''} onClick={() => (worldTab.value = 'blocs')}>Blocs<span class="gx-tabs__badge">{status.blocCount}</span></button>
          <button type="button" role="tab" aria-selected={tab === 'news'} class={tab === 'news' ? 'is-active' : ''} onClick={() => (worldTab.value = 'news')}>News</button>
        </div>
      )}
      <div class="gx-panel__body gx-scroll">
        {locked ? (
          <LockedNote text={status.text} tech={status.unlockTech} onTech={() => (openPanel.value = 'technology')} />
        ) : (
          <>
            <Section title="State of the world">
              <p class="gx-dim gx-geo-text">{status.text}</p>
              <div class="gx-facts2">
                <div class="gx-kv"><span>Wars in progress</span><strong class={status.warCount > 0 ? 'gx-neg' : ''}>{status.warCount}</strong></div>
                <div class="gx-kv"><span>World output at war</span><strong>{pct(status.warShare)}</strong></div>
                <div class="gx-kv"><span>Mean tension</span><strong>{pct(status.meanTension)}</strong></div>
                <div class="gx-kv"><span>Territorial disputes</span><strong>{status.agreements.disputes}</strong></div>
                <div class="gx-kv"><span>Trade agreements</span><strong>{status.agreements.trade}</strong></div>
                <div class="gx-kv"><span>Trade integration</span><strong>{pct(status.integration)}</strong></div>
                <div class="gx-kv"><span>Science partnerships</span><strong>{status.agreements.science}</strong></div>
                <div class="gx-kv"><span>Scientific exchange</span><strong>{pct(status.science)}</strong></div>
              </div>
              <div class="gx-kv"><span>The world is brought up to date every</span><strong>{formatDuration(status.tickYears)}</strong></div>
            </Section>

            <Section title="What the world does to the civilization">
              {status.worldEffects.length > 0
                ? <EffectList effects={status.worldEffects} />
                : <p class="gx-empty">Nothing right now: trade, scientific exchange and war stand where they stood when the states first formed.</p>}
            </Section>

            <Section title="Point of view">
              <div class="gx-kv">
                <span>{home ? 'You follow' : 'You follow humanity as a whole'}</span>
                <strong>{home ? <button type="button" class="gx-link" onClick={() => app.selectNation(home.id)}>{home.name}</button> : '—'}</strong>
              </div>
              {home
                ? <button type="button" class="gx-btn is-small is-ghost" data-home-clear onClick={clearHome}>Follow humanity as a whole again</button>
                : <p class="gx-dim gx-hint">Open a nation and adopt its point of view to have its events reported as notable news.</p>}
            </Section>

            {tab === 'nations' && (
              <Section title="Nations">
                <Nations nations={app.sim.nationViews(state)} selected={selected} onSelect={(id) => app.selectNation(id)} />
              </Section>
            )}
            {tab === 'blocs' && (
              <Section title="Alliances and common markets">
                <Blocs blocs={app.sim.blocViews(state)} onSelect={(id) => app.selectNation(id)} />
              </Section>
            )}
            {tab === 'news' && (
              <Section title="World news">
                <NewsList news={app.sim.geoNews(state)} empty="Nothing has been reported yet." />
              </Section>
            )}
          </>
        )}
      </div>
    </>
  );
}
