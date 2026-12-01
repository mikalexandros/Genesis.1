/** Planet panel: life on the selected body as the player observes it (light-delayed, detection-gated). */
import { formatCalendar, formatNumber, formatPercent } from '@/core/format';
import type { GameApp } from '@/app/GameApp';
import type { BodyId, GameState } from '@/sim/types';
import { Section } from '../common';
import { Icon } from '../icons';
import { Fact, TechLink } from '../planetary/common';
import { BIOCHEM, DOMAIN, SignatureList, StageLadder, lightDelayText, openLife } from './common';

export function LifeSection({ app, state, bodyId }: { app: GameApp; state: GameState; bodyId: BodyId }) {
  const sim = app.sim;
  const lv = sim.lifeView(state, bodyId);
  const civ = lv.civId ? sim.alienCivView(state, lv.civId) : null;
  const finds = sim.discoveries(state).filter((d) => d.bodyId === bodyId).reverse();
  const isPlayerWorld = bodyId === state.player.homeBodyId;
  const b = lv.biosphere;
  return (
    <Section title="Life" class="gx-life" aside={lv.stageName !== null ? <span class={`gx-tag is-life${lv.stageIndex === null ? ' is-post' : lv.stageIndex >= 5 ? ' is-intel' : ''}`} data-life-stage={lv.stage ?? ''} data-stage-minimum={lv.stageIsMinimum ? '1' : undefined}>{lv.stageIsMinimum ? `At least: ${lv.stageName}` : lv.stageName}</span> : <span class="gx-tag is-k0">Unknown</span>}>
      {lv.lightDelayYears > 0 && (
        <p class="gx-dim gx-hint gx-life__epoch" data-observed-age={lv.observedAge}><Icon id="clock" size={12} /> {lightDelayText(lv.distanceLy, lv.observedAge)}.</p>
      )}
      {lv.stage === null ? (
        <p class="gx-note gx-unknown" data-unknown="life"><Icon id="eye" size={15} /><span>Whether life exists here is unknown: no biosignature or technosignature has been detected, and that is not proof of absence.</span></p>
      ) : lv.stage === 'none' ? (
        <p class="gx-dim gx-hint">No life: the world is known well enough to tell it is sterile.</p>
      ) : (
        <StageLadder app={app} stage={lv.stage} milestones={civ?.milestones ?? []} />
      )}
      {lv.stageIsMinimum && (
        <p class="gx-note gx-unknown" data-unknown="life-stage"><Icon id="eye" size={15} /><span>A lower bound: its biosignatures show life at least this far along. How far it has really come is unknown until the surface is mapped or a technosignature is found.</span></p>
      )}
      {isPlayerWorld && lv.stage !== null && <p class="gx-dim gx-hint">Your own civilization lives here.</p>}
      {b && (
        <>
          <p class="gx-life__summary">{b.summary}</p>
          <dl class="gx-facts">
            <Fact k="Chemistry" v={BIOCHEM[b.biochemistry] ?? b.biochemistry} />
            <Fact k="Lives in" v={b.domains.map((d) => `${DOMAIN[d.domain]} ${formatPercent(d.share, { digits: 2 })}`).join(' · ') || '—'} />
            <Fact k="Biomass" v={`${formatNumber(b.biomassEarth, 'long', 2)} × Earth's`} />
            <Fact k="Complexity" v={formatPercent(b.complexity, { digits: 2 })} />
            <Fact k="Diversity (Earth = 100%)" v={formatPercent(b.diversity, { digits: 2 })} />
            <Fact k="Photosynthesis" v={b.photosynthesis ? 'Yes' : 'No'} />
            <Fact k="Atmosphere changed by life" v={b.atmosphereModified ? 'Yes' : 'No'} />
          </dl>
        </>
      )}
      {lv.stage !== null && lv.stage !== 'none' && !b && !isPlayerWorld && (
        <p class="gx-note gx-unknown" data-unknown="biosphere"><Icon id="eye" size={15} /><span>The ecosystem itself is unknown until the surface is mapped.</span></p>
      )}
      {lv.ruins && <p class="gx-note gx-life__ruins"><Icon id="clock" size={15} /><span>Ruins of a vanished civilization are visible on its surface.</span></p>}
      {finds.length > 0 && (
        <div class="gx-life__how">
          <span class="gx-label">How it was found</span>
          <ul class="gx-life__finds">
            {finds.map((d) => (
              <li key={d.id} data-discovery={d.id}>
                <span>{d.name}</span>
                <small class="gx-dim">{formatCalendar(d.detectedAt)}</small>
                {d.techId ? <TechLink app={app} id={d.techId} /> : <small class="gx-dim">from its known surface</small>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {finds.length === 0 && <SignatureList sigs={lv.signatures} />}
      {(lv.speciesIds.length > 0 || lv.civId) && (
        <p class="gx-life__links">
          {lv.civId && <button type="button" class="gx-btn is-small" onClick={() => openLife(app, { civId: lv.civId })}><Icon id="society" size={13} />{civ?.name ?? civ?.designation ?? 'Civilization'}</button>}
          {!lv.civId && lv.speciesIds.map((id) => <button key={id} type="button" class="gx-btn is-small" onClick={() => openLife(app, { speciesId: id })}><Icon id="dna" size={13} />Species</button>)}
        </p>
      )}
      {lv.next.length > 0 && (
        <ul class="gx-life__next">
          {lv.next.map((n, i) => (
            <li key={i} class="gx-note gx-unknown" data-unknown="life-next">
              <Icon id="eye" size={15} />
              <span>{n.text}{n.techIds.length > 0 && <span class="gx-techlinks">{n.techIds.map((t) => <TechLink key={t} app={app} id={t} />)}</span>}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
