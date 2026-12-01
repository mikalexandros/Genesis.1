/**
 * Life & species: the player's discoveries of life beyond Earth, the intelligent species and alien
 * civilizations they reveal (as observed — light-delayed and detection-gated), the targeted search
 * programme, and the model's galaxy-wide life statistics (a sample, labelled as such).
 * Every value comes from a `sim.*` life view; unknown values say so.
 */
import { formatCalendar, formatDuration, formatNumber, formatPercent, formatPower } from '@/core/format';
import type { GameApp } from '@/app/GameApp';
import type { AlienCivView, CivState, GameState, SpeciesView } from '@/sim/types';
import { PanelHeader, Section } from '../common';
import { lifeTab, useGame } from '../ctx';
import { Icon } from '../icons';
import { Fact, TechLink, known, techStatus } from '../planetary/common';
import { SuitabilityCard } from '../planetary/Suitability';
import { SpeciesPortraitSvg } from '../life/Portrait';
import {
  BIOCHEM, BODY_PLAN, COMMUNICATION, EXTREME, HABITAT, REPRODUCTION, SOCIAL, SignatureList, StageLadder, distanceText, lightDelayText, openLife,
} from '../life/common';

const STATUS: Record<NonNullable<AlienCivView['status']>, string> = {
  rising: 'Rising', stable: 'Stable', declining: 'Declining', collapsed: 'Collapsed', recovering: 'Recovering', extinct: 'Extinct', emigrated: 'Emigrated',
};

function bodyName(app: GameApp, state: GameState, id: string): string {
  try { return app.sim.body(state, id).name; } catch { return id; }
}

function ShowWorld({ app, bodyId, label }: { app: GameApp; bodyId: string; label?: string }) {
  return (
    <button type="button" class="gx-btn is-small" data-show-world={bodyId} onClick={() => app.focusBody(bodyId)}>
      <Icon id="focus" size={13} />{label ?? 'Show in 3D'}
    </button>
  );
}

/* ------------------------------------------------------------------ targeted search programme */

function Programme({ app, state, civ }: { app: GameApp; state: GameState; civ: CivState }) {
  const prog = app.sim.lifeProgramme;
  const st = techStatus(app, state, civ, prog.techId);
  const cur = state.life.programme;
  const systems = app.sim.systemViews(state).filter((s) => !s.isHome);
  const point = (systemId: string | null): void => {
    const r = app.dispatch({ type: 'life.observe', civId: civ.id, systemId });
    if (!r.ok) app.pushNotice('error', r.error ?? 'Could not change the search programme.');
  };
  return (
    <Section title="Targeted search" class="gx-prog">
      <p class="gx-dim gx-hint">{prog.effect}</p>
      {st.status !== 'completed' ? (
        <p class="gx-note" data-prog="locked"><Icon id="lock" size={15} /><span>Needs <TechLink app={app} id={prog.techId} /> first.</span></p>
      ) : (
        <div class="gx-prog__row" data-prog={cur ? cur.systemId : 'none'}>
          <label class="gx-sr" for="gx-prog-target">Target star system</label>
          <select id="gx-prog-target" class="gx-select" value={cur?.systemId ?? ''} onChange={(e) => point((e.currentTarget as HTMLSelectElement).value || null)}>
            <option value="">All-sky survey (no target)</option>
            {systems.map((s) => <option key={s.id} value={s.id}>{s.name} · {formatNumber(s.distanceLy, 'long', 3)} ly</option>)}
          </select>
          {cur && <small class="gx-dim">Listening since {formatCalendar(cur.since)}</small>}
        </div>
      )}
    </Section>
  );
}

/* ------------------------------------------------------------------ discoveries */

function Discoveries({ app, state, civ }: { app: GameApp; state: GameState; civ: CivState }) {
  const list = app.sim.discoveries(state);
  return (
    <>
      <Programme app={app} state={state} civ={civ} />
      <Section title="Discoveries" aside={<span class="gx-dim">{list.length}</span>}>
        {list.length === 0 && (
          <div class="gx-note"><Icon id="eye" size={15} /><span>No sign of life beyond Earth has been detected yet. Spectroscopy of nearby worlds reveals biosignatures; radio, optical and infrared surveys reveal technosignatures.</span></div>
        )}
        <ol class="gx-finds" aria-label="Life discoveries">
          {list.map((d) => (
            <li key={d.id} class={`gx-find is-${d.category}`} data-discovery={d.id} data-kind={d.kind} data-body={d.bodyId}>
              <div class="gx-find__head">
                <Icon id={d.category === 'biosignature' ? 'leaf' : 'satellite'} size={15} />
                <strong>{d.name}</strong>
                <span class="gx-dim">{formatCalendar(d.detectedAt)}</span>
              </div>
              <p class="gx-find__where">{d.bodyName} · {d.systemName} · {distanceText(d.distanceLy)}</p>
              <p class="gx-find__text gx-dim">{d.text}</p>
              <div class="gx-find__acts">
                {d.techId ? <TechLink app={app} id={d.techId} /> : <span class="gx-dim">from its known surface</span>}
                <ShowWorld app={app} bodyId={d.bodyId} />
                {d.civId && <button type="button" class="gx-btn is-small" onClick={() => openLife(app, { civId: d.civId })}><Icon id="society" size={13} />Civilization</button>}
              </div>
            </li>
          ))}
        </ol>
      </Section>
      <Section title="What can be detected">
        <ul class="gx-sigdefs">
          {app.sim.signatureDefs.map((s) => (
            <li key={s.id} data-sigdef={s.id}><span class={`gx-tag is-${s.category}`}>{s.category === 'biosignature' ? 'Bio' : 'Techno'}</span><strong>{s.name}</strong><small class="gx-dim">{s.description}</small></li>
          ))}
        </ul>
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ species */

function SpeciesCard({ app, state, civ, sp, open }: { app: GameApp; state: GameState; civ: CivState; sp: SpeciesView; open: boolean }) {
  const title = sp.name ? `${sp.name} (${sp.designation})` : sp.designation;
  const n = (v: number | null, fmt: (v: number) => string): string => known(v, fmt);
  return (
    <article class={`gx-species${open ? ' is-open' : ''}`} data-species={sp.id} data-insight={sp.insight}>
      <button type="button" class="gx-species__head" aria-expanded={open} onClick={() => app.selectSpecies(open ? null : sp.id)}>
        <div class="gx-species__pic">
          {sp.portrait && sp.bodyPlan ? (
            <SpeciesPortraitSvg portrait={sp.portrait} bodyPlan={sp.bodyPlan} size={open ? 132 : 64} title={`Reconstruction of the ${sp.name ?? sp.designation}`} />
          ) : (
            <span class="gx-portrait is-unknown" style={{ width: open ? '132px' : '64px', height: open ? '132px' : '64px' }} title="Appearance unknown until their signals are decoded">?</span>
          )}
        </div>
        <div class="gx-species__titles">
          <span class="gx-label">{sp.insight === 'contacted' ? 'Contacted by probe' : sp.insight === 'decoded' ? 'Signals decoded' : 'Detected'}</span>
          <strong>{title}</strong>
          <span class="gx-dim">Home world {bodyName(app, state, sp.homeBodyId)}</span>
        </div>
        <Icon id="chevron" size={14} />
      </button>
      {open && (
        <div class="gx-species__body">
          {sp.insight === 'detected' && (
            <p class="gx-note gx-unknown" data-unknown="species"><Icon id="eye" size={15} /><span>Body, behaviour and appearance stay unknown until their signals are decoded by a targeted search programme. Only what their home world tells is known.</span></p>
          )}
          <dl class="gx-facts">
            <Fact k="Body plan" v={sp.bodyPlan ? BODY_PLAN[sp.bodyPlan] : 'Unknown'} />
            <Fact k="Habitat" v={sp.habitat ? HABITAT[sp.habitat] : 'Unknown'} />
            <Fact k="Adapted to" v={sp.extremes === null ? 'Unknown' : sp.extremes.length ? sp.extremes.map((e) => EXTREME[e]).join(', ') : 'No extremes (temperate home)'} />
            <Fact k="Typical mass" v={n(sp.massKg, (v) => `${formatNumber(v, 'long', 3)} kg`)} />
            <Fact k="Size" v={n(sp.sizeM, (v) => `${formatNumber(v, 'long', 3)} m`)} />
            <Fact k="Intelligence (human = 1)" v={n(sp.intelligence, (v) => formatNumber(v, 'long', 2))} />
            <Fact k="Lifespan" v={n(sp.lifespanYears, (v) => formatDuration(v))} />
            <Fact k="Generation time" v={n(sp.generationYears, (v) => formatDuration(v))} />
            <Fact k="Reproduction" v={sp.reproduction ? REPRODUCTION[sp.reproduction] : 'Unknown'} />
            <Fact k="Offspring per generation" v={n(sp.offspring, (v) => formatNumber(v, 'long', 2))} />
            <Fact k="Social structure" v={sp.social ? SOCIAL[sp.social] : 'Unknown'} />
            <Fact k="Communication" v={sp.communication ? COMMUNICATION[sp.communication] : 'Unknown'} />
            <Fact k="Temperament" v={sp.temperament ? `Aggression ${formatPercent(sp.temperament.aggression, { digits: 2 })} · curiosity ${formatPercent(sp.temperament.curiosity, { digits: 2 })} · cooperation ${formatPercent(sp.temperament.cooperation, { digits: 2 })}` : 'Unknown'} />
            <Fact k="Adaptability" v={n(sp.adaptability, (v) => formatPercent(v, { digits: 2 }))} />
            <Fact k="Technological potential" v={n(sp.techPotential, (v) => formatPercent(v, { digits: 2 }))} />
          </dl>
          {sp.profile ? (
            <>
              <Section title="Environmental needs (from their home world)">
                <dl class="gx-facts">
                  <Fact k="Chemistry" v={BIOCHEM[sp.profile.biochemistry] ?? sp.profile.biochemistry} />
                  <Fact k="Comfortable temperature" v={`${formatNumber(sp.profile.temperatureC.ideal[0], 'long', 3)} – ${formatNumber(sp.profile.temperatureC.ideal[1], 'long', 3)} °C`} />
                  <Fact k="Comfortable gravity" v={`${formatNumber(sp.profile.gravityG.ideal[0], 'long', 2)} – ${formatNumber(sp.profile.gravityG.ideal[1], 'long', 2)} g`} />
                  <Fact k="Comfortable pressure" v={`${formatNumber(sp.profile.pressureBar.ideal[0], 'long', 2)} – ${formatNumber(sp.profile.pressureBar.ideal[1], 'long', 2)} bar`} />
                  <Fact k="Breathes" v={sp.profile.breathes ? sp.profile.breathes.gas : 'Nothing (no respiration gas)'} />
                </dl>
              </Section>
              <SuitabilityCard app={app} state={state} civ={civ} foreign title="Their home world, for them" view={app.sim.suitabilityView(state, sp.homeBodyId, { profile: sp.profile, civId: null })} />
              {state.player.homeBodyId && (
                <SuitabilityCard app={app} state={state} civ={civ} foreign title={`${bodyName(app, state, state.player.homeBodyId)}, for them`} view={app.sim.suitabilityView(state, state.player.homeBodyId, { profile: sp.profile, civId: null })} />
              )}
            </>
          ) : (
            <p class="gx-note gx-unknown" data-unknown="profile"><Icon id="eye" size={15} /><span>Their environmental needs are unknown until their home world has been surveyed by spectroscopy.</span></p>
          )}
          <div class="gx-find__acts">
            <ShowWorld app={app} bodyId={sp.homeBodyId} label="Show home world" />
            {sp.civId && <button type="button" class="gx-btn is-small" onClick={() => openLife(app, { civId: sp.civId })}><Icon id="society" size={13} />Civilization</button>}
          </div>
        </div>
      )}
    </article>
  );
}

function SpeciesList({ app, state, civ }: { app: GameApp; state: GameState; civ: CivState }) {
  const list = app.sim.speciesViews(state);
  const sel = app.selectedSpecies.value;
  if (!list.length) return <p class="gx-note"><Icon id="eye" size={15} /><span>No intelligent species has been discovered. Species become known through technosignatures — radio, city lights, industrial gases, megastructures — or through ruins.</span></p>;
  return <div class="gx-species-list">{list.map((sp) => <SpeciesCard key={sp.id} app={app} state={state} civ={civ} sp={sp} open={sel === sp.id || list.length === 1} />)}</div>;
}

/* ------------------------------------------------------------------ civilizations */

function CivCard({ app, state, civ, v, open }: { app: GameApp; state: GameState; civ: CivState; v: AlienCivView; open: boolean }) {
  const cmp = v.comparedToPlayer;
  const cmpText = cmp === null ? 'Unknown' : cmp === 0 ? 'Same stage as humanity' : cmp > 0 ? `${cmp} stage${cmp === 1 ? '' : 's'} ahead of humanity` : `${-cmp} stage${cmp === -1 ? '' : 's'} behind humanity`;
  const targeted = state.life.programme?.systemId === v.systemId;
  const seti = techStatus(app, state, civ, app.sim.lifeProgramme.techId).status === 'completed';
  const listen = (): void => {
    const r = app.dispatch({ type: 'life.observe', civId: civ.id, systemId: targeted ? null : v.systemId });
    if (!r.ok) app.pushNotice('error', r.error ?? 'Could not change the search programme.');
  };
  return (
    <article class={`gx-acv${open ? ' is-open' : ''}`} data-civ={v.id} data-stage={v.stage} data-observed-age={v.observedAge}>
      <button type="button" class="gx-acv__head" aria-expanded={open} onClick={() => app.selectAlienCiv(open ? null : v.id)}>
        <span class={`gx-acv__badge is-s${v.stageIndex ?? 'x'}`}><Icon id={app.sim.lifeStages.find((d) => d.id === v.stage)?.icon ?? 'society'} size={16} /></span>
        <div class="gx-species__titles">
          <span class="gx-label">{v.stageName}</span>
          <strong>{v.name ?? v.designation}</strong>
          <span class="gx-dim">{bodyName(app, state, v.homeBodyId)} · {distanceText(v.distanceLy)}</span>
        </div>
        <Icon id="chevron" size={14} />
      </button>
      {v.contact?.probeOnStation ? (
        <p class="gx-dim gx-hint gx-acv__epoch" data-contact="on-station"><Icon id="satellite" size={12} /> Our probe is on station: it reports the present state (first contact {formatCalendar(v.contact.age)}).</p>
      ) : (
        <p class="gx-dim gx-hint gx-acv__epoch"><Icon id="clock" size={12} /> {lightDelayText(v.distanceLy, v.observedAge)}. What happens there now reaches us in {formatDuration(v.lightDelayYears)}.{v.contact && <> First contact by probe {formatCalendar(v.contact.age)}.</>}</p>
      )}
      {open && (
        <div class="gx-acv__body">
          <StageLadder app={app} stage={v.stage} milestones={v.milestones} />
          <dl class="gx-facts">
            <Fact k="Observed stage" v={v.stageName} />
            <Fact k="Compared with us" v={cmpText} />
            {/* Stage 9 is the last: its progress runs toward the full development of that stage (a star-wide swarm). */}
            <Fact k={v.stageIndex === 9 ? 'Top stage reached — development of it' : 'Progress to next stage'} v={known(v.progress, (p) => formatPercent(p, { digits: 2 }))} />
            <Fact k="Condition" v={v.status ? STATUS[v.status] : 'Unknown'} />
            <Fact k="Population" v={known(v.population, (p) => formatNumber(p, 'long', 3))} />
            <Fact k="Energy use" v={known(v.energyW, (e) => formatPower(e))} />
            <Fact k="Stability" v={known(v.stability, (s) => formatPercent(s, { digits: 2 }))} />
            <Fact k="Intelligent for" v={known(v.ageYears, (a) => formatDuration(a))} />
            <Fact k="Worlds settled" v={v.settledBodyIds.map((b) => bodyName(app, state, b)).join(', ') || 'Unknown'} />
            <Fact k="First detected" v={formatCalendar(v.firstDetectedAt)} />
          </dl>
          <Section title="Signatures">
            <SignatureList sigs={v.signatures} />
          </Section>
          <Section title="History as observed" aside={<span class="gx-dim">{v.milestones.length}</span>}>
            {v.milestones.length === 0 ? (
              <p class="gx-dim gx-hint">Their past is unknown: the signals seen so far tell nothing about their history{seti ? ' — a targeted search can decode it' : ''}.</p>
            ) : (
              <ol class="gx-acv__history">
                {v.milestones.map((m, i) => (
                  <li key={i} data-kind={m.kind}>
                    <strong>{formatCalendar(m.age)}</strong>
                    <span>{m.title}</span>
                    {formatCalendar(m.observedAt) !== formatCalendar(m.age) && <small class="gx-dim">its light reached us {formatCalendar(m.observedAt)}</small>}
                  </li>
                ))}
              </ol>
            )}
          </Section>
          <div class="gx-find__acts">
            <ShowWorld app={app} bodyId={v.homeBodyId} label="Show home world" />
            <button type="button" class="gx-btn is-small" onClick={() => openLife(app, { speciesId: v.speciesId, tab: 'species' })}><Icon id="dna" size={13} />Species</button>
            {seti && <button type="button" class="gx-btn is-small" data-listen={v.systemId} aria-pressed={targeted} onClick={listen}><Icon id="satellite" size={13} />{targeted ? 'Stop targeted search' : 'Target with search programme'}</button>}
          </div>
        </div>
      )}
    </article>
  );
}

function CivList({ app, state, civ }: { app: GameApp; state: GameState; civ: CivState }) {
  const list = app.sim.alienCivViews(state);
  const sel = app.selectedAlienCiv.value;
  if (!list.length) return <p class="gx-note"><Icon id="eye" size={15} /><span>No alien civilization has been discovered. Their radio leakage, city lights, pollution or megastructures would reveal them — as they were when the light left.</span></p>;
  return <div class="gx-species-list">{list.map((v) => <CivCard key={v.id} app={app} state={state} civ={civ} v={v} open={sel === v.id || list.length === 1} />)}</div>;
}

/* ------------------------------------------------------------------ galaxy statistics */

function Galaxy({ app, state }: { app: GameApp; state: GameState }) {
  const st = app.sim.lifeStats(state);
  const sh = (n: number): string => formatPercent(n / Math.max(1, st.sampleSystems), { digits: 2 });
  const rows = st.byStage.filter((r) => r.stage !== 'none');
  const max = Math.max(1e-9, ...rows.map((r) => r.share));
  return (
    <>
      <p class="gx-note gx-life__sample" data-sample={st.sampleSystems}><Icon id="stats" size={15} /><span><strong>Estimate.</strong> {st.note}</span></p>
      <Section title={`Systems of the sample (${formatNumber(st.sampleSystems, 'long')})`}>
        <dl class="gx-facts">
          <Fact k="With any life" v={`${formatNumber(st.systemsWithLife, 'long')} · ${sh(st.systemsWithLife)}`} />
          <Fact k="With complex life" v={`${formatNumber(st.systemsWithComplexLife, 'long')} · ${sh(st.systemsWithComplexLife)}`} />
          <Fact k="With living intelligence" v={`${formatNumber(st.systemsWithIntelligence, 'long')} · ${sh(st.systemsWithIntelligence)}`} />
          <Fact k="With ruins of a civilization" v={`${formatNumber(st.systemsWithRuins, 'long')} · ${sh(st.systemsWithRuins)}`} />
        </dl>
      </Section>
      <Section title={`Worlds by stage (${formatNumber(st.sampleBodies, 'long')} bodies)`}>
        <ul class="gx-lifebars">
          {st.byStage.map((r) => {
            const def = app.sim.lifeStages.find((d) => d.id === r.stage);
            return (
              <li key={r.stage} data-stage={r.stage} data-count={r.count}>
                <span class="gx-lifebars__name">{def?.index ? `${def.index}. ` : ''}{def?.name ?? r.stage}</span>
                <span class="gx-lifebars__bar">{r.stage !== 'none' && <i style={{ width: `${Math.max(r.count ? 2 : 0, (r.share / max) * 100)}%` }} />}</span>
                <span class="gx-lifebars__n">{formatNumber(r.count, 'long')}</span>
              </li>
            );
          })}
        </ul>
        <p class="gx-dim gx-hint">Bars are scaled to the most common stage with life ({formatPercent(max, { digits: 2 })} of bodies). As of {formatCalendar(st.age)}.</p>
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ panel */

export function LifePanel({ onClose }: { onClose: () => void }) {
  const g = useGame();
  if (!g) return null;
  const { app, state, civ } = g;
  const tab = lifeTab.value;
  const nSp = app.sim.speciesViews(state).length, nCiv = app.sim.alienCivViews(state).length, nFind = state.life.discoveries.length;
  const t = (id: typeof tab, label: string, badge?: number) => (
    <button type="button" role="tab" data-tab={id} aria-selected={tab === id} class={tab === id ? 'is-active' : ''} onClick={() => (lifeTab.value = id)}>
      {label}{badge !== undefined && <span class="gx-tabs__badge">{badge}</span>}
    </button>
  );
  return (
    <>
      <PanelHeader icon="dna" kicker="Beyond Earth" title="Life & species" onClose={onClose} />
      <div class="gx-panel__body gx-scroll">
        <div class="gx-tabs" role="tablist">
          {t('discoveries', 'Discoveries', nFind)}
          {t('species', 'Species', nSp)}
          {t('civs', 'Civilizations', nCiv)}
          {t('galaxy', 'Galaxy')}
        </div>
        {tab === 'discoveries' && <Discoveries app={app} state={state} civ={civ} />}
        {tab === 'species' && <SpeciesList app={app} state={state} civ={civ} />}
        {tab === 'civs' && <CivList app={app} state={state} civ={civ} />}
        {tab === 'galaxy' && <Galaxy app={app} state={state} />}
      </div>
    </>
  );
}
