/**
 * Stars & worlds: the nearby star systems the player knows of, what their telescopes reveal about
 * each, and the switch that shows another system in the 3D view. Every value comes from
 * `sim.systemViews` / `sim.observation` (knowledge-gated).
 */
import { formatInteger, formatNumber } from '@/core/format';
import type { StarSystemView, SystemBodySummary } from '@/sim/types';
import type { GameApp } from '@/app/GameApp';
import { PanelHeader, Section } from '../common';
import { openPanel, useGame } from '../ctx';
import { Icon } from '../icons';
import { Fact, TechLink, className } from '../planetary/common';

const KNOW = ['Star only'] as const;

/** The world with the best known score; `min` < `score` while some of its factors are unknown. */
function bestSuitability(v: StarSystemView): { score: number; min: number } | null {
  let best: { score: number; min: number } | null = null;
  for (const b of v.bodies) if (b.suitability !== null && (best === null || b.suitability > best.score)) best = { score: b.suitability, min: b.suitabilityMin ?? b.suitability };
  return best;
}

/** Score, or its range while partly known ("12–89"). */
const scoreText = (score: number, min: number) => (Math.round(min) < Math.round(score) ? `${Math.round(min)}–${Math.round(score)}` : String(Math.round(score)));

/** How much is known of a system's worlds, by level ("2 explored · 12 surveyed"); 'Star only' when none. */
function knowText(v: StarSystemView): string {
  if (!v.bodies.length) return KNOW[0];
  const n = [0, 0, 0, 0];
  for (const b of v.bodies) n[b.knowledge]++;
  return ([[3, 'explored'], [2, 'surveyed'], [1, 'detected']] as const).filter(([k]) => n[k] > 0).map(([k, w]) => `${n[k]} ${w}`).join(' · ');
}

function BodyRow({ app, b, home }: { app: GameApp; b: SystemBodySummary; home: boolean }) {
  const open = (): void => { app.focusBody(b.id); openPanel.value = 'planet'; };
  return (
    <li class={`gx-sysbody is-${b.kind}${home ? ' is-home' : ''}`} data-body={b.id}>
      <button type="button" onClick={open} aria-label={`Show ${b.name}`}>
        <span class="gx-sysbody__name">{home && <Icon id="home" size={12} />}{b.name}</span>
        <span class="gx-sysbody__class">{b.class === null ? 'Unclassified' : className(app, b.class)}</span>
        <span class="gx-sysbody__num">{b.radiusKm === null ? '—' : `${formatInteger(b.radiusKm)} km`}</span>
        <span class="gx-sysbody__num">{b.kind === 'moon' ? 'moon' : b.orbitAu === null ? '—' : `${formatNumber(b.orbitAu, 'long', 2)} AU`}</span>
        <strong class="gx-sysbody__suit" data-suitability={b.suitability ?? ''} title={b.suitability !== null && b.suitabilityMin !== null && b.suitabilityMin < b.suitability ? 'Partly known: the score lies in this range' : undefined}>{b.suitability === null ? '?' : scoreText(b.suitability, b.suitabilityMin ?? b.suitability)}</strong>
      </button>
    </li>
  );
}

function ViewedSystem({ app, v, homeBodyId }: { app: GameApp; v: StarSystemView; homeBodyId: string | null }) {
  const s = v.star;
  return (
    <Section title={v.isHome ? 'Home system' : 'In view'} class="gx-sysview" aside={<span class={`gx-tag is-k${v.knowledge.level}`}>{v.knowledge.label}</span>}>
      <div class="gx-sysview__head">
        <h3>{v.name}</h3>
        <span class="gx-dim">{v.origin.star === 'catalog' ? 'Real star' : 'Generated star'} · {v.origin.bodies === 'authored' ? 'known planets' : 'procedural planets'}</span>
      </div>
      <dl class="gx-facts">
        <Fact k="Star" v={`${s.spectralClass} · ${formatInteger(s.temperatureK)} K`} />
        <Fact k="Distance" v={v.isHome ? 'Home' : `${formatNumber(v.distanceLy, 'long')} ly`} />
        <Fact k="Luminosity" v={`${formatNumber(s.luminositySolar, 'long')} solar`} />
        <Fact k="Habitable zone" v={`${formatNumber(v.habitableZoneAu[0], 'long', 2)} – ${formatNumber(v.habitableZoneAu[1], 'long', 2)} AU`} />
      </dl>
      {v.bodies.length === 0 ? (
        <p class="gx-note"><Icon id="eye" size={15} /><span>No planets are known around this star. {v.knowledge.next?.text}{v.knowledge.next && v.knowledge.next.techIds.length > 0 && <span class="gx-techlinks">{v.knowledge.next.techIds.map((t) => <TechLink key={t} app={app} id={t} />)}</span>}</span></p>
      ) : (
        <>
          <div class="gx-sysbody gx-sysbody__head" aria-hidden="true"><span>World</span><span>Class</span><span>Radius</span><span>Orbit</span><span>Suit.</span></div>
          <ul class="gx-sysbodies" aria-label={`Known worlds of ${v.name}`}>
            {v.bodies.map((b) => <BodyRow key={b.id} app={app} b={b} home={b.id === homeBodyId} />)}
          </ul>
          {v.knowledge.level < 3 && v.knowledge.next && (
            <p class="gx-dim gx-hint">{v.knowledge.next.label}: {v.knowledge.next.text}{v.knowledge.next.techIds.length > 0 && <span class="gx-techlinks">{v.knowledge.next.techIds.map((t) => <TechLink key={t} app={app} id={t} />)}</span>}</p>
          )}
        </>
      )}
    </Section>
  );
}

export function SystemsPanel({ onClose }: { onClose: () => void }) {
  const g = useGame();
  if (!g) return null;
  const { app, state } = g;
  const sim = app.sim;
  const views = sim.systemViews(state);
  const obs = sim.observation(state);
  const viewedId = app.viewedSystem.value;
  const viewed = views.find((v) => v.id === viewedId) ?? views[0];
  const home = views.find((v) => v.isHome) ?? views[0];
  const reach = obs.detectLy > 0 || obs.surveyLy > 0 || obs.exploreLy > 0;

  return (
    <>
      <PanelHeader icon="star" kicker={`${views.length - 1} nearby stars`} title="Stars & worlds" onClose={onClose}>
        {!viewed.isHome && (
          <button type="button" class="gx-btn is-small" onClick={() => app.viewHome()} aria-label={`Back to the ${home.name} system`}><Icon id="home" size={13} />{home.name}</button>
        )}
      </PanelHeader>
      <div class="gx-panel__body gx-scroll">
        {!viewed.isHome && <ViewedSystem app={app} v={viewed} homeBodyId={state.player.homeBodyId} />}
        <Section title="Nearby stars" aside={<span class="gx-dim gx-hint">Select one to view it</span>}>
          <ul class="gx-systems" aria-label="Star systems">
            {views.map((v) => {
              const best = bestSuitability(v);
              const on = v.id === viewed.id;
              return (
                <li key={v.id} data-system={v.id}>
                  <button type="button" class={`gx-system${on ? ' is-selected' : ''}`} aria-pressed={on} onClick={() => app.viewSystem(v.id)}>
                    <i class="gx-system__dot" style={{ background: `rgb(${v.star.color.map((c) => Math.round(Math.min(1, Math.pow(c, 1 / 2.2)) * 255)).join(',')})` }} aria-hidden="true" />
                    <span class="gx-system__name">{v.isHome && <Icon id="home" size={12} />}{v.name}<small>{v.star.spectralClass}</small></span>
                    <span class="gx-system__dist">{v.isHome ? 'Home' : `${formatNumber(v.distanceLy, 'long')} ly`}</span>
                    <span class="gx-system__know">{knowText(v)}</span>
                    <strong class={`gx-system__suit${best === null ? '' : best.min >= 65 ? ' is-good' : best.min >= 40 ? ' is-mid' : ' is-low'}`} title={best && best.min < best.score ? 'Best suitability for your species: partly known, so the true score lies in this range' : 'Best suitability for your species'}>{best === null ? '' : scoreText(best.score, best.min)}</strong>
                  </button>
                </li>
              );
            })}
          </ul>
        </Section>
        <Section title="Observation reach">
          {reach ? (
            <dl class="gx-facts is-three">
              <Fact k="Planets detected" v={`${formatNumber(obs.detectLy, 'long')} ly`} />
              <Fact k="Surveyed" v={obs.surveyLy > 0 ? `${formatNumber(obs.surveyLy, 'long')} ly` : 'None'} />
              <Fact k="Explored" v={obs.exploreLy > 0 ? `${formatNumber(obs.exploreLy, 'long')} ly` : 'None'} />
            </dl>
          ) : (
            <p class="gx-note"><Icon id="eye" size={15} /><span>Without telescopes that find planets, only the stars themselves are known.</span></p>
          )}
          {obs.sources.length > 0 && <p class="gx-dim gx-hint">From {obs.sources.map((s) => s.name).join(', ')}.</p>}
        </Section>
        {viewed.isHome && <ViewedSystem app={app} v={viewed} homeBodyId={state.player.homeBodyId} />}
      </div>
    </>
  );
}
