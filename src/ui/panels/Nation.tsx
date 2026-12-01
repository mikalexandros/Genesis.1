/** One nation in full, its relations (with a detail view per pair) and what the player can do. */
import { useState } from 'preact/hooks';
import { formatDuration, formatMoney, formatNumber, formatPercent, formatSigned } from '@/core/format';
import type { NationDetailView, RelationSummaryView, RelationView } from '@/sim/types';
import { Bar, PanelHeader, Section } from '../common';
import { openPanel, openWar, relationWith } from '../ctx';
import { ActionList, GeoDrivers, StatusTag, pct, points, useGeo } from '../geo/common';
import { Icon } from '../icons';
import { NewsList } from './World';

const tone = (v: number): 'pos' | 'warn' | 'neg' => (v >= 0.6 ? 'pos' : v >= 0.4 ? 'warn' : 'neg');
const rate = (v: number): string => `${formatPercent(v, { signed: true, digits: 2 })}/yr`;
const opinion = (v: number): string => formatSigned(v * 100, 2);

function Meter({ label, value, good = true }: { label: string; value: number; good?: boolean }) {
  return (
    <div class="gx-geo-meter">
      <div class="gx-kv"><span>{label}</span><strong>{pct(value)}</strong></div>
      <Bar value={value} tone={good ? tone(value) : tone(1 - value)} label={label} />
    </div>
  );
}

type RelSort = 'opinion' | 'tension' | 'name';

function Relations({ list, onOpen }: { list: RelationSummaryView[]; onOpen: (id: string) => void }) {
  const [sort, setSort] = useState<RelSort>('tension');
  const rows = [...list].sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : sort === 'opinion' ? b.opinion - a.opinion : b.tension - a.tension));
  if (!list.length) return <p class="gx-empty">It has no direct dealings with any other nation.</p>;
  return (
    <>
      <div class="gx-seg" role="group" aria-label="Order relations by">
        <button type="button" aria-pressed={sort === 'tension'} onClick={() => setSort('tension')}>Most tense</button>
        <button type="button" aria-pressed={sort === 'opinion'} onClick={() => setSort('opinion')}>Best opinion</button>
        <button type="button" aria-pressed={sort === 'name'} onClick={() => setSort('name')}>Name</button>
      </div>
      <ul class="gx-rels">
        {rows.map((r) => (
          <li key={r.id}>
            <button type="button" class="gx-rels__row" data-relation={r.id} onClick={() => onOpen(r.id)}>
              <span class="gx-rels__name">{r.name}{r.neighbour && <small> · neighbour</small>}</span>
              <span class="gx-rels__marks">
                {r.trade && <i title="Trade agreement"><Icon id="trade" size={12} /></i>}
                {r.science && <i title="Scientific partnership"><Icon id="science" size={12} /></i>}
                {r.dispute > 0 && <i class="is-bad" title={`Territorial dispute (${pct(r.dispute)})`}><Icon id="alert" size={12} /></i>}
              </span>
              <span class="gx-rels__num" title="Opinion, −100 to +100">{opinion(r.opinion)}</span>
              <span class="gx-rels__num" title="Tension">{pct(r.tension)}</span>
              <StatusTag status={r.status} />
            </button>
          </li>
        ))}
      </ul>
      <p class="gx-dim gx-hint">Columns: opinion (−100…+100), tension. Click a row for the reasons and for what you can do.</p>
    </>
  );
}

function RelationDetail({ r, blocName, onBack, onWar, onDone }: { r: RelationView; blocName: (id: number) => string; onBack: () => void; onWar: (id: number) => void; onDone: () => void }) {
  return (
    <>
      <button type="button" class="gx-btn is-small is-ghost gx-back" data-relation-back onClick={onBack}><Icon id="back" size={13} />Back to {r.aName}</button>
      <Section title={`${r.aName} and ${r.bName}`} aside={<StatusTag status={r.status} />}>
        {!r.tracked && <p class="gx-note"><Icon id="eye" size={14} /><span>These two have no direct dealings: the figures below are estimates and nothing can be brokered between them.</span></p>}
        <div class="gx-kv"><span>Opinion (−100…+100)</span><strong class={r.opinion >= 0 ? 'gx-pos' : 'gx-neg'}>{opinion(r.opinion)}</strong></div>
        <div class="gx-kv"><span>Tension</span><strong class={r.tension > 0.5 ? 'gx-neg' : ''}>{pct(r.tension)}</strong></div>
        <div class="gx-kv"><span>Chance of war per year</span><strong class={r.warRiskPerYear > 0.01 ? 'gx-neg' : ''}>{pct(r.warRiskPerYear)}</strong></div>
        <div class="gx-kv"><span>Estimated trade between them</span><strong>{formatMoney(r.tradeVolume)}/yr</strong></div>
        <div class="gx-kv"><span>Trade agreement</span><strong>{r.trade ? 'In force' : 'None'}</strong></div>
        <div class="gx-kv"><span>Scientific partnership</span><strong>{r.science ? 'In force' : 'None'}</strong></div>
        <div class="gx-kv"><span>Shared borders</span><strong>{r.neighbour ? 'Yes' : 'No'}</strong></div>
        <div class="gx-kv"><span>Common blocs</span><strong class="gx-wrap">{r.sharedBlocs.length ? r.sharedBlocs.map(blocName).join(', ') : 'None'}</strong></div>
        {r.dispute && <div class="gx-kv"><span>Territorial dispute{r.dispute.name ? `: ${r.dispute.name}` : ''}</span><strong class="gx-neg">severity {pct(r.dispute.severity)}</strong></div>}
        {r.truceYears > 0 && <div class="gx-kv"><span>Truce holds for</span><strong>{formatDuration(r.truceYears)}</strong></div>}
        {r.warId !== null && <button type="button" class="gx-btn is-small" onClick={() => onWar(r.warId!)}><Icon id="military" size={13} />They are at war — open the war</button>}
      </Section>
      {r.tracked && (
        <>
          <Section title="What moves opinion"><GeoDrivers drivers={r.opinionDrivers} unit={points} /></Section>
          <Section title="What moves tension"><GeoDrivers drivers={r.tensionDrivers} unit={points} /></Section>
        </>
      )}
      <Section title="What you can do"><ActionList actions={r.actions} onDone={onDone} /></Section>
    </>
  );
}

function Detail({ n, blocName, nameOf, onSelect, onRelation, onWar, onDone, news }: {
  n: NationDetailView; blocName: (id: number) => string; nameOf: (id: string) => string;
  onSelect: (id: string) => void; onRelation: (id: string) => void; onWar: (id: number) => void; onDone: () => void;
  news: preact.ComponentChildren;
}) {
  return (
    <>
      <div class="gx-links gx-geo-tags">
        <span class="gx-tag">{n.governmentName}</span>
        <span class="gx-tag">{n.region}</span>
        {n.isHome && <span class="gx-tag is-home">Home nation</span>}
        {n.isMajor && <span class="gx-tag">Great power</span>}
        {n.nuclear && <span class="gx-tag is-locked">Nuclear arms</span>}
        {n.landlocked && <span class="gx-tag">Landlocked</span>}
        {n.atWar && <span class="gx-tag gx-rel is-war">At war</span>}
        {n.embargo && <span class="gx-tag gx-rel is-hostile">Under world embargo</span>}
      </div>

      <Section title="Economy">
        <div class="gx-kv"><span>Output</span><strong>{formatMoney(n.gdp)}/yr · rank {n.rank}</strong></div>
        <div class="gx-kv"><span>Share of world output</span><strong>{pct(n.gdpShare)}</strong></div>
        <div class="gx-kv"><span>Output per person</span><strong>{formatMoney(n.gdpPerCapita)}</strong></div>
        <div class="gx-kv"><span>Trend of output per person against the world's</span><strong class={n.outputTrend >= 0 ? 'gx-pos' : 'gx-neg'}>{rate(n.outputTrend)}</strong></div>
        <Meter label="Technology (relative to the frontier)" value={n.tech} />
        <Meter label="Infrastructure" value={n.infrastructure} />
        {n.sanctions > 0 && <div class="gx-kv"><span>Sanctions in force</span><strong class="gx-neg">{pct(n.sanctions)} strength</strong></div>}
        {n.aid > 0 && <div class="gx-kv"><span>Development investment at work</span><strong class="gx-pos">{pct(n.aid)}</strong></div>}
      </Section>
      <Section title="What moves its output per person">
        <GeoDrivers drivers={n.economyDrivers} unit={(v) => `${formatSigned(v, 2)}%`} />
        <p class="gx-dim gx-hint">Each factor relative to a neutral nation.</p>
      </Section>

      <Section title="Society">
        <div class="gx-kv"><span>Population</span><strong>{formatNumber(n.population, 'short')} · {pct(n.populationShare)} of humanity</strong></div>
        <div class="gx-kv"><span>Growth</span><strong class={n.populationGrowth >= 0 ? '' : 'gx-neg'}>{rate(n.populationGrowth)}</strong></div>
        <div class="gx-kv"><span>Land</span><strong>{formatNumber(n.landKm2, 'short')} km² · {formatNumber(n.density, 'short')} people per km²</strong></div>
        <div class="gx-kv"><span>Capital</span><strong>{n.capital.name}</strong></div>
        <Meter label="Stability" value={n.stability} />
      </Section>
      <Section title="What moves its stability"><GeoDrivers drivers={n.stabilityDrivers} unit={points} /></Section>

      <Section title="Armed forces">
        <div class="gx-kv"><span>Share of world military capability</span><strong>{pct(n.militaryShare)}</strong></div>
        <div class="gx-kv"><span>Military spending</span><strong>{formatMoney(n.militarySpending)}/yr · {pct(n.militarySpendingShare)} of GDP</strong></div>
        <Meter label="Readiness" value={n.readiness} />
        <div class="gx-kv"><span>Terrain roughness (helps its defence)</span><strong>{pct(n.terrain)}</strong></div>
        {(n.exhaustion > 0 || n.atWar) && <Meter label="War weariness" value={n.exhaustion} good={false} />}
        {n.devastation > 0 && <Meter label="War damage" value={n.devastation} good={false} />}
        {n.wars.length > 0 && (
          <div class="gx-links">
            {n.wars.map((id) => <button key={id} type="button" class="gx-btn is-small" onClick={() => onWar(id)}><Icon id="military" size={13} />Open its war</button>)}
          </div>
        )}
      </Section>

      <Section title="Resources">
        <ul class="gx-geo-res">
          {n.resources.map((r) => (
            <li key={r.id}>
              <div class="gx-kv"><span>{r.label}</span><strong>{pct(r.remaining)} left <span class="gx-dim">of {pct(r.endowment)}</span></strong></div>
              <div class="gx-geo-res__bar" role="img" aria-label={`${r.label}: ${pct(r.remaining)} left of an endowment of ${pct(r.endowment)}`}>
                <i class="is-endowment" style={{ width: `${r.endowment * 100}%` }} /><i style={{ width: `${r.remaining * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
        <p class="gx-dim gx-hint">Endowment on a 0–100% scale of the richest lands; the bright part is what remains.</p>
      </Section>

      <Section title="Environment">
        <Meter label="Environmental quality" value={n.environment.quality} />
        <Meter label="Pollution" value={n.environment.pollution} good={false} />
        <Meter label="Climate stress" value={n.environment.climateStress} good={false} />
      </Section>

      <Section title="Territory and neighbours">
        <div class="gx-kv"><span>Territories</span><strong class="gx-wrap">{n.territories.map((t) => t.name).join(', ')}</strong></div>
        <div class="gx-kv"><span>Blocs</span><strong class="gx-wrap">{n.blocIds.length ? n.blocIds.map(blocName).join(', ') : 'None'}</strong></div>
        {n.neighbours.length > 0
          ? <div class="gx-links"><span class="gx-dim">Borders</span>{n.neighbours.map((id) => <button key={id} type="button" class="gx-link" onClick={() => onSelect(id)}>{nameOf(id)}</button>)}</div>
          : <p class="gx-dim gx-hint">It has no land borders.</p>}
      </Section>

      <Section title="What you can do"><ActionList actions={n.actions} onDone={onDone} /></Section>

      <Section title="Relations"><Relations list={n.relations} onOpen={onRelation} /></Section>

      <Section title="In the news">{news}</Section>
    </>
  );
}

export function NationPanel({ onClose }: { onClose: () => void }) {
  const g = useGeo(1000);
  const other = relationWith.value;
  if (!g) return null;
  const { app, state, refresh } = g;
  const id = app.selectedNation.value;
  const close = (): void => { app.selectNation(null); onClose(); };
  const n = id ? app.sim.nationView(state, id) : null;
  if (!n) {
    return (
      <>
        <PanelHeader icon="diplomacy" title="Nation" onClose={close} />
        <div class="gx-panel__body gx-scroll">
          <p class="gx-empty">No nation is selected. Pick one in World &amp; diplomacy, or click a country on the globe while a map mode is on.</p>
          <button type="button" class="gx-btn is-small" onClick={() => (openPanel.value = 'world')}><Icon id="globe" size={13} />Open World &amp; diplomacy</button>
        </div>
      </>
    );
  }
  const blocs = app.sim.blocViews(state);
  const blocName = (b: number): string => blocs.find((x) => x.id === b)?.name ?? `Bloc ${b}`;
  const names = new Map(app.sim.nationViews(state).map((x) => [x.id, x.name]));
  const nameOf = (x: string): string => names.get(x) ?? x;
  const relation = other ? app.sim.relationView(state, n.id, other) : null;
  const toWar = (warId: number): void => { openWar.value = warId; openPanel.value = 'wars'; };
  return (
    <>
      <PanelHeader icon="diplomacy" kicker={`${n.region} · capital ${n.capital.name}`} title={n.name} onClose={close}>
        <button type="button" class="gx-btn is-small is-ghost" onClick={() => (openPanel.value = 'world')}>All nations</button>
      </PanelHeader>
      <div class="gx-panel__body gx-scroll" data-nation-panel={n.id}>
        {relation ? (
          <RelationDetail r={relation} blocName={blocName} onBack={() => (relationWith.value = null)} onWar={toWar} onDone={refresh} />
        ) : (
          <Detail
            n={n} blocName={blocName} nameOf={nameOf} onSelect={(x) => app.selectNation(x)} onRelation={(x) => (relationWith.value = x)} onWar={toWar} onDone={refresh}
            news={<NewsList news={app.sim.geoNews(state, n.id).slice(0, 12)} empty="Nothing has been reported about it yet." />}
          />
        )}
      </div>
    </>
  );
}
