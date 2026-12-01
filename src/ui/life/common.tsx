/** Shared pieces of the alien-life UI (Planet panel Life section, Life & species panel). All values from sim views. */
import { formatCalendar, formatDuration, formatNumber } from '@/core/format';
import type { GameApp } from '@/app/GameApp';
import type {
  AlienCivId, AlienMilestoneView, Biochemistry, BiosphereDomain, BodyPlan, CommunicationMode, LifeStage, Reproduction, SignatureView, SocialStructure,
  SpeciesExtreme, SpeciesHabitat, SpeciesId,
} from '@/sim/types';
import { lifeTab, openPanel } from '../ctx';
import { Icon } from '../icons';

export const BODY_PLAN: Record<BodyPlan, string> = {
  'bilateral-biped': 'Upright biped', 'bilateral-quadruped': 'Quadruped', hexapod: 'Six-limbed, segmented', radial: 'Radially symmetric',
  cephalopod: 'Cephalopod-like (mantle and arms)', serpentine: 'Serpentine', colonial: 'Colonial organism', floater: 'Gas-bag floater', 'sessile-network': 'Rooted network',
};
export const HABITAT: Record<SpeciesHabitat, string> = {
  land: 'On land', amphibious: 'Amphibious (shore and shallows)', underwater: 'Underwater', 'ice-shell': 'Under an ice shell', subsurface: 'Underground', aerial: 'In the air',
};
export const EXTREME: Record<SpeciesExtreme, string> = {
  cold: 'extreme cold', heat: 'extreme heat', 'high-gravity': 'high gravity', 'low-gravity': 'low gravity', 'high-pressure': 'high pressure',
  radiation: 'strong radiation', 'exotic-atmosphere': 'an unusual atmosphere', darkness: 'darkness',
};
export const REPRODUCTION: Record<Reproduction, string> = { 'live-birth': 'Live birth', eggs: 'Eggs', budding: 'Budding', spores: 'Spores', 'hive-brood': 'Hive brood' };
export const SOCIAL: Record<SocialStructure, string> = {
  solitary: 'Solitary', 'family-bands': 'Family bands', tribal: 'Tribal', hierarchical: 'Hierarchical', egalitarian: 'Egalitarian', hive: 'Hive', 'collective-mind': 'Collective mind',
};
export const COMMUNICATION: Record<CommunicationMode, string> = {
  sound: 'Sound', light: 'Light flashes', colour: 'Colour changes', chemical: 'Chemical signals', electric: 'Electric fields', gesture: 'Gesture', vibration: 'Vibration',
};
export const DOMAIN: Record<BiosphereDomain, string> = { aquatic: 'Oceans', land: 'Land', subsurface: 'Subsurface', 'ice-shell': 'Under ice', aerial: 'Air' };
export const BIOCHEM: Record<Biochemistry, string> = { 'carbon-water': 'Carbon chemistry in water', 'carbon-ammonia': 'Carbon chemistry in ammonia', silicon: 'Silicon-based', other: 'Unfamiliar chemistry (non-water solvent)' };

/** "4.4 light-years — seen as of Year 2021 (light takes 4.4 years)". */
export function lightDelayText(distanceLy: number, observedAge: number): string {
  if (distanceLy <= 0) return 'Seen as it is now';
  return `Seen as of ${formatCalendar(observedAge)} — its light takes ${formatDuration(distanceLy)} to reach us`;
}

export function distanceText(ly: number): string {
  return `${formatNumber(ly, 'long', 3)} light-years`;
}

/** Open the Life & species panel on a species / civilization. */
export function openLife(app: GameApp, target: { speciesId?: SpeciesId | null; civId?: AlienCivId | null; tab?: 'discoveries' | 'species' | 'civs' | 'galaxy' }): void {
  if (target.civId) app.selectAlienCiv(target.civId);
  else if (target.speciesId) app.selectSpecies(target.speciesId);
  lifeTab.value = target.tab ?? (target.civId ? 'civs' : target.speciesId ? 'species' : 'discoveries');
  openPanel.value = 'life';
}

/**
 * The 9-stage ladder of the design (1 primitive … 9 spacefaring) with the observed stage marked.
 * `reached` = highest progression index known to have been reached (for collapsed / extinct / abandoned
 * worlds, from the observed milestones); dates come only from observed milestones.
 */
export function StageLadder({ app, stage, milestones }: { app: GameApp; stage: LifeStage | null; milestones: AlienMilestoneView[] }) {
  const defs = app.sim.lifeStages.filter((d) => d.index !== null && d.index >= 1);
  const cur = stage ? app.sim.lifeStages.find((d) => d.id === stage) ?? null : null;
  const dated = new Map<string, number>();
  for (const m of milestones) {
    if (m.kind !== 'stage') continue;
    if (m.stage && !dated.has(m.stage)) dated.set(m.stage, m.age);
  }
  let reached = cur?.index ?? 0;
  if (cur && cur.index === null) {
    // Post-civilization state: at least a civilization (6) once existed; observed milestones may show more.
    reached = 6;
    for (const d of defs) if (dated.has(d.id) && (d.index ?? 0) > reached) reached = d.index ?? reached;
  }
  return (
    <ol class="gx-ladder" aria-label="Stages of life" data-stage={stage ?? ''}>
      {defs.map((d) => {
        const i = d.index ?? 0;
        const state = cur && cur.index === i ? 'is-current' : i <= reached ? 'is-reached' : 'is-future';
        const at = dated.get(d.id);
        return (
          <li key={d.id} class={`gx-ladder__step ${state}`} data-index={i} title={d.description}>
            <span class="gx-ladder__dot"><Icon id={d.icon} size={12} /></span>
            <span class="gx-ladder__name">{i}. {d.name}</span>
            {at !== undefined && <small class="gx-ladder__when">{formatCalendar(at)}</small>}
          </li>
        );
      })}
      {cur && cur.index === null && (
        <li class="gx-ladder__step is-current is-post" data-index="post" title={cur.description}>
          <span class="gx-ladder__dot"><Icon id={cur.icon} size={12} /></span>
          <span class="gx-ladder__name">{cur.name}</span>
        </li>
      )}
    </ol>
  );
}

export function SignatureList({ sigs }: { sigs: SignatureView[] }) {
  if (!sigs.length) return null;
  return (
    <ul class="gx-sigs">
      {sigs.map((s) => (
        <li key={s.kind} class={`gx-sig is-${s.category}`} data-sig={s.kind}>
          <Icon id={s.category === 'biosignature' ? 'leaf' : 'satellite'} size={13} />
          <span class="gx-sig__name">{s.name}</span>
          <small class="gx-dim">detected {formatCalendar(s.detectedAt)} · light left {formatCalendar(s.emittedAge)}</small>
        </li>
      ))}
    </ul>
  );
}
