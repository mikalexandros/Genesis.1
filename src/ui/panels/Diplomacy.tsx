/**
 * Alien diplomacy (Phase 7): every discovered alien civilization as a diplomatic actor (sim.alienDiplomacyViews) —
 * species summary, relative technology, attitude with its drivers, trust and tension, treaties in force, the
 * light-delayed message log (in flight with ETAs) and every action with its feasibility, reasons, cost, reply ETA,
 * acceptance chance, expected consequences and risks. Actions dispatch exactly `AlienActionView.command`.
 * Nation relations on Earth stay in "World & diplomacy".
 */
import { formatNumber, formatPercent } from '@/core/format';
import type { GameApp } from '@/app/GameApp';
import type { AlienActionKind, AlienActionView, AlienDiplomacyView, AlienDisposition, DiplomaticMessageView, GameState } from '@/sim/types';
import { Bar, ConfirmButton, EffectList, PanelHeader, Section } from '../common';
import { useGame } from '../ctx';
import { Icon } from '../icons';
import { Fact } from '../planetary/common';
import { GeoDrivers } from '../geo/common';
import { COMMUNICATION, SOCIAL, openLife } from '../life/common';
import { money, when } from '../space/common';
import { ly, openGalaxySystem, years } from '../galaxy/common';

const STANDING: Record<AlienDiplomacyView['standing'], string> = { none: 'No contact', open: 'In contact', closed: 'Contact closed', gone: 'Gone' };
const DISPOSITION: Record<AlienDisposition, string> = { benevolent: 'Benevolent', curious: 'Curious', indifferent: 'Indifferent', wary: 'Wary', hostile: 'Hostile' };
const KIND_ORDER: AlienActionKind[] = ['message', 'propose', 'exchange', 'trade', 'demand', 'revoke', 'close'];
const KIND_TITLE: Record<AlienActionKind, string> = { message: 'Message', propose: 'Treaties', exchange: 'Exchange knowledge', trade: 'Trade', demand: 'Demands', revoke: 'Leave a treaty', close: 'Close contact' };
const RESPONSE: Record<string, string> = { accepted: 'accepted', rejected: 'rejected', ignored: 'ignored', countered: 'countered' };

const nameOf = (v: AlienDiplomacyView) => v.name ?? v.designation;

function Action({ app, state, a }: { app: GameApp; state: GameState; a: AlienActionView }) {
  const send = () => {
    const r = app.dispatch(a.command);
    app.pushNotice(r.ok ? 'success' : 'error', r.ok ? `${a.label}: sent. Their answer can arrive ${when(a.replyEtaAge)}.` : r.error ?? 'Refused.');
  };
  const risky = a.kind === 'demand' || a.kind === 'close' || a.kind === 'revoke';
  return (
    <li class={`gx-dact${a.feasible ? '' : ' is-blocked'}`} data-action={a.kind} data-feasible={a.feasible ? '1' : '0'} data-cmd={JSON.stringify(a.command)}>
      <div class="gx-dact__head">
        <strong>{a.label}</strong>
        <span class="gx-dim">
          {a.cost > 0 ? `${money(a.cost)} · ` : ''}
          {a.acceptChance !== null ? <span data-accept={a.acceptChance}>{formatPercent(a.acceptChance, { digits: 2 })} chance · </span> : null}
          <span data-reply-eta={a.replyEtaAge}>answer {when(a.replyEtaAge)}</span>
        </span>
        {risky ? (
          <ConfirmButton class="is-small" label="Send" question={`${a.label}?`} confirmLabel="Send" disabled={!a.feasible} onConfirm={send} />
        ) : (
          <button type="button" class="gx-btn is-small is-primary gx-dact__send" disabled={!a.feasible} onClick={send}><Icon id="diplomacy" size={12} />Send</button>
        )}
      </div>
      {!a.feasible && a.reasons.length > 0 && <ul class="gx-reasons">{a.reasons.map((r, i) => <li key={i}><Icon id="lock" size={11} /><span>{r}</span></li>)}</ul>}
      {a.expected.length > 0 && <ul class="gx-outcome">{a.expected.map((r, i) => <li key={i}><Icon id="check" size={11} /><span>{r}</span></li>)}</ul>}
      {a.risks.length > 0 && <ul class="gx-outcome is-risk">{a.risks.map((r, i) => <li key={i}><Icon id="alert" size={11} /><span>{r}</span></li>)}</ul>}
    </li>
  );
}

function Message({ state, m }: { state: GameState; m: DiplomaticMessageView }) {
  const inFlight = m.status === 'in-transit';
  return (
    <li class={`gx-dmsg is-${m.from}${inFlight ? ' is-transit' : ''}`} data-msg={m.id} data-status={m.status} data-arrive={m.arriveAge} data-reply-eta={m.replyEtaAge ?? ''}>
      <div class="gx-kv">
        <span class="gx-label">{m.from === 'player' ? 'We' : 'They'} · {m.kind}{m.response ? ` · ${RESPONSE[m.response] ?? m.response}` : ''}</span>
        <span class="gx-dim">sent {when(m.sentAge)}</span>
      </div>
      <p>{m.text}</p>
      <p class="gx-dim gx-hint">
        {inFlight ? `In flight at light speed: arrives ${when(m.arriveAge)} (in ${years(m.etaYears)})` : `Arrived ${when(m.arriveAge)}`}
        {m.replyEtaAge !== null && m.replyEtaAge > state.age ? ` · their answer ${when(m.replyEtaAge)} at the earliest (in ${years(m.replyEtaAge - state.age)})` : ''}
      </p>
    </li>
  );
}

function Detail({ app, state, v }: { app: GameApp; state: GameState; v: AlienDiplomacyView }) {
  const civ = app.sim.alienCivView(state, v.civId);
  const sp = civ ? app.sim.speciesView(state, civ.speciesId) : null;
  const rel = v.relation;
  const groups = KIND_ORDER.map((k) => ({ k, list: v.actions.filter((a) => a.kind === k) })).filter((g) => g.list.length > 0);
  const lead = v.techLead;
  return (
    <div class="gx-dip" data-civ={v.civId} data-standing={v.standing}>
      <div class="gx-dip__head">
        <div>
          <h3>{nameOf(v)}</h3>
          <span class="gx-dim">{civ ? `${civ.stageName} · ` : ''}{ly(v.distanceLy)} · messages take {years(v.lightDelayYears)} each way</span>
        </div>
        <span class={`gx-tag ${v.standing === 'open' ? 'is-ok' : v.standing === 'gone' ? 'is-blocked' : 'is-locked'}`}>{STANDING[v.standing]}</span>
      </div>
      <div class="gx-gciv__acts">
        <button type="button" class="gx-btn is-small" onClick={() => openGalaxySystem(app, v.systemId)}><Icon id="galaxy" size={12} />On the map</button>
        <button type="button" class="gx-btn is-small" onClick={() => openLife(app, { civId: v.civId })}><Icon id="dna" size={12} />Life & species</button>
      </div>
      {v.contactRequirement && <p class="gx-note"><Icon id="lock" size={12} /> {v.contactRequirement}</p>}
      <Section title="Who they are">
        <dl class="gx-facts is-three">
          <Fact k="Disposition" v={v.disposition ? DISPOSITION[v.disposition] : 'Unknown'} />
          <Fact k="Technology" v={lead === null ? 'Unknown' : Math.abs(lead) < 0.05 ? 'Our level' : `${formatNumber(Math.abs(lead), 'long', 2)} stage${Math.abs(lead) === 1 ? '' : 's'} ${lead > 0 ? 'ahead' : 'behind'}`} />
          <Fact k="Round trip" v={years(v.roundTripYears)} />
          <Fact k="Society" v={sp?.social ? SOCIAL[sp.social] : 'Unknown'} />
          <Fact k="Communicate by" v={sp?.communication ? COMMUNICATION[sp.communication] : 'Unknown'} />
          <Fact k="Population" v={civ?.population != null ? formatNumber(civ.population, 'long') : 'Unknown'} />
        </dl>
        {sp?.temperament && (
          <div class="gx-dtemper">
            {(['aggression', 'curiosity', 'cooperation'] as const).map((k) => (
              <div key={k} class="gx-kv"><span class="gx-dim">{k[0].toUpperCase() + k.slice(1)}</span><Bar value={sp.temperament![k]} tone={k === 'aggression' ? 'neg' : 'pos'} label={k} /></div>
            ))}
          </div>
        )}
        {v.territory && <p class="gx-dim gx-hint gx-hint--icon"><Icon id="shield" size={11} /> Territory: {v.territory.systems > 0 ? `${v.territory.systems} system${v.territory.systems === 1 ? '' : 's'} beyond their home, within ${ly(v.territory.radiusLy)}` : 'their home system only'}{v.territory.expanding ? ', still expanding' : ''}.</p>}
      </Section>
      {rel && (
        <Section title="Relation" aside={<span class="gx-dim">since {when(rel.since)}</span>}>
          <div class="gx-drel">
            <div class="gx-kv"><span class="gx-dim">Attitude</span><span data-attitude={rel.attitude}>{formatNumber(rel.attitude, 'long', 2)}</span></div>
            <Bar value={(rel.attitude + 1) / 2} tone={rel.attitude >= 0.2 ? 'pos' : rel.attitude <= -0.2 ? 'neg' : 'warn'} label="Attitude" />
            <div class="gx-kv"><span class="gx-dim">Trust</span><span data-trust={rel.trust}>{formatPercent(rel.trust)}</span></div>
            <Bar value={rel.trust} tone="pos" label="Trust" />
            <div class="gx-kv"><span class="gx-dim">Tension</span><span data-tension={rel.tension}>{formatPercent(rel.tension)}</span></div>
            <Bar value={rel.tension} tone="neg" label="Tension" />
          </div>
          {v.attitudeDrivers.length > 0 && (
            <details class="gx-why" open><summary>What shapes their attitude</summary><GeoDrivers drivers={v.attitudeDrivers.filter((d) => Math.abs(d.value) >= 0.005)} unit={(x) => `${x >= 0.005 ? '+' : x <= -0.005 ? '−' : ''}${formatNumber(Math.abs(x), 'long', 2)}`} /></details>
          )}
          {v.conflict && (
            <details class="gx-why"><summary>Border incident risk: {formatPercent(v.conflict.incidentChancePerYear, { digits: 2 })} per year</summary><GeoDrivers drivers={v.conflict.drivers} unit={(x) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${formatPercent(Math.abs(x), { digits: 2 })}`} /></details>
          )}
        </Section>
      )}
      {v.treaties.length > 0 && (
        <Section title="Treaties in force">
          <ul class="gx-dtreaties">
            {v.treaties.map((t) => (
              <li key={t.def.id} data-treaty={t.def.id}>
                <div class="gx-kv"><strong><Icon id={t.def.icon} size={13} /> {t.def.name}</strong><span class="gx-dim">signed {when(t.signedAge)}</span></div>
                <EffectList effects={t.effects} />
              </li>
            ))}
          </ul>
        </Section>
      )}
      {groups.length > 0 && (
        <Section title="Actions" aside={<span class="gx-dim">nothing is sent unless you press Send</span>}>
          {groups.map((g) => (
            <div key={g.k} class="gx-dgroup">
              <span class="gx-label">{KIND_TITLE[g.k]}</span>
              <ul class="gx-dacts">{g.list.map((a, i) => <Action key={`${a.kind}-${i}`} app={app} state={state} a={a} />)}</ul>
            </div>
          ))}
        </Section>
      )}
      <Section title="Messages" aside={<span class="gx-dim">{v.messages.length}</span>}>
        {v.messages.length === 0 ? <p class="gx-empty">No messages yet.</p> : <ul class="gx-dmsgs">{v.messages.map((m) => <Message key={m.id} state={state} m={m} />)}</ul>}
      </Section>
    </div>
  );
}

export function DiplomacyPanel({ onClose }: { onClose: () => void }) {
  const g = useGame();
  if (!g) return null;
  const { app, state } = g;
  const list = app.sim.alienDiplomacyViews(state);
  const selId = app.selectedAlienCiv.value;
  const sel = list.find((v) => v.civId === selId) ?? list[0] ?? null;
  const open = list.filter((v) => v.standing === 'open').length;
  return (
    <>
      <PanelHeader icon="diplomacy" kicker={list.length ? `${list.length} known · ${open} in contact` : 'No civilizations known'} title="Alien diplomacy" onClose={onClose} />
      <div class="gx-panel__body gx-scroll">
        {list.length === 0 ? (
          <Section title="Nobody to talk to yet">
            <p class="gx-dim">No alien civilization has been discovered. Observatories, radio astronomy and SETI find them; a probe or a decoded signal opens contact.</p>
          </Section>
        ) : (
          <>
            <div class="gx-dciv-list" role="tablist" aria-label="Alien civilizations">
              {list.map((v) => {
                const inFlight = v.messages.filter((m) => m.status === 'in-transit').length;
                return (
                  <button key={v.civId} type="button" role="tab" data-civ={v.civId} aria-selected={sel?.civId === v.civId} class={`gx-dciv${sel?.civId === v.civId ? ' is-active' : ''}`} onClick={() => app.selectAlienCiv(v.civId)}>
                    <strong>{nameOf(v)}</strong>
                    <span class="gx-dim">{ly(v.distanceLy)} · {STANDING[v.standing]}{inFlight ? ` · ${inFlight} in flight` : ''}</span>
                  </button>
                );
              })}
            </div>
            {sel && <Detail app={app} state={state} v={sel} />}
          </>
        )}
      </div>
    </>
  );
}
