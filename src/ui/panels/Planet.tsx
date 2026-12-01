/**
 * Planet: everything the player knows about the selected body of the viewed star system —
 * conditions, climate, surface, resources, hazards, suitability for their species — plus the
 * live simulated values of home-system worlds. Every value comes from a knowledge-gated sim view.
 */
import { formatDuration, formatInteger, formatNumber, formatTemperature } from '@/core/format';
import type { BodyId, StarDescriptor, StarSystemView } from '@/sim/types';
import { PanelHeader, Section } from '../common';
import { openPanel, useGame } from '../ctx';
import { Icon } from '../icons';
import { Fact, KIND_NAME, TechLink } from '../planetary/common';
import { AtmosphereSection, ClimateSection, HazardsSection, OrbitFacts, PhysicalFacts, ResourcesSection, SurfaceSection } from '../planetary/Conditions';
import { SuitabilityCard } from '../planetary/Suitability';
import { LifeSection } from '../life/LifeSection';
import { SpaceSection } from '../space/SpaceSection';

const KNOWLEDGE = ['Unknown to your civilization', 'Detected', 'Surveyed', 'Explored'] as const;

function StarDetails({ star, view }: { star: StarDescriptor; view: StarSystemView }) {
  return (
    <Section title="Star">
      <dl class="gx-facts">
        <Fact k="Spectral class" v={star.spectralClass} />
        <Fact k="Surface temperature" v={`${formatInteger(star.temperatureK)} K`} />
        <Fact k="Radius" v={`${formatInteger(star.radiusKm)} km`} />
        <Fact k="Mass" v={`${formatNumber(star.massSolar, 'long')} solar`} />
        <Fact k="Luminosity" v={`${formatNumber(star.luminositySolar, 'long')} solar`} />
        <Fact k="Lifetime" v={formatDuration(star.lifetime)} />
        {!view.isHome && <Fact k="Distance" v={`${formatNumber(view.distanceLy, 'long')} light-years`} />}
        <Fact k="Habitable zone" v={`${formatNumber(view.habitableZoneAu[0], 'long', 2)} – ${formatNumber(view.habitableZoneAu[1], 'long', 2)} AU`} />
      </dl>
    </Section>
  );
}

export function PlanetPanel({ onClose }: { onClose: () => void }) {
  const g = useGame();
  if (!g) return null;
  const { app, state, civ } = g;
  const sim = app.sim;
  const systemId = app.viewedSystem.value;
  const system = sim.system(state, systemId);
  const view = sim.systemView(state, systemId);
  // The home system lists every body (undetected ones say so); elsewhere only what has been detected exists for the player.
  const listed: { id: BodyId; name: string; kind: string }[] = view.isHome ? system.bodies : view.bodies;
  const sel = app.selection.value;
  const selected = sel && (sel === system.star.id || listed.some((b) => b.id === sel)) ? sel : view.isHome ? state.player.homeBodyId ?? system.star.id : system.star.id;
  const focusId = app.view.value.focusId;
  const isStar = selected === system.star.id;
  const body = isStar ? null : system.bodies.find((b) => b.id === selected) ?? null;
  const c = body ? sim.bodyConditions(state, body.id) : null;
  const k = c?.knowledge.level ?? 0;
  const nameOf = (id: string): string => (id === system.star.id ? system.star.name : system.bodies.find((b) => b.id === id)?.name ?? id);
  const title = isStar ? system.star.name : body?.name ?? 'Planet';
  const kicker = isStar ? `Star · ${system.name} system` : body && c ? `${KIND_NAME[body.kind]} · ${c.classLabel}` : system.name;
  const isHomeWorld = !!body && body.id === state.player.homeBodyId;
  const info = body && view.isHome && k >= 2 ? sim.bodyInfo(state, body.id) : null;
  const climate = body ? sim.climateView(state, body.id) : null;

  return (
    <>
      <PanelHeader icon={isStar ? 'star' : 'planet'} kicker={kicker} title={title} onClose={onClose}>
        {selected && (
          <button type="button" class="gx-btn is-small" disabled={focusId === selected} onClick={() => app.focusBody(selected)} aria-label={`Focus the camera on ${title}`}>
            <Icon id="focus" size={14} />{focusId === selected ? 'In view' : 'Focus'}
          </button>
        )}
      </PanelHeader>
      <div class="gx-panel__body gx-scroll">
        {!view.isHome && (
          <p class="gx-note gx-elsewhere">
            <Icon id="star" size={15} />
            <span>{system.name} · {formatNumber(view.distanceLy, 'long')} light-years away{view.origin.bodies === 'procedural' ? ' · its planets are generated (procedural)' : ''}.</span>
            <button type="button" class="gx-btn is-small" onClick={() => app.viewHome()}><Icon id="home" size={13} />Back to {sim.system(state, state.player.homeSystemId).name}</button>
          </p>
        )}
        <div class="gx-bodies" role="listbox" aria-label={`Bodies of the ${system.name} system`}>
          <button type="button" role="option" aria-selected={isStar} class={`gx-body is-star${isStar ? ' is-selected' : ''}`} onClick={() => app.select(system.star.id)}>
            <Icon id="star" size={14} />{system.star.name}
          </button>
          {listed.map((b) => (
            <button key={b.id} type="button" role="option" data-body={b.id} aria-selected={b.id === selected} class={`gx-body is-${b.kind}${b.id === selected ? ' is-selected' : ''}${b.id === state.player.homeBodyId ? ' is-home' : ''}`} onClick={() => app.select(b.id)}>
              {b.id === state.player.homeBodyId && <Icon id="home" size={13} />}{b.name}
            </button>
          ))}
          {listed.length === 0 && <span class="gx-dim gx-hint">No planets detected around this star yet.</span>}
        </div>
        {c && (
          <p class="gx-knowledge">
            <span class={`gx-tag is-k${k}`} data-knowledge={k}>{KNOWLEDGE[k]}</span>
            {isHomeWorld && <span class="gx-tag is-home">Home world</span>}
            {view.origin.bodies === 'procedural' && <span class="gx-tag" title="Generated from the universe seed; not a known real exoplanet">Procedural world</span>}
          </p>
        )}
        {isStar && <StarDetails star={system.star} view={view} />}
        {isStar && view.isHome === false && view.bodies.length > 0 && (
          <p class="gx-dim gx-hint">Select a world above, or open <button type="button" class="gx-techlink" onClick={() => (openPanel.value = 'systems')}>Stars & worlds</button> for the whole system.</p>
        )}
        {body && c && k === 0 && (
          <p class="gx-note"><Icon id="eye" size={15} /><span>Your civilization has not yet detected this world.{c.knowledge.next && <> {c.knowledge.next.text}</>}</span></p>
        )}
        {body && c && k > 0 && (
          <>
            {k < 3 && c.knowledge.next && (
              <p class="gx-note gx-next" data-next-level={c.knowledge.next.level}>
                <Icon id="eye" size={15} />
                <span>
                  {k === 1 ? 'Only detected: its size and orbit are known.' : 'Surveyed from afar: surface, resources and geology are not mapped.'} {c.knowledge.next.text}
                  {c.knowledge.next.techIds.length > 0 && <span class="gx-techlinks">{c.knowledge.next.techIds.map((t) => <TechLink key={t} app={app} id={t} />)}</span>}
                </span>
              </p>
            )}
            <SuitabilityCard app={app} state={state} civ={civ} view={sim.suitabilityView(state, body.id)} />
            <LifeSection app={app} state={state} bodyId={body.id} />
            <SpaceSection app={app} state={state} civ={civ} bodyId={body.id} systemId={systemId} />
            <OrbitFacts c={c} parentName={nameOf(body.parentId)} />
            <PhysicalFacts c={c} climate={climate} />
            {info && (
              <Section title="Now">
                <dl class="gx-facts is-live">
                  <Fact k="Mean temperature" v={formatTemperature(info.current.meanTempC)} />
                  <Fact k="Sea level" v={`${info.current.seaLevelM >= 0 ? '+' : '−'}${Math.abs(info.current.seaLevelM).toFixed(2)} m`} />
                  {info.current.co2ppm !== null && <Fact k="CO₂" v={`${formatInteger(info.current.co2ppm)} ppm`} />}
                  <Fact k="Population" v={info.current.population > 0 ? `${formatNumber(info.current.population, 'long')}${info.current.civId === civ.id ? ` · ${civ.name}` : ''}` : 'Uninhabited'} />
                </dl>
              </Section>
            )}
            <AtmosphereSection app={app} c={c} />
            <ClimateSection app={app} c={c} climate={climate} />
            <SurfaceSection app={app} c={c} biomes={sim.biomeView(state, body.id)} />
            <ResourcesSection app={app} c={c} resources={sim.resourceView(state, body.id)} />
            <HazardsSection app={app} c={c} hazards={sim.envHazards(state, body.id)} />
          </>
        )}
      </div>
    </>
  );
}

