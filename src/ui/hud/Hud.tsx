/** In-game chrome around the world: rail, event feed, major events, view controls, notices, labels. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { formatCalendar, formatInteger, formatNumber } from '@/core/format';
import type { GameEvent, GameState } from '@/sim/types';
import type { ViewLevel } from '@/render/api';
import { focusEventId, openPanel, statsTab, togglePanel, useApp, useGame, type PanelId } from '../ctx';
import { Icon, type AnyIcon } from '../icons';
import { openLife } from '../life/common';
import { openMission } from '../space/common';
import { openDiplomacy, openGalacticEvent, openGalaxySystem } from '../galaxy/common';
import { openEmpirePlanet } from '../empire/common';
import { formatEmpireDate } from '@/sim/empire';
import { unreadNews } from '../empire/News';
import { lang, t, tr, trDate } from '../i18n';

/* ------------------------------------------------------------------ rail */

/** Data-driven: later phases add sections here together with their systems. */
export const RAIL: { id: PanelId; label: string; icon: AnyIcon }[] = [
  { id: 'overview', label: 'Overview', icon: 'overview' },
  { id: 'development', label: 'Development', icon: 'development' },
  { id: 'technology', label: 'Technology', icon: 'flask' },
  { id: 'economy', label: 'Economy', icon: 'trade' },
  { id: 'civilization', label: 'Civilization', icon: 'society' },
  { id: 'world', label: 'World & diplomacy', icon: 'globe' },
  { id: 'wars', label: 'Military & wars', icon: 'military' },
  { id: 'planet', label: 'Planet', icon: 'planet' },
  { id: 'systems', label: 'Stars & worlds', icon: 'star' },
  { id: 'life', label: 'Life & species', icon: 'dna' },
  { id: 'space', label: 'Space programme', icon: 'rocket' },
  { id: 'galaxy', label: 'Galaxy', icon: 'galaxy' },
  { id: 'worlds', label: 'Worlds', icon: 'home' },
  { id: 'diplomacy', label: 'Alien diplomacy', icon: 'diplomacy' },
  { id: 'statistics', label: 'Statistics', icon: 'stats' },
  { id: 'menu', label: 'Game menu', icon: 'menu' },
];

/** Empire mode: the whole game in four sections. */
export const EMPIRE_RAIL: { id: PanelId; label: string; icon: AnyIcon }[] = [
  { id: 'emp-upgrades', label: 'Upgrades (money)', icon: 'development' },
  { id: 'emp-research', label: 'Tech tree (XP)', icon: 'flask' },
  { id: 'emp-planets', label: 'Planets', icon: 'planet' },
  { id: 'emp-people', label: 'Inhabitants', icon: 'population' },
  { id: 'emp-military', label: 'Military', icon: 'military' },
  { id: 'emp-news', label: 'News', icon: 'timeline' },
  { id: 'menu', label: 'Game menu', icon: 'menu' },
];

/** Phase 8: sections that belong to Earth's civilization only (its nations, wars and the alien diplomacy of slot 1). */
const EARTH_ONLY: ReadonlySet<PanelId> = new Set(['world', 'wars', 'diplomacy']);

/** The rail of this session: multiplayer adds Players (first); a civilization on another world has no Earth sections. */
export function railItems(multi: boolean, earth: boolean): typeof RAIL {
  const base = earth ? RAIL : RAIL.filter((r) => !EARTH_ONLY.has(r.id));
  return multi ? [{ id: 'players', label: 'Players', icon: 'population' }, ...base] : base;
}

export function Rail() {
  const app = useApp();
  const open = openPanel.value;
  const multi = app.sessionMode.value === 'multi';
  void app.tick.value;
  const inbox = multi ? app.mpInbox.value.length : 0;
  const empire = !!app.state?.empire;
  const items = empire ? EMPIRE_RAIL : railItems(multi, app.isEarthCiv);
  const news = empire && open !== 'emp-news' ? unreadNews(app.state) : 0;
  const label = (l: string): string => (empire ? t(l) : l);
  return (
    <nav class={`gx-rail gx-glass${items.length > 16 ? ' is-dense' : ''}`} aria-label="Sections">
      {items.map((r) => (
        <button key={r.id} type="button" data-rail={r.id} class={`gx-rail__btn${open === r.id ? ' is-active' : ''}${r.id === 'menu' ? ' is-last' : ''}`} aria-pressed={open === r.id} aria-label={label(r.label)} onClick={() => togglePanel(r.id)}>
          <Icon id={r.icon} size={20} />
          {r.id === 'players' && inbox > 0 && <span class="gx-rail__badge" aria-label={`${inbox} open proposals`}>{inbox}</span>}
          {r.id === 'emp-news' && news > 0 && <span class="gx-rail__badge" aria-label={t('{n} new messages', { n: news })}>{news > 99 ? '99+' : news}</span>}
          <span class="gx-rail__tip" aria-hidden="true">{label(r.label)}</span>
        </button>
      ))}
    </nav>
  );
}

/* ------------------------------------------------------------------ event feed */

const FEED_MAX = 4;
const FEED_TTL_MS = 22_000;

function feedWorthy(e: GameEvent): boolean {
  return e.severity !== 'info' || e.kind === 'upgrade' || e.kind === 'tech';
}

export function EventFeed() {
  const app = useApp();
  const g = useGame();
  const seen = useRef<{ state: GameState | null; lastId: number }>({ state: null, lastId: 0 });
  const [items, setItems] = useState<{ e: GameEvent; at: number }[]>([]);
  const state = g?.state ?? null;
  const lastLogId = state && state.log.length ? state.log[state.log.length - 1].id : 0;

  useEffect(() => {
    if (!state) return;
    const s = seen.current;
    if (s.state !== state) {
      // A new or loaded game: only events from now on are news.
      s.state = state;
      s.lastId = lastLogId;
      setItems([]);
      return;
    }
    if (lastLogId <= s.lastId) return;
    const fresh: { e: GameEvent; at: number }[] = [];
    for (let i = state.log.length - 1; i >= 0 && state.log[i].id > s.lastId; i--) {
      if (feedWorthy(state.log[i]) && app.eventVisible(state.log[i])) fresh.unshift({ e: state.log[i], at: Date.now() });
    }
    s.lastId = lastLogId;
    if (fresh.length) setItems((cur) => [...cur, ...fresh].slice(-FEED_MAX));
  }, [state, lastLogId]);

  useEffect(() => {
    if (!items.length) return;
    const t = setInterval(() => {
      const now = Date.now();
      setItems((cur) => (cur.some((i) => now - i.at > FEED_TTL_MS) ? cur.filter((i) => now - i.at <= FEED_TTL_MS) : cur));
    }, 1000);
    return () => clearInterval(t);
  }, [items.length > 0]);

  if (!items.length) return null;
  return (
    <ol class="gx-feed" aria-label="Recent events">
      {items.map(({ e }) => (
        <li key={e.id}>
          <button
            type="button"
            class={`gx-feed__item gx-glass is-${e.severity}`}
            onClick={() => {
              if (app.state?.empire) { if (e.ref?.bodyId && app.state.empire.planets[e.ref.bodyId]) openEmpirePlanet(e.ref.bodyId); else if (e.kind === 'tech') openPanel.value = 'emp-research'; else if (e.kind === 'upgrade' || e.kind === 'economy') openPanel.value = 'emp-upgrades'; else if (e.kind === 'disaster' || e.icon === 'military') openPanel.value = 'emp-military'; else openPanel.value = 'emp-planets'; return; }
              if (e.kind === 'discovery' && e.ref?.bodyId && app.state) { openLife(app, { civId: e.ref.alienCivId ?? null }); return; }
              if (e.kind === 'space' && e.ref?.missionId !== undefined && app.state) { openMission(app, e.ref.missionId); return; }
              if (e.kind === 'space' && e.ref?.settlementId !== undefined && e.ref.bodyId) { app.focusBody(e.ref.bodyId); openPanel.value = 'planet'; return; }
              if (e.kind === 'galaxy' && app.state) { routeGalaxy(app, e); return; }
              statsTab.value = 'timeline'; focusEventId.value = e.id; openPanel.value = 'statistics';
            }}
          >
            <span class="gx-feed__icon"><Icon id={e.icon} size={15} /></span>
            <span class="gx-feed__text">
              <span class="gx-feed__title">{app.state?.empire ? tr(e.title) : e.title}</span>
              <span class="gx-feed__when">{app.state?.empire ? trDate(formatEmpireDate(e.age)) : formatCalendar(e.age)}</span>
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/** Phase 7: where a 'galaxy' event leads (event card, diplomacy, colony, or the system on the map). */
function routeGalaxy(app: ReturnType<typeof useApp>, e: GameEvent): void {
  const r = e.ref ?? {};
  if (r.galacticEventId !== undefined) openGalacticEvent(app, r.galacticEventId, r.systemId ?? null);
  else if (r.alienCivId) openDiplomacy(app, r.alienCivId);
  else if (r.settlementId !== undefined) openPanel.value = 'worlds';
  else if (r.systemId) openGalaxySystem(app, r.systemId);
  else openPanel.value = 'galaxy';
}

/* ------------------------------------------------------------------ major event */

const KICKER: Partial<Record<GameEvent['kind'], string>> = {
  era: 'A new era', tech: 'Major discovery', milestone: 'Milestone', population: 'Milestone', economy: 'Milestone',
  environment: 'Planetary alert', disaster: 'Catastrophe', discovery: 'Major discovery', society: 'Turning point', upgrade: 'Development complete', system: 'Notice', space: 'Space programme', galaxy: 'Galactic event',
};

function EventArt({ icon }: { icon: AnyIcon }) {
  return (
    <div class="gx-major__art" aria-hidden="true">
      <svg viewBox="0 0 320 160" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="gx-art-g" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#ffb58a" /><stop offset="0.34" stop-color="#ff7eb6" /><stop offset="0.68" stop-color="#8b7bff" /><stop offset="1" stop-color="#5ad1ff" />
          </linearGradient>
          <radialGradient id="gx-art-glow" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stop-color="#8b7bff" stop-opacity="0.55" /><stop offset="0.6" stop-color="#5ad1ff" stop-opacity="0.08" /><stop offset="1" stop-color="#5ad1ff" stop-opacity="0" />
          </radialGradient>
        </defs>
        <circle cx="160" cy="80" r="120" fill="url(#gx-art-glow)" />
        <g fill="none" stroke="url(#gx-art-g)" stroke-linecap="round">
          <ellipse class="gx-major__orbit" cx="160" cy="80" rx="150" ry="46" stroke-width="1" opacity="0.35" />
          <ellipse class="gx-major__orbit is-b" cx="160" cy="80" rx="112" ry="34" stroke-width="1" opacity="0.55" />
          <ellipse class="gx-major__orbit is-c" cx="160" cy="80" rx="74" ry="22" stroke-width="1.2" opacity="0.8" />
          <circle cx="160" cy="80" r="33" stroke-width="1.5" />
        </g>
        <circle cx="160" cy="80" r="32" fill="rgba(6,9,26,0.82)" />
        <g fill="url(#gx-art-g)">
          <circle cx="48" cy="54" r="2.5" /><circle cx="266" cy="100" r="3.5" /><circle cx="222" cy="52" r="2" /><circle cx="92" cy="110" r="1.800" />
        </g>
      </svg>
      <span class="gx-major__glyph"><Icon id={icon} size={30} /></span>
    </div>
  );
}

export function MajorEvent() {
  const app = useApp();
  const queue = app.majorEvents.value;
  const e = queue[0];
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => { btn.current?.focus(); }, [e?.id]);
  if (!e) return null;
  const isEra = e.kind === 'era';
  return (
    <div class="gx-major" role="dialog" aria-modal="true" aria-labelledby="gx-major-title">
      <div class="gx-major__card gx-glass" key={e.id}>
        <EventArt icon={e.icon} />
        <div class="gx-major__body">
          <span class="gx-major__kicker">{t(KICKER[e.kind] ?? 'Major event')} · {app.state?.empire ? trDate(formatEmpireDate(e.age)) : formatCalendar(e.age)}</span>
          <h2 id="gx-major-title" class={isEra ? 'gx-gradtext' : ''}>{tr(e.title)}</h2>
          <p class="gx-major__text">{tr(e.text)}</p>
          {e.consequences && e.consequences.length > 0 && (
            <div class="gx-major__cons">
              <span class="gx-label">{t('What changes')}</span>
              <ul>
                {e.consequences.map((c, i) => <li key={i}><Icon id="chevron" size={12} /><span>{tr(c)}</span></li>)}
              </ul>
            </div>
          )}
          <div class="gx-major__foot">
            {queue.length > 1 && <span class="gx-dim">{t('{n} more to review', { n: queue.length - 1 })}</span>}
            {app.state?.empire && e.ref?.bodyId && app.state.empire.planets[e.ref.bodyId] && (
              <button type="button" class="gx-btn gx-major__world" data-body={e.ref.bodyId} onClick={() => { const b = e.ref!.bodyId!; app.dismissMajorEvent(e.id); openEmpirePlanet(b); app.focusBody(b); }}><Icon id="planet" size={14} />{t('View planet')}</button>
            )}
            {!app.state?.empire && e.kind === 'discovery' && e.ref?.bodyId && (
              <>
                <button type="button" class="gx-btn gx-major__world" data-body={e.ref.bodyId} onClick={() => { const b = e.ref!.bodyId!; app.dismissMajorEvent(e.id); app.focusBody(b); }}><Icon id="focus" size={14} />Show world</button>
                <button type="button" class="gx-btn gx-major__life" onClick={() => { app.dismissMajorEvent(e.id); openLife(app, { civId: e.ref?.alienCivId ?? null }); }}><Icon id="dna" size={14} />Life & species</button>
              </>
            )}
            {!app.state?.empire && e.kind === 'space' && (
              <>
                {e.ref?.bodyId && <button type="button" class="gx-btn gx-major__world" data-body={e.ref.bodyId} onClick={() => { const b = e.ref!.bodyId!; app.dismissMajorEvent(e.id); app.focusBody(b); if (e.ref?.settlementId !== undefined) openPanel.value = 'planet'; }}><Icon id="focus" size={14} />Show world</button>}
                {e.ref?.missionId !== undefined && <button type="button" class="gx-btn gx-major__mission" onClick={() => { app.dismissMajorEvent(e.id); openMission(app, e.ref!.missionId!); }}><Icon id="rocket" size={14} />Mission</button>}
                {e.ref?.missionId === undefined && <button type="button" class="gx-btn gx-major__space" onClick={() => { app.dismissMajorEvent(e.id); openPanel.value = 'space'; }}><Icon id="rocket" size={14} />Space programme</button>}
                {e.ref?.alienCivId && <button type="button" class="gx-btn gx-major__life" onClick={() => { app.dismissMajorEvent(e.id); openLife(app, { civId: e.ref?.alienCivId ?? null }); }}><Icon id="dna" size={14} />Life & species</button>}
              </>
            )}
            {e.kind === 'galaxy' && (
              <>
                {e.ref?.systemId && <button type="button" class="gx-btn gx-major__galaxy" data-system={e.ref.systemId} onClick={() => { const id = e.ref!.systemId!; app.dismissMajorEvent(e.id); openGalaxySystem(app, id); }}><Icon id="galaxy" size={14} />On the galaxy map</button>}
                {e.ref?.alienCivId && <button type="button" class="gx-btn gx-major__diplomacy" onClick={() => { app.dismissMajorEvent(e.id); openDiplomacy(app, e.ref!.alienCivId!); }}><Icon id="diplomacy" size={14} />Diplomacy</button>}
                {e.ref?.settlementId !== undefined && <button type="button" class="gx-btn gx-major__worlds" onClick={() => { app.dismissMajorEvent(e.id); openPanel.value = 'worlds'; }}><Icon id="home" size={14} />Worlds</button>}
                {e.ref?.galacticEventId !== undefined && <button type="button" class="gx-btn gx-major__gevent" onClick={() => { app.dismissMajorEvent(e.id); openGalacticEvent(app, e.ref!.galacticEventId!, e.ref?.systemId ?? null); }}><Icon id="eye" size={14} />Details</button>}
              </>
            )}
            {e.kind === 'space' && e.ref?.alienCivId && app.state && app.sim.alienDiplomacyView(app.state, e.ref.alienCivId)?.standing === 'open' && (
              <button type="button" class="gx-btn gx-major__diplomacy" onClick={() => { app.dismissMajorEvent(e.id); openDiplomacy(app, e.ref!.alienCivId!); }}><Icon id="diplomacy" size={14} />Diplomacy</button>
            )}
            <button ref={btn} type="button" class="gx-btn is-primary gx-major__continue" onClick={() => app.dismissMajorEvent(e.id)}>{t('Continue')}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ view controls, busy, notices */

const LEVEL_NAME: Record<string, string> = { surface: 'Surface', planet: 'Planet', system: 'System', galaxy: 'Galaxy', universe: 'Universe' };

function nameOf(app: ReturnType<typeof useApp>, id: string | null): string {
  if (!id) return '—';
  const s = app.displayState;
  const sys = app.sim.system(s, app.viewedSystem.peek());
  if (sys.star.id === id) return sys.star.name;
  return sys.bodies.find((b) => b.id === id)?.name ?? id;
}

export function ViewControls() {
  const app = useApp();
  const v = app.view.value;
  const busy = app.busy.value;
  const galaxy = app.viewMode.value === 'galaxy';
  const atSystem = !galaxy && v.level !== 'planet' && v.level !== 'surface';
  const viewed = app.viewedSystem.value;
  const s = app.displayState;
  const playing = app.screen.value === 'game';
  const away = playing && !galaxy && viewed !== s.player.homeSystemId;
  const map = galaxy ? app.galaxyMap.value : null;
  const sel = galaxy ? app.selectedGalaxySystem.value : null;
  const selName = sel && map ? map.names[map.ids.indexOf(sel)] ?? sel : null;
  const toSystem = (level: ViewLevel) => { if (galaxy) app.setViewMode('system'); app.zoomToLevel(level); };
  return (
    <div class="gx-view">
      {away && (
        <div class="gx-away gx-glass" role="status">
          <Icon id="star" size={14} />
          <span>Viewing <strong>{app.sim.system(s, viewed).name}</strong></span>
          <button type="button" class="gx-btn is-small" onClick={() => app.viewHome()}><Icon id="home" size={13} />Back to {app.sim.system(s, s.player.homeSystemId).name}</button>
        </div>
      )}
      {busy && !galaxy && (
        <div class="gx-busy gx-glass" role="status"><i class="gx-spinner" aria-hidden="true" />{t('Preparing the view…')}</div>
      )}
      <div class="gx-view__bar gx-glass">
        <div class="gx-view__where">
          <span class="gx-label">{galaxy ? t('Galaxy map') : t(`${LEVEL_NAME[v.level] ?? v.level} view`)}</span>
          <span class="gx-view__focus">
            {galaxy ? (selName ?? (map ? `${formatInteger(map.count)} systems` : '—')) : tr(nameOf(app, v.focusId))}
            {!galaxy && v.altitudeKm > 0 && <small> · {t('{km} km up', { km: formatNumber(v.altitudeKm, 'long') })}</small>}
          </span>
        </div>
        <div class="gx-seg" role="group" aria-label={t('View level')}>
          <button type="button" aria-pressed={!galaxy && !atSystem} onClick={() => toSystem('planet')}><Icon id="planet" size={14} />{t('Planet')}</button>
          <button type="button" aria-pressed={atSystem} onClick={() => toSystem('system')}><Icon id="system" size={14} />{t('System')}</button>
          {playing && !s.empire && <button type="button" class="gx-view__galaxy" aria-pressed={galaxy} title="Galaxy map (G)" onClick={() => app.setViewMode(galaxy ? 'system' : 'galaxy')}><Icon id="galaxy" size={14} />Galaxy</button>}
        </div>
      </div>
    </div>
  );
}

export function Notices() {
  const app = useApp();
  const n = app.notice.value;
  useEffect(() => {
    if (!n) return;
    const timer = setTimeout(() => app.clearNotice(n.id), n.kind === 'error' ? 7000 : 4200);
    return () => clearTimeout(timer);
  }, [n?.id]);
  if (!n) return null;
  return (
    <div class={`gx-notice gx-glass is-${n.kind}`} role={n.kind === 'error' ? 'alert' : 'status'} key={n.id}>
      <Icon id={n.kind === 'error' ? 'alert' : n.kind === 'success' ? 'check' : 'eye'} size={15} />
      <span>{tr(n.text)}</span>
      <button type="button" class="gx-btn is-ghost is-small is-icon" aria-label="Dismiss" onClick={() => app.clearNotice(n.id)}><Icon id="close" size={13} /></button>
    </div>
  );
}

/* ------------------------------------------------------------------ body labels */

/** Positions DOM nodes straight from the renderer every animation frame — no signals, no re-render. */
export function Labels() {
  const app = useApp();
  const show = app.settings.value.showLabels;
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el || !show) return;
    const nodes = new Map<string, { node: HTMLSpanElement; w: number; h: number }>();
    const RANK = { star: 0, planet: 1, moon: 2 } as const;
    let raf = 0;
    const loop = (): void => {
      raf = requestAnimationFrame(loop);
      const labels = app.renderer.getLabels();
      const live = new Set<string>();
      // Declutter: the star, then planets, then moons (bigger on screen first) claim their boxes; a
      // label that would overlap one already placed, or sit under a HUD card, is hidden this frame.
      const origin = el.getBoundingClientRect();
      const taken: [number, number, number, number][] = [];
      for (const g of document.querySelectorAll<HTMLElement>('.gx-glass')) {
        const r = g.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) taken.push([r.left - origin.left, r.top - origin.top, r.right - origin.left, r.bottom - origin.top]);
      }
      const order = [...labels].sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.screenRadius - a.screenRadius);
      for (const l of order) {
        live.add(l.id);
        let entry = nodes.get(l.id);
        if (!entry) {
          const node = document.createElement('span');
          node.className = `gx-bodylabel is-${l.kind}`;
          node.textContent = tr(l.name);
          el.append(node);
          entry = { node, w: node.offsetWidth, h: node.offsetHeight };
          nodes.set(l.id, entry);
        }
        const node = entry.node;
        const x = Math.round(l.x + l.screenRadius * 0.72 + 8), y = Math.round(l.y - l.screenRadius * 0.72 - 8);
        const box: [number, number, number, number] = [x - 2, y - entry.h - 2, x + entry.w + 2, y + 2];
        const blocked = taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1]);
        if (!l.visible || l.emphasis <= 0.01 || blocked) {
          if (node.style.display !== 'none') node.style.display = 'none';
          continue;
        }
        taken.push(box);
        if (node.style.display === 'none') node.style.display = '';
        node.style.opacity = l.emphasis.toFixed(2);
        node.style.transform = `translate3d(${x}px, ${y}px, 0) translateY(-100%)`;
      }
      if (nodes.size > live.size) {
        for (const [id, e] of nodes) if (!live.has(id)) { e.node.remove(); nodes.delete(id); }
      }
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); el.textContent = ''; };
  }, [show, app, lang.value]);

  return <div ref={host} class="gx-labels" aria-hidden="true" />;
}
