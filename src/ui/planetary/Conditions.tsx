/** Conditions of a body as far as the player knows them: orbit, physical, atmosphere, climate, surface, resources, hazards. */
import { formatInteger, formatNumber, formatPercent, formatTemperature } from '@/core/format';
import type { BiomeView, BodyConditionsView, ClimateView, EnvHazardView, ResourceAbundanceView } from '@/sim/types';
import type { GameApp } from '@/app/GameApp';
import { Bar, Section } from '../common';
import { Icon } from '../icons';
import { Fact, GAS_COLOR, GAS_NAME, LIFE_NAME, TECTONICS_NAME, Unknown, dayLength, known } from './common';

const n3 = (v: number): string => formatNumber(v, 'long');
const pct = (v: number): string => formatPercent(v, { digits: 2 });
const temp = (v: number): string => formatTemperature(v, { decimals: 0 });

export function OrbitFacts({ c, parentName }: { c: BodyConditionsView; parentName: string }) {
  const moon = c.kind === 'moon';
  return (
    <Section title="Orbit and rotation">
      <dl class="gx-facts">
        <Fact k={moon ? `Orbit around ${parentName}` : 'Year length'} v={known(c.orbitalPeriodDays, (d) => (d < 600 ? `${n3(d)} days` : `${n3(d / 365.25)} years`))} />
        <Fact k={moon ? `${parentName} from its star` : 'Distance from star'} v={known(c.orbitAu, (a) => `${n3(a)} AU`)} />
        <Fact k="Eccentricity" v={known(c.eccentricity, (e) => formatNumber(e, 'long', 2))} />
        <Fact k="Starlight" v={known(c.insolation, (i) => `${n3(i)} × Earth`)} />
        <Fact k="Day length" v={c.tidallyLocked ? 'Tidally locked' : known(c.dayLengthHours, dayLength)} />
        <Fact k="Axial tilt" v={known(c.axialTiltDeg, (t) => `${Number(t.toPrecision(3))}°`)} />
      </dl>
    </Section>
  );
}

export function PhysicalFacts({ c, climate }: { c: BodyConditionsView; climate: ClimateView | null }) {
  return (
    <Section title="Physical">
      <dl class="gx-facts">
        <Fact k="Radius" v={known(c.radiusKm, (r) => `${formatInteger(r)} km`)} />
        <Fact k="Mass" v={known(c.massEarth, (m) => `${n3(m)} Earths`)} />
        <Fact k="Surface gravity" v={known(c.gravityG, (g) => `${Number(g.toPrecision(3))} g`)} />
        <Fact k="Mean temperature" v={known(c.meanTempC, (t) => formatTemperature(t))} />
        <Fact k="Temperature range" v={climate ? `${temp(climate.minTempC)} to ${temp(climate.maxTempC)}` : 'Unknown'} />
        <Fact k="Albedo" v={known(c.bondAlbedo, (a) => formatNumber(a, 'long', 2))} />
        <Fact k="Liquid surface" v={known(c.waterCoverage, pct)} />
        <Fact k="Ice cover" v={known(c.iceCoverage, pct)} />
        <Fact k="Radiation" v={known(c.radiationMSvYr, (r) => `${n3(r)} mSv/yr`)} />
        <Fact k="Magnetic field" v={known(c.magneticField, pct)} />
      </dl>
    </Section>
  );
}

export function AtmosphereSection({ app, c }: { app: GameApp; c: BodyConditionsView }) {
  const atm = c.atmosphere;
  return (
    <Section title="Atmosphere">
      {atm === null || c.surfacePressureBar === null ? (
        <Unknown app={app} knowledge={c.knowledge} need={2} what="Atmosphere" />
      ) : atm.length === 0 ? (
        <p class="gx-empty">No significant atmosphere.</p>
      ) : (
        <div class="gx-atm">
          <dl class="gx-facts">
            <Fact k="Surface pressure" v={`${n3(c.surfacePressureBar)} bar`} />
            <Fact k="Main gas" v={`${GAS_NAME[atm[0].gas]} ${pct(atm[0].fraction)}`} />
          </dl>
          <div class="gx-atm__bar" role="img" aria-label={`Composition: ${atm.map((g) => `${GAS_NAME[g.gas]} ${pct(g.fraction)}`).join(', ')}`}>
            {atm.map((g) => <i key={g.gas} style={{ flexGrow: Math.max(g.fraction, 0.004), background: GAS_COLOR[g.gas] }} title={`${GAS_NAME[g.gas]} ${formatPercent(g.fraction, { digits: 3 })} · ${n3(g.partialPressureBar)} bar`} />)}
          </div>
          <ul class="gx-atm__legend">
            {atm.map((g) => <li key={g.gas}><i style={{ background: GAS_COLOR[g.gas] }} />{GAS_NAME[g.gas]} <strong>{pct(g.fraction)}</strong></li>)}
          </ul>
        </div>
      )}
    </Section>
  );
}

export function ClimateSection({ app, c, climate }: { app: GameApp; c: BodyConditionsView; climate: ClimateView | null }) {
  if (!climate) return <Section title="Climate"><Unknown app={app} knowledge={c.knowledge} need={2} what="Climate" /></Section>;
  const w = climate.weather;
  return (
    <Section title="Climate" aside={<span class="gx-tag">{climate.regime}</span>}>
      <dl class="gx-facts">
        <Fact k="Equilibrium temperature" v={`${formatInteger(climate.equilibriumTempK)} K`} />
        <Fact k="Greenhouse warming" v={`${climate.greenhouseK >= 0 ? '+' : '−'}${formatInteger(Math.abs(climate.greenhouseK))} K`} />
        <Fact k="Day–night swing" v={`${formatInteger(climate.diurnalRangeK)} K`} />
        <Fact k="Seasonal swing" v={`${formatInteger(climate.seasonalRangeK)} K`} />
      </dl>
      <table class="gx-zones" aria-label="Climate zones">
        <thead><tr><th>Zone</th><th>Share</th><th>Mean</th><th>Range</th><th>Moisture</th></tr></thead>
        <tbody>
          {climate.zones.map((z) => (
            <tr key={z.name + z.fromDeg}>
              <td>{z.name}{z.liquidWater && <Icon id="water" size={11} />}</td>
              <td>{formatPercent(z.share, { digits: 2 })}</td>
              <td>{temp(z.meanTempC)}</td>
              <td class="gx-dim">{temp(z.minTempC)} … {temp(z.maxTempC)}</td>
              <td><Bar value={z.moisture} label={`${z.name} moisture`} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p class="gx-weather"><Icon id="climate" size={14} /><span>{w.summary}</span></p>
      <dl class="gx-facts">
        <Fact k="Cloud cover" v={pct(w.cloudCover)} />
        <Fact k="Precipitation" v={`${formatInteger(w.precipitationMmYr)} mm/yr`} />
        <Fact k="Typical wind" v={`${n3(w.windMs)} m/s`} />
        <Fact k="Storminess" v={pct(w.storminess)} />
      </dl>
    </Section>
  );
}

const BIOME_COLOR: Record<string, string> = {
  ocean: '#2f6fd0', shallowSea: '#46a3d8', iceSheet: '#dfe8f5', tundra: '#9fb0a0', borealForest: '#2f6b4f', temperateForest: '#3f9a4d',
  grassland: '#9ccf63', savanna: '#c9b45a', rainforest: '#1f8a3c', wetland: '#4f9a8a', hotDesert: '#e0b070', coldDesert: '#b8a58c',
  alpine: '#a7a2b8', barrenRock: '#8a7f78', regolith: '#9b958c', lavaField: '#e2603a', sulfurPlains: '#e3d25a', saltFlat: '#e9e2d0',
  hydrocarbonSea: '#6a4a2a', cloudDeck: '#c8b89a', microbialMats: '#8a6aa0',
};

export function SurfaceSection({ app, c, biomes }: { app: GameApp; c: BodyConditionsView; biomes: BiomeView | null }) {
  if (c.knowledge.level < 3 || !biomes) return <Section title="Surface and life"><Unknown app={app} knowledge={c.knowledge} need={3} what="Surface, biomes and life" /></Section>;
  const list = biomes.biomes.filter((b) => b.fraction >= 0.002);
  return (
    <Section title="Surface and life">
      <div class="gx-atm__bar" role="img" aria-label={`Biomes: ${list.map((b) => `${b.name} ${pct(b.fraction)}`).join(', ')}`}>
        {list.map((b) => <i key={b.id} style={{ flexGrow: b.fraction, background: BIOME_COLOR[b.id] ?? '#888' }} title={`${b.name} ${pct(b.fraction)}`} />)}
      </div>
      <ul class="gx-atm__legend gx-biomes">
        {list.map((b) => <li key={b.id} data-biome={b.id}><i style={{ background: BIOME_COLOR[b.id] ?? '#888' }} />{b.name} <strong>{pct(b.fraction)}</strong></li>)}
      </ul>
      <dl class="gx-facts">
        <Fact k="Native life" v={known(c.life, (l) => LIFE_NAME[l])} />
        <Fact k="Biosphere potential" v={known(c.biospherePotential, pct)} />
        <Fact k="Tectonics" v={known(c.tectonics, (t) => TECTONICS_NAME[t])} />
        <Fact k="Volcanism" v={known(c.volcanism, pct)} />
        <Fact k="Water inventory" v={known(c.waterInventoryKm, (k) => (k > 0 ? `${n3(k)} km global layer` : 'None'))} />
      </dl>
    </Section>
  );
}

const GRADE: Record<ResourceAbundanceView['grade'], string> = { trace: 'Trace', poor: 'Poor', moderate: 'Moderate', rich: 'Rich', exceptional: 'Exceptional' };

export function ResourcesSection({ app, c, resources }: { app: GameApp; c: BodyConditionsView; resources: ResourceAbundanceView[] | null }) {
  return (
    <Section title="Resources">
      {resources === null ? (
        <Unknown app={app} knowledge={c.knowledge} need={3} what="Resources" />
      ) : resources.length === 0 ? (
        <p class="gx-empty">No notable resources.</p>
      ) : (
        <ul class="gx-res">
          {resources.map((r) => (
            <li key={r.id} data-resource={r.id}><span>{r.name}</span><Bar value={r.abundance} label={`${r.name} abundance`} /><strong>{GRADE[r.grade]}</strong></li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export function HazardsSection({ app, c, hazards }: { app: GameApp; c: BodyConditionsView; hazards: EnvHazardView[] | null }) {
  return (
    <Section title="Environmental hazards" aside={hazards && c.knowledge.level < 3 ? <span class="gx-dim gx-hint">Remote view only</span> : undefined}>
      {hazards === null ? (
        <Unknown app={app} knowledge={c.knowledge} need={2} what="Hazards" />
      ) : hazards.length === 0 ? (
        <p class="gx-empty">No significant hazards{c.knowledge.level < 3 ? ' visible from afar' : ''}.</p>
      ) : (
        <ul class="gx-hazards">
          {hazards.map((h) => (
            <li key={h.id} data-hazard={h.id}>
              <Icon id={h.icon} size={15} />
              <span><strong>{h.name}</strong><small>{h.text}</small></span>
              <Bar value={h.severity} tone={h.severity > 0.6 ? 'neg' : h.severity > 0.3 ? 'warn' : undefined} label={`${h.name} severity`} />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
