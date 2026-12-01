/**
 * Galaxy (Phase 7): the galactic map's side panel. Neighbourhood (galaxy context, interstellar drive and the
 * notable systems from sim.galaxyMap), the selected system (sim.galaxySystem: knowledge-gated facts, distance,
 * travel time with the current drive, accessibility, life signs, owning civilization, missions) and the observed
 * large-scale events (sim.galacticEventViews). Opening the panel switches the 3D view to the galaxy map.
 */
import { useState } from 'preact/hooks';
import { formatInteger, formatNumber } from '@/core/format';
import type { GameApp } from '@/app/GameApp';
import {
  GALAXY_FLAG_ACCESSIBLE, GALAXY_FLAG_ALIEN_TERRITORY, GALAXY_FLAG_CIV, GALAXY_FLAG_EVENT, GALAXY_FLAG_HOME, GALAXY_FLAG_LIFE,
  GALAXY_FLAG_MISSION_TARGET, GALAXY_FLAG_PLAYER_COLONY, GALAXY_FLAG_RUINS, GALAXY_FLAG_VISITED,
  type CivState, type GalacticEventView, type GalaxyKnowledge, type GalaxyMapView, type GameState, type SystemId,
} from '@/sim/types';
import { EffectList, PanelHeader, Section } from '../common';
import { galaxyEvent, galaxyTab, openPanel, useGame } from '../ctx';
import { Icon } from '../icons';
import { Fact, TechLink } from '../planetary/common';
import { GeoDrivers } from '../geo/common';
import { openLife } from '../life/common';
import { planAt, when } from '../space/common';
import { GALAXY_KNOW_LABEL, ly, openDiplomacy, openGalacticEvent, openGalaxySystem, years } from '../galaxy/common';

/* ------------------------------------------------------------------ flags */

const FLAG_TAGS: { bit: number; label: string; cls: string }[] = [
  { bit: GALAXY_FLAG_HOME, label: 'Home', cls: 'is-home' },
  { bit: GALAXY_FLAG_PLAYER_COLONY, label: 'Our colony', cls: 'is-ok' },
  { bit: GALAXY_FLAG_CIV, label: 'Civilization', cls: 'is-life is-intel' },
  { bit: GALAXY_FLAG_RUINS, label: 'Ruins', cls: 'is-life is-post' },
  { bit: GALAXY_FLAG_LIFE, label: 'Life', cls: 'is-life' },
  { bit: GALAXY_FLAG_ALIEN_TERRITORY, label: 'Alien territory', cls: 'is-blocked' },
  { bit: GALAXY_FLAG_EVENT, label: 'Event', cls: 'is-locked' },
  { bit: GALAXY_FLAG_MISSION_TARGET, label: 'Mission target', cls: 'is-in-transit' },
  { bit: GALAXY_FLAG_VISITED, label: 'Visited', cls: 'is-k3' },
  { bit: GALAXY_FLAG_ACCESSIBLE, label: 'In reach', cls: 'is-ok' },
];

function FlagTags({ flags }: { flags: number }) {
  const tags = FLAG_TAGS.filter((t) => flags & t.bit);
  if (!tags.length) return null;
  return <span class="gx-gtags">{tags.map((t) => <span key={t.bit} class={`gx-tag ${t.cls}`}>{t.label}</span>)}</span>;
}

type Filter = 'notable' | 'civ' | 'life' | 'colony' | 'reach' | 'all';
const FILTERS: { id: Filter; label: string; mask: number }[] = [
  { id: 'notable', label: 'Notable', mask: GALAXY_FLAG_CIV | GALAXY_FLAG_RUINS | GALAXY_FLAG_LIFE | GALAXY_FLAG_PLAYER_COLONY | GALAXY_FLAG_EVENT | GALAXY_FLAG_MISSION_TARGET | GALAXY_FLAG_VISITED | GALAXY_FLAG_HOME | GALAXY_FLAG_ALIEN_TERRITORY },
  { id: 'civ', label: 'Civilizations', mask: GALAXY_FLAG_CIV | GALAXY_FLAG_RUINS | GALAXY_FLAG_ALIEN_TERRITORY },
  { id: 'life', label: 'Life', mask: GALAXY_FLAG_LIFE | GALAXY_FLAG_CIV },
  { id: 'colony', label: 'Ours', mask: GALAXY_FLAG_PLAYER_COLONY | GALAXY_FLAG_HOME | GALAXY_FLAG_VISITED | GALAXY_FLAG_MISSION_TARGET },
  { id: 'reach', label: 'In reach', mask: GALAXY_FLAG_ACCESSIBLE },
  { id: 'all', label: 'All', mask: 0 },
];
const LIST_STEP = 40;

/* ------------------------------------------------------------------ neighbourhood */

function Neighbourhood({ app, state, civ, map }: { app: GameApp; state: GameState; civ: CivState; map: GalaxyMapView }) {
  const [filter, setFilter] = useState<Filter>('notable');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(LIST_STEP);
  const info = map.info;
  const drive = app.sim.spaceProgress(state, civ.id).drive;
  const counts: number[] = [0, 0, 0, 0];
  for (let i = 0; i < map.count; i++) counts[map.knowledge[i]]++;
  const mask = FILTERS.find((f) => f.id === filter)!.mask;
  const q = query.trim().toLowerCase();
  const rows: number[] = [];
  let total = 0;
  for (let i = 0; i < map.count; i++) {
    if (mask && !(map.flags[i] & mask)) continue;
    if (q && !map.names[i].toLowerCase().includes(q)) continue;
    total++;
    if (rows.length < limit) rows.push(i);
  }
  const sel = app.selectedGalaxySystem.value;
  const dist = (i: number) => Math.hypot(map.positions[3 * i], map.positions[3 * i + 1], map.positions[3 * i + 2]);
  return (
    <>
      <Section title={info.name} class="gx-gctx">
        <dl class="gx-facts is-three">
          <Fact k="Our place" v={info.armName} />
          <Fact k="From the core" v={ly(info.solRadiusLy)} />
          <Fact k="Charted radius" v={ly(info.radiusLy)} />
          <Fact k="Systems listed" v={formatInteger(info.systemCount)} />
          <Fact k="Each stands for" v={info.starsPerSystem > 1 ? `≈ ${formatNumber(info.starsPerSystem, 'long', 2)} stars` : '1 star'} />
          <Fact k="Planets known" v={`${formatInteger(counts[1] + counts[2] + counts[3])} systems`} />
        </dl>
        <p class="gx-dim gx-hint">
          Real stars are far denser than this list: one listed system stands for about {formatNumber(info.starsPerSystem, 'long', 2)}.
          {' '}Surveyed {counts[2]}, explored {counts[3]}.
        </p>
      </Section>
      {drive && (
        <Section title="Interstellar drive" class="gx-drive" aside={<span class="gx-dim" data-accessible={drive.accessibleSystems}>{drive.accessibleSystems} systems in reach</span>}>
          {drive.tier.id === 'none' ? (
            <p class="gx-dim">No interstellar drive: crewed ships cannot cross between stars yet. Probes travel at the probe speed of the space programme.</p>
          ) : (
            <dl class="gx-facts is-three">
              <Fact k="Drive" v={drive.tier.name} />
              <Fact k="Cruise speed" v={`${formatNumber(drive.tier.speedC, 'long', 2)} c`} />
              <Fact k="Range from a base" v={ly(drive.tier.rangeLy)} />
            </dl>
          )}
          {drive.tier.id !== 'none' && <p class="gx-dim gx-hint">{drive.tier.description}</p>}
          {drive.next && (
            <p class="gx-sladder__needs">
              <span class="gx-dim">Next: {drive.next.tier.name} ({formatNumber(drive.next.tier.speedC, 'long', 2)} c, {ly(drive.next.tier.rangeLy)}) needs</span>
              {drive.next.missingTechIds.map((t) => <TechLink key={t} app={app} id={t} />)}
            </p>
          )}
          {drive.drivers.length > 0 && (
            <details class="gx-why"><summary>What sets the reach</summary><GeoDrivers drivers={drive.drivers} unit={(v) => `${v > 0 ? '+' : '−'}${formatNumber(Math.abs(v), 'long', 3)}`} /></details>
          )}
        </Section>
      )}
      <Section title="Systems" aside={<span class="gx-dim">{formatInteger(total)}</span>}>
        <div class="gx-gfilter">
          <div class="gx-seg is-wrap" role="group" aria-label="Filter systems">
            {FILTERS.map((f) => <button key={f.id} type="button" data-filter={f.id} aria-pressed={filter === f.id} onClick={() => { setFilter(f.id); setLimit(LIST_STEP); }}>{f.label}</button>)}
          </div>
          <input class="gx-input" type="search" placeholder="Find a star…" aria-label="Find a star" value={query} onInput={(e) => { setQuery((e.currentTarget as HTMLInputElement).value); setLimit(LIST_STEP); }} />
        </div>
        {rows.length === 0 ? <p class="gx-empty">No system matches.</p> : (
          <ul class="gx-gsys">
            {rows.map((i) => {
              const id = map.ids[i];
              return (
                <li key={id}>
                  <button type="button" class={`gx-gsys__row${sel === id ? ' is-active' : ''}`} data-system={id} onClick={() => openGalaxySystem(app, id)}>
                    <i class="gx-gsys__dot" style={{ background: `rgb(${[0, 1, 2].map((k) => Math.round(Math.min(1, Math.pow(map.colors[3 * i + k], 1 / 2.2)) * 255)).join(',')})` }} />
                    <span class="gx-gsys__name">{map.names[i]}</span>
                    <span class="gx-gsys__dist">{ly(dist(i))}</span>
                    <span class={`gx-tag is-k${map.knowledge[i]}`}>{GALAXY_KNOW_LABEL[map.knowledge[i] as GalaxyKnowledge]}</span>
                    <FlagTags flags={map.flags[i] & ~GALAXY_FLAG_ACCESSIBLE} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {total > rows.length && <button type="button" class="gx-btn is-small gx-more" onClick={() => setLimit(limit + LIST_STEP)}>Show {Math.min(LIST_STEP, total - rows.length)} more</button>}
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ one system */

function SystemDetail({ app, state, civ, id, map }: { app: GameApp; state: GameState; civ: CivState; id: SystemId; map: GalaxyMapView | null }) {
  const v = app.sim.galaxySystem(state, id);
  if (!v) return <p class="gx-empty">Unknown system.</p>;
  const d = v.descriptor;
  const idx = map ? map.ids.indexOf(id) : -1;
  const flags = idx >= 0 && map ? map.flags[idx] : 0;
  const finds = app.sim.discoveries(state).filter((f) => f.systemId === id);
  const civs = v.alienCivIds.map((c) => app.sim.alienCivView(state, c)).filter((c) => c !== null);
  const owner = v.territoryOf ? app.sim.alienCivView(state, v.territoryOf) : null;
  const settlements = v.settlementIds.map((s) => app.sim.settlementView(state, s)).filter((s) => s !== null);
  const events = v.galacticEventIds.map((e) => app.sim.galacticEventView(state, e)).filter((e) => e !== null);
  const typeName = (t: string) => app.sim.missionTypes.find((m) => m.id === t)?.name ?? t;
  const isHome = id === state.player.homeSystemId;
  return (
    <div class="gx-gdetail" data-system={id} data-knowledge={v.knowledge} data-accessible={v.accessible ? '1' : '0'}>
      <div class="gx-gdetail__head">
        <i class="gx-gsys__dot is-big" style={{ background: `rgb(${d.color.map((c) => Math.round(Math.min(1, Math.pow(c, 1 / 2.2)) * 255)).join(',')})` }} />
        <div>
          <h3>{d.name}</h3>
          <span class="gx-dim">{d.spectralClass} star · {formatNumber(d.temperatureK, 'long', 3)} K · {formatNumber(d.luminositySolar, 'long', 2)} L☉ · {d.origin === 'procedural' ? 'charted by survey' : d.origin === 'catalog' ? 'catalogued' : 'home'}</span>
        </div>
      </div>
      <FlagTags flags={flags} />
      <div class="gx-gdetail__acts">
        <button type="button" class="gx-btn is-small is-primary" data-enter={id} onClick={() => { app.enterSystem(id); openPanel.value = isHome ? 'planet' : 'systems'; }}><Icon id="system" size={13} />{isHome ? 'Back home' : 'Enter system'}</button>
        <button type="button" class="gx-btn is-small" onClick={() => app.renderer.focusGalaxy(id)}><Icon id="focus" size={13} />Centre map</button>
        {!isHome && v.missionTypes.slice(0, 3).map((t) => (
          <button key={t} type="button" class="gx-btn is-small" data-plan-system={t} onClick={() => planAt(app, state, civ.id, { systemId: id, bodyId: null }, t)}><Icon id="rocket" size={13} />Plan {typeName(t).toLowerCase()}</button>
        ))}
      </div>
      <Section title="Distance and reach">
        <dl class="gx-facts is-three">
          <Fact k="Distance" v={isHome ? 'Home' : ly(d.distanceLy)} />
          <Fact k="Light delay" v={isHome ? 'none' : years(v.lightDelayYears)} />
          <Fact k="Knowledge" v={GALAXY_KNOW_LABEL[v.knowledge]} />
          <Fact k="Travel (our drive)" v={v.travel ? years(v.travel.years) : 'No drive'} />
          <Fact k="From" v={v.travel ? (app.sim.galaxySystem(state, v.travel.fromSystemId)?.descriptor.name ?? v.travel.fromSystemId) : '—'} />
          <Fact k="Accessible" v={isHome ? 'Home' : v.accessible ? `Yes${v.record?.accessibleAge != null ? ` (since ${when(v.record.accessibleAge)})` : ''}` : 'No'} />
        </dl>
        {!isHome && v.accessReason && <p class="gx-dim gx-hint gx-gaccess"><Icon id="lock" size={11} /> {v.accessReason}</p>}
        {v.record && v.record.visits > 0 && <p class="gx-dim gx-hint">Visited by {v.record.visits} mission{v.record.visits === 1 ? '' : 's'}{v.record.firstVisitAge !== null ? `, first ${when(v.record.firstVisitAge)}` : ''}.</p>}
      </Section>
      {(civs.length > 0 || owner || finds.length > 0) && (
        <Section title="Life and civilizations">
          {owner && !v.alienCivIds.includes(owner.id) && (
            <p class="gx-gowner"><Icon id="shield" size={13} /> Inside the territory of the <strong>{owner.name ?? owner.designation}</strong> <button type="button" class="gx-techlink" onClick={() => openDiplomacy(app, owner.id)}>Diplomacy</button></p>
          )}
          {civs.map((c) => (
            <div key={c!.id} class="gx-gciv" data-civ={c!.id}>
              <div class="gx-kv"><strong>{c!.name ?? c!.designation}</strong><span class="gx-dim">{c!.stageName}{c!.status ? ` · ${c!.status}` : ''}</span></div>
              {c!.comparedToPlayer !== null && <p class="gx-dim gx-hint">{c!.comparedToPlayer > 0 ? `${c!.comparedToPlayer} stage${c!.comparedToPlayer === 1 ? '' : 's'} ahead of us` : c!.comparedToPlayer < 0 ? `${-c!.comparedToPlayer} stage${c!.comparedToPlayer === -1 ? '' : 's'} behind us` : 'At our stage'} (as seen {years(c!.lightDelayYears)} ago)</p>}
              <div class="gx-gciv__acts">
                <button type="button" class="gx-btn is-small" onClick={() => openDiplomacy(app, c!.id)}><Icon id="diplomacy" size={12} />Diplomacy</button>
                <button type="button" class="gx-btn is-small" onClick={() => openLife(app, { civId: c!.id })}><Icon id="dna" size={12} />Life & species</button>
              </div>
            </div>
          ))}
          {finds.length > 0 && (
            <ul class="gx-gfinds">
              {finds.slice(0, 8).map((f) => (
                <li key={f.id}><span class={`gx-tag is-${f.category}`}>{f.category === 'biosignature' ? 'Life sign' : 'Technosignature'}</span> {f.name} <span class="gx-dim">· {f.bodyName}</span></li>
              ))}
            </ul>
          )}
        </Section>
      )}
      <Section title="Worlds" aside={<span class="gx-dim">{v.system ? `${v.system.bodies.length} known` : 'not detected'}</span>}>
        {!v.system || v.system.bodies.length === 0 ? (
          <p class="gx-dim">{v.knowledge < 1 ? 'Only the star is known. Better observatories, a survey ship or star maps from another civilization would reveal its planets.' : 'No planets known.'}</p>
        ) : (
          <ul class="gx-gbodies">
            {v.system.bodies.filter((b) => b.kind !== 'moon').slice(0, 12).map((b) => (
              <li key={b.id}>
                <button type="button" class="gx-gsys__row" data-body={b.id} onClick={() => { app.enterSystem(id); app.focusBody(b.id); openPanel.value = 'planet'; }}>
                  <span class="gx-gsys__name">{b.name}</span>
                  <span class="gx-dim">{b.class ?? 'unknown type'}</span>
                  <span class="gx-gsys__dist">{b.suitability !== null ? `${Math.round(b.suitability)} / 100` : '—'}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {settlements.length > 0 && (
        <Section title="Our settlements">
          <ul class="gx-gfinds">
            {settlements.map((s) => <li key={s!.id}><strong>{s!.name}</strong> <span class="gx-dim">· {formatNumber(s!.population, 'long')} people · {s!.status}</span></li>)}
          </ul>
          <button type="button" class="gx-btn is-small" onClick={() => (openPanel.value = 'worlds')}><Icon id="planet" size={12} />Worlds</button>
        </Section>
      )}
      {events.length > 0 && (
        <Section title="Large-scale events here">
          <ul class="gx-gfinds">
            {events.map((e) => <li key={e!.id}><button type="button" class="gx-techlink" onClick={() => openGalacticEvent(app, e!.id)}><Icon id={e!.icon} size={12} />{e!.title}</button> <span class="gx-dim">· {e!.status}</span></li>)}
          </ul>
        </Section>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ large-scale events */

function EventCard({ app, state, e, open }: { app: GameApp; state: GameState; e: GalacticEventView; open: boolean }) {
  return (
    <li class={`gx-gev is-${e.status}${open ? ' is-open' : ''}`} data-gevent={e.id} data-kind={e.kind}>
      <button type="button" class="gx-gev__head" aria-expanded={open} onClick={() => (galaxyEvent.value = open ? null : e.id)}>
        <span class="gx-mission__icon"><Icon id={e.icon} size={15} /></span>
        <span class="gx-gev__titles"><strong>{e.title}</strong><span class="gx-dim">{e.name} · seen {when(e.observedAge)}{e.distanceLy > 0 ? ` · ${ly(e.distanceLy)}` : ''}</span></span>
        <span class={`gx-tag ${e.status === 'active' ? 'is-locked' : e.status === 'incoming' ? 'is-in-transit' : ''}`}>{e.status}</span>
      </button>
      {open && (
        <div class="gx-gev__body">
          <p>{e.explanation}</p>
          {e.effects.length > 0 && <><span class="gx-label">Effects{e.effectUntil !== null ? ` until ${when(e.effectUntil)}` : ''}</span><EffectList effects={e.effects} /></>}
          {e.consequences.length > 0 && <ul class="gx-outcome">{e.consequences.map((c, i) => <li key={i}><Icon id="chevron" size={11} /><span>{c}</span></li>)}</ul>}
          <div class="gx-gciv__acts">
            {e.link.systemId && <button type="button" class="gx-btn is-small" onClick={() => openGalaxySystem(app, e.link.systemId!)}><Icon id="galaxy" size={12} />On the map</button>}
            {e.link.alienCivId && <button type="button" class="gx-btn is-small" onClick={() => openDiplomacy(app, e.link.alienCivId!)}><Icon id="diplomacy" size={12} />Diplomacy</button>}
            {e.link.bodyId && <button type="button" class="gx-btn is-small" onClick={() => { app.enterSystem(e.link.bodyId!.split(':')[0]); app.focusBody(e.link.bodyId!); }}><Icon id="focus" size={12} />Show world</button>}
          </div>
          <p class="gx-dim gx-hint">Happened {when(e.age)}{e.observedAge > e.age ? `; its light took ${years(e.observedAge - e.age)} to reach us` : ''}.</p>
        </div>
      )}
    </li>
  );
}

function Events({ app, state }: { app: GameApp; state: GameState }) {
  const list = app.sim.galacticEventViews(state);
  const open = galaxyEvent.value;
  return (
    <>
      <Section title="Observed events" aside={<span class="gx-dim">{list.length}</span>}>
        {list.length === 0 ? <p class="gx-empty">Nothing on a galactic scale has been observed yet.</p> : (
          <ul class="gx-gevs">{list.map((e) => <EventCard key={e.id} app={app} state={state} e={e} open={open === e.id} />)}</ul>
        )}
      </Section>
      <Section title="What can happen">
        <ul class="gx-gfinds gx-gdefs">
          {app.sim.galacticEventDefs.map((d) => (
            <li key={d.kind}><Icon id={d.icon} size={12} /> <strong>{d.name}</strong> <span class="gx-dim">· {d.ratePerKyr > 0 ? `about ${formatNumber(d.ratePerKyr, 'long', 2)} per 1,000 years nearby` : 'driven by the civilizations out there'}</span></li>
          ))}
        </ul>
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ panel */

export function GalaxyPanel({ onClose }: { onClose: () => void }) {
  const g = useGame();
  if (!g) return null;
  const { app, state, civ } = g;
  const tab = galaxyTab.value;
  void app.galaxyMap.value;
  const map = app.refreshGalaxyMap(false);
  const sel = app.selectedGalaxySystem.value;
  const mode = app.viewMode.value;
  const evCount = app.sim.galacticEventViews(state).filter((e) => e.status !== 'past').length;
  const t = (id: typeof tab, label: string, badge?: number) => (
    <button type="button" role="tab" data-tab={id} aria-selected={tab === id} class={tab === id ? 'is-active' : ''} onClick={() => (galaxyTab.value = id)}>
      {label}{badge !== undefined && badge > 0 && <span class="gx-tabs__badge">{badge}</span>}
    </button>
  );
  return (
    <>
      <PanelHeader icon="galaxy" kicker={map ? `${map.info.name} · ${map.info.armName}` : 'Milky Way'} title="Galaxy" onClose={onClose}>
        <button type="button" class="gx-btn is-small" data-view-mode={mode} onClick={() => app.setViewMode(mode === 'galaxy' ? 'system' : 'galaxy')}>
          <Icon id={mode === 'galaxy' ? 'system' : 'galaxy'} size={13} />{mode === 'galaxy' ? 'Star system' : 'Galaxy map'}
        </button>
      </PanelHeader>
      <div class="gx-panel__body gx-scroll">
        <div class="gx-tabs" role="tablist">
          {t('neighbourhood', 'Neighbourhood')}
          {t('system', sel ? (map?.names[map.ids.indexOf(sel)] ?? 'System') : 'System')}
          {t('events', 'Events', evCount)}
        </div>
        {tab === 'neighbourhood' && map && <Neighbourhood app={app} state={state} civ={civ} map={map} />}
        {tab === 'system' && (sel ? <SystemDetail app={app} state={state} civ={civ} id={sel} map={map} /> : <p class="gx-empty">Click a star on the map, or pick one from the neighbourhood list.</p>)}
        {tab === 'events' && <Events app={app} state={state} />}
      </div>
    </>
  );
}
