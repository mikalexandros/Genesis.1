/** Empire mode: Inhabitants panel — how many people live where (per country on Earth, per planet) and passenger ships. */
import { signal } from '@preact/signals';
import { Bar, PanelHeader, Section } from '../common';
import { Icon } from '../icons';
import { formatTravel, type EmpPeopleView, type EmpWorldPeople } from '@/sim/empire';
import { lang, locale, t, tr } from '../i18n';
import { Fig, money, num, openEmpirePlanet, openUpgrades, people, useEmpire, type EmpireCtx } from './common';

const tab = signal<'planets' | 'countries'>('planets');
const query = signal('');

/** People held in millions, shown exactly when small ("12,500 people", "3.4 million", "8.10 billion"). */
export function persons(millions: number): string {
  if (millions >= 1000) return people(millions);
  if (millions >= 1) return t('{n} million', { n: millions < 10 ? millions.toLocaleString(locale(), { maximumFractionDigits: 1 }) : Math.round(millions).toLocaleString(locale()) });
  return t('{n} people', { n: num(Math.round(millions * 1e6)) });
}

export function EmpPeoplePanel({ onClose }: { onClose: () => void }) {
  const ctx = useEmpire();
  if (!ctx) return null;
  const v = ctx.app.sim.empire.peopleView(ctx.state);
  if (!v) return null;
  const cur = tab.value;
  return (
    <>
      <PanelHeader icon="population" kicker={t('{n} in total', { n: persons(v.total) })} title={t('Inhabitants')} onClose={onClose} />
      <div class="gx-tabs" role="tablist" aria-label={t('Inhabitants')}>
        <button type="button" role="tab" aria-selected={cur === 'planets'} class={cur === 'planets' ? 'is-active' : ''} onClick={() => (tab.value = 'planets')}><Icon id="planet" size={14} />{t('Per planet')}</button>
        <button type="button" role="tab" aria-selected={cur === 'countries'} class={cur === 'countries' ? 'is-active' : ''} onClick={() => (tab.value = 'countries')}><Icon id="home" size={14} />{t('Per country')}</button>
      </div>
      <div class="gx-panel__body gx-scroll">
        {cur === 'planets' ? <Planets v={v} ctx={ctx} /> : <Countries v={v} />}
      </div>
    </>
  );
}

function Planets({ v, ctx }: { v: EmpPeopleView; ctx: EmpireCtx }) {
  const colonies = v.worlds.reduce((s, w) => s + w.people, 0);
  const onBoard = v.flights.reduce((s, f) => s + (f.mission.passengers ?? 0), 0);
  return (
    <>
      <p class="gx-emp-intro">{t('People can only live on a few worlds, like the Moon and Mars. Most planets are only for mining. People pay for their own ticket.')}</p>
      <div class="gx-emp-figs">
        <Fig label={t('Earth')} value={persons(v.earth)} />
        <Fig label={t('Colonies')} value={persons(colonies)} sub={onBoard > 0 ? t('{n} on the way', { n: persons(onBoard) }) : undefined} />
      </div>

      <Section title={t('Passenger ships')} aside={<span class="gx-dim">{t('{a} of {b} flying', { a: v.shipsBusy, b: v.shipSlots })}</span>}>
        {v.flights.length === 0 ? <p class="gx-muted">{t('No ship is flying. Pick a colony below and send people there.')}</p> : (
          <ul class="gx-emp-flights">
            {v.flights.map((f) => (
              <li key={f.mission.id}>
                <div class="gx-kv"><span>{t('{n} to {world}', { n: persons(f.mission.passengers ?? 0), world: tr(f.name) })}</span><strong>{t('arrives in {time}', { time: tr(formatTravel(f.daysLeft)) })}</strong></div>
                <FlightLine from={t('Earth')} to={tr(f.name)} progress={f.progress} />
              </li>
            ))}
          </ul>
        )}
        <p class="gx-dim gx-emp-foot">
          {t('Each ship carries {n}.', { n: persons(v.seats) })} <button type="button" class="gx-link" onClick={() => openUpgrades('economy')}>{t('More ships: build a Spaceport')}</button>
        </p>
      </Section>

      <Section title={t('Worlds people can live on')}>
        {v.worlds.length === 0 ? <p class="gx-muted">{t('No livable world found yet. Research telescopes to find the Moon and Mars.')}</p> : (
          <ul class="gx-emp-worlds">{v.worlds.map((w) => <World key={w.info.id} w={w} ctx={ctx} />)}</ul>
        )}
      </Section>
    </>
  );
}

/** Earth ●────●────○ planet: how far the ship is. */
export function FlightLine({ from, to, progress }: { from: string; to: string; progress: number }) {
  const pct = `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%`;
  return (
    <div class="gx-emp-flight" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} aria-label={`${from} → ${to}`}>
      <span class="gx-emp-flight__end">{from}</span>
      <span class="gx-emp-flight__track">
        <i class="gx-emp-flight__done" style={{ width: pct }} />
        <b class="gx-emp-flight__ship" style={{ left: pct }} />
      </span>
      <span class="gx-emp-flight__end">{to}</span>
    </div>
  );
}

function World({ w, ctx }: { w: EmpWorldPeople; ctx: EmpireCtx }) {
  const { app, emp } = ctx;
  const trip = w.trip;
  return (
    <li class="gx-emp-world">
      <div class="gx-emp-world__head">
        <button type="button" class="gx-link" onClick={() => openEmpirePlanet(w.info.id)}><strong>{tr(w.info.name)}</strong></button>
        <span class="gx-muted">{w.owned ? t('{a} of {b}', { a: persons(w.people), b: persons(w.capacity) }) : t('Not ours yet')}</span>
      </div>
      {w.owned && <Bar value={w.people / Math.max(1e-9, w.capacity)} tone="grad" />}
      {!w.owned && <p class="gx-dim">{tr(w.note)}</p>}
      {trip && (
        <div class="gx-emp-trip">
          <small class="gx-muted">
            {t('{n} per flight · tickets {tickets} · flight {cost} + {fuel} fuel · {time}', { n: persons(trip.passengers), tickets: money(trip.tickets), cost: money(trip.money), fuel: num(trip.fuel), time: tr(formatTravel(trip.days)) })}
          </small>
          <div class="gx-emp-act">
            {trip.reason && <span class="gx-emp-why">{tr(trip.reason)}</span>}
            <button type="button" class="gx-btn is-primary is-small" disabled={!trip.ok || emp.money < trip.money} onClick={() => app.empireDo({ k: 'emigrate', id: w.info.id })}><Icon id="rocket" size={13} />{t('Send people')}</button>
          </div>
        </div>
      )}
    </li>
  );
}

function Countries({ v }: { v: EmpPeopleView }) {
  void lang.value;
  const q = query.value.trim().toLowerCase();
  const rows = v.countries.map((c) => ({ ...c, label: countryName(c.iso3, c.name) }));
  const shown = q ? rows.filter((c) => c.label.toLowerCase().includes(q) || c.name.toLowerCase().includes(q)) : rows;
  const top = rows[0]?.people ?? 1;
  return (
    <>
      <p class="gx-emp-intro">{t('Everyone on Earth, per country (real numbers of 2026). When Earth grows, every country grows with it.')}</p>
      <input class="gx-input gx-emp-search" type="search" placeholder={t('Search a country')} value={query.value} onInput={(e) => (query.value = (e.currentTarget as HTMLInputElement).value)} aria-label={t('Search a country')} />
      <ol class="gx-emp-countries">
        {shown.map((c) => (
          <li key={c.iso3}>
            <span class="gx-emp-countries__name">{c.label}</span>
            <strong>{persons(c.people)}</strong>
            <Bar value={c.people / top} />
          </li>
        ))}
      </ol>
      {shown.length === 0 && <p class="gx-muted">{t('No country found.')}</p>}
    </>
  );
}

/* ------------------------------------------------------------------ country names in the chosen language */

const ISO2: Record<string, string> = {
  USA: 'US', CAN: 'CA', GRL: 'GL', MEX: 'MX', GTM: 'GT', BLZ: 'BZ', HND: 'HN', SLV: 'SV', NIC: 'NI', CRI: 'CR', PAN: 'PA', CUB: 'CU', HTI: 'HT', DOM: 'DO',
  JAM: 'JM', BHS: 'BS', PRI: 'PR', TTO: 'TT', BRB: 'BB', COL: 'CO', VEN: 'VE', ECU: 'EC', PER: 'PE', BOL: 'BO', CHL: 'CL', BRA: 'BR', GUY: 'GY', SUR: 'SR',
  PRY: 'PY', URY: 'UY', ARG: 'AR', FLK: 'FK', GBR: 'GB', IRL: 'IE', FRA: 'FR', ESP: 'ES', PRT: 'PT', BEL: 'BE', NLD: 'NL', LUX: 'LU', DEU: 'DE', CHE: 'CH',
  AUT: 'AT', ITA: 'IT', MLT: 'MT', NOR: 'NO', SWE: 'SE', FIN: 'FI', DNK: 'DK', ISL: 'IS', EST: 'EE', LVA: 'LV', LTU: 'LT', POL: 'PL', CZE: 'CZ', SVK: 'SK',
  HUN: 'HU', ROU: 'RO', BGR: 'BG', MDA: 'MD', UKR: 'UA', BLR: 'BY', RUS: 'RU', GRC: 'GR', ALB: 'AL', MKD: 'MK', SRB: 'RS', MNE: 'ME', XKX: 'XK', BIH: 'BA',
  HRV: 'HR', SVN: 'SI', CYP: 'CY', TUR: 'TR', GEO: 'GE', ARM: 'AM', AZE: 'AZ', SYR: 'SY', LBN: 'LB', ISR: 'IL', PSE: 'PS', JOR: 'JO', IRQ: 'IQ', KWT: 'KW',
  SAU: 'SA', YEM: 'YE', OMN: 'OM', ARE: 'AE', QAT: 'QA', BHR: 'BH', IRN: 'IR', AFG: 'AF', TKM: 'TM', KAZ: 'KZ', UZB: 'UZ', KGZ: 'KG', TJK: 'TJ', MNG: 'MN',
  EGY: 'EG', SDN: 'SD', SSD: 'SS', MAR: 'MA', ESH: 'EH', DZA: 'DZ', TUN: 'TN', LBY: 'LY', MRT: 'MR', SEN: 'SN', GMB: 'GM', GNB: 'GW', GIN: 'GN', SLE: 'SL',
  LBR: 'LR', CIV: 'CI', GHA: 'GH', TGO: 'TG', BEN: 'BJ', NGA: 'NG', MLI: 'ML', BFA: 'BF', NER: 'NE', CPV: 'CV', TCD: 'TD', CMR: 'CM', CAF: 'CF', GNQ: 'GQ',
  GAB: 'GA', COG: 'CG', COD: 'CD', AGO: 'AO', ETH: 'ET', ERI: 'ER', DJI: 'DJ', SOM: 'SO', KEN: 'KE', UGA: 'UG', RWA: 'RW', BDI: 'BI', TZA: 'TZ', COM: 'KM',
  ZAF: 'ZA', NAM: 'NA', BWA: 'BW', ZWE: 'ZW', ZMB: 'ZM', MWI: 'MW', MOZ: 'MZ', LSO: 'LS', SWZ: 'SZ', MDG: 'MG', MUS: 'MU', PAK: 'PK', IND: 'IN', NPL: 'NP',
  BTN: 'BT', BGD: 'BD', LKA: 'LK', MDV: 'MV', CHN: 'CN', HKG: 'HK', MAC: 'MO', TWN: 'TW', PRK: 'KP', KOR: 'KR', JPN: 'JP', MMR: 'MM', THA: 'TH', LAO: 'LA',
  KHM: 'KH', VNM: 'VN', MYS: 'MY', SGP: 'SG', BRN: 'BN', IDN: 'ID', PHL: 'PH', TLS: 'TL', PNG: 'PG', AUS: 'AU', NZL: 'NZ', SLB: 'SB', VUT: 'VU', FJI: 'FJ',
  NCL: 'NC', ATF: 'TF', ATA: 'AQ',
};

const NL_EXTRA: Record<string, string> = { XNC: 'Noord-Cyprus', XSL: 'Somaliland' };

let names: { lang: string; dn: Intl.DisplayNames | null } | null = null;

function countryName(iso3: string, english: string): string {
  const l = lang.value;
  if (l !== 'nl') return english;
  if (NL_EXTRA[iso3]) return NL_EXTRA[iso3];
  if (!names || names.lang !== l) {
    let dn: Intl.DisplayNames | null = null;
    try { dn = new Intl.DisplayNames(['nl'], { type: 'region' }); } catch { dn = null; }
    names = { lang: l, dn };
  }
  const code = ISO2[iso3];
  if (!code || !names.dn) return english;
  try { return names.dn.of(code) ?? english; } catch { return english; }
}
