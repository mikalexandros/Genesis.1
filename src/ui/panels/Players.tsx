/**
 * Phase 8: Players panel (multiplayer only). Standings (sim leaderboard + victory progress + catch-up), the other
 * civilizations with relations, treaties, war / peace and a trade offer form, proposals (accept / decline / withdraw),
 * chat and the world's rules. Every number comes from the sim views; every order goes to the server via dispatch.
 */
import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { formatCalendar, formatDuration, formatInteger, formatMoney, formatNumber, formatPercent } from '@/core/format';
import { describeRules } from '@/net/rules';
import type { CivState, GameState, PlayerCivView, PlayerProposalTerms, PlayerProposalView, PlayerTradeBundle, PlayerTreatyId, TechId } from '@/sim/types';
import type { GameApp } from '@/app/GameApp';
import { Bar, ConfirmButton, PanelHeader, Section } from '../common';
import { useGame } from '../ctx';
import { Icon } from '../icons';
import { ChatBox, CONTROLLER_TEXT, MODE_TEXT, NetStatus } from '../multiplayer/common';

export const playersTab = signal<'standings' | 'civs' | 'proposals' | 'chat' | 'rules'>('standings');
/** The civilization the trade form / relation detail is about. */
export const playersFocus = signal<string | null>(null);

const STATUS: Record<PlayerProposalView['status'], string> = {
  open: 'Open', accepted: 'Accepted', declined: 'Declined', withdrawn: 'Withdrawn', expired: 'Expired', invalid: 'Could not be carried out',
};

function send(app: GameApp, cmd: Parameters<GameApp['dispatch']>[0], what: string): void {
  const r = app.dispatch(cmd);
  if (!r.ok) app.pushNotice('error', r.error ?? 'Refused.');
  else if (r.pending) app.pushNotice('info', `${what}: sent to the server.`);
}

/* ------------------------------------------------------------------ standings */

function Standings({ app, state, mine }: { app: GameApp; state: GameState; mine: string }) {
  const lb = app.sim.leaderboard(state);
  if (!lb) return <p class="gx-dim">No standings.</p>;
  const presence = app.lobby.value?.players ?? [];
  const slots = app.lobby.value?.slots ?? [];
  const onlineOf = (slotId: string): boolean | null => {
    const pid = slots.find((s) => s.slotId === slotId)?.playerId;
    const p = pid ? presence.find((x) => x.playerId === pid) : undefined;
    return p ? p.online : null;
  };
  const nameOf = (civId: string): string => state.civs[civId]?.name ?? civId;
  return (
    <>
      {lb.winner && (
        <p class="gx-note is-win" data-winner={lb.winner.winner ?? 'all'}>
          <Icon id="check" size={15} />
          <span>{lb.winner.winner ? `${nameOf(lb.winner.winner)} has won` : 'Everyone has won together'} ({app.sim.victoryConditionDefs.find((d) => d.id === lb.winner!.conditionId)?.name ?? lb.winner.conditionId}, {formatCalendar(lb.winner.age)}).</span>
        </p>
      )}
      <Section title={`Leaderboard · ${MODE_TEXT[lb.mode]}`}>
        <ol class="gx-board">
          {lb.entries.map((e) => {
            const online = onlineOf(e.slotId);
            return (
              <li key={e.civId} class={`gx-board__row${e.civId === mine ? ' is-mine' : ''}`} data-civ={e.civId} data-score={e.score.total}>
                <span class="gx-board__rank">{formatInteger(e.rank)}</span>
                <div class="gx-board__who">
                  <strong>{e.civName}{e.civId === mine ? ' (you)' : ''}</strong>
                  <span class="gx-dim">
                    {e.playerName ?? 'Unclaimed'} · {CONTROLLER_TEXT[e.controller]}{online === null ? '' : online ? ' · online' : ' · offline'}
                  </span>
                  <Bar value={e.shareOfLeader} tone={e.civId === mine ? 'grad' : 'pos'} label={`${formatPercent(e.shareOfLeader)} of the leader`} />
                  {e.catchUp > 0 && <span class="gx-board__catch">{e.catchUpText}</span>}
                </div>
                <div class="gx-board__score">
                  <strong>{formatNumber(e.score.total, 'long', 3)}</strong>
                  <details class="gx-why">
                    <summary>points</summary>
                    <div class="gx-kv"><span>Population</span><strong>{formatNumber(e.score.population, 'long', 3)}</strong></div>
                    <div class="gx-kv"><span>Economy</span><strong>{formatNumber(e.score.economy, 'long', 3)}</strong></div>
                    <div class="gx-kv"><span>Science</span><strong>{formatNumber(e.score.science, 'long', 3)}</strong></div>
                    <div class="gx-kv"><span>Space</span><strong>{formatNumber(e.score.space, 'long', 3)}</strong></div>
                    <div class="gx-kv"><span>Energy</span><strong>{formatNumber(e.score.energy, 'long', 3)}</strong></div>
                    <div class="gx-kv"><span>Colonies</span><strong>{formatNumber(e.score.colonies, 'long', 3)}</strong></div>
                  </details>
                </div>
              </li>
            );
          })}
        </ol>
      </Section>
      {lb.victory.length > 0 && (
        <Section title="Victory conditions">
          {lb.victory.map((v) => (
            <div key={v.id} class="gx-victory" data-victory={v.id}>
              <strong>{v.name}</strong>
              <p class="gx-dim">{v.description} Target: {v.targetLabel === 'calendar year' ? `year ${v.target}` : `${formatNumber(v.target)} ${v.targetLabel}`}.</p>
              {v.progress.map((p) => (
                <div key={p.civId} class="gx-victory__row">
                  <span>{nameOf(p.civId)}</span>
                  <Bar value={Math.min(1, p.fraction)} tone={p.civId === mine ? 'grad' : 'pos'} label={formatPercent(Math.min(1, p.fraction))} />
                  <span class="gx-dim">{formatPercent(Math.min(1, p.fraction))}</span>
                </div>
              ))}
            </div>
          ))}
        </Section>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ civilizations, relations, trade */

const num = (s: string): number => {
  const v = Number(s.replace(/[\s,_]/g, ''));
  return Number.isFinite(v) && v > 0 ? v : 0;
};

function BundleForm({ label, credits, research, techs, options, onCredits, onResearch, onTechs }: {
  label: string; credits: string; research: string; techs: TechId[]; options: { id: TechId; name: string }[];
  onCredits: (v: string) => void; onResearch: (v: string) => void; onTechs: (v: TechId[]) => void;
}) {
  return (
    <fieldset class="gx-bundle">
      <legend class="gx-label">{label}</legend>
      <label class="gx-field"><span class="gx-dim">Credits (¤)</span><input class="gx-input" inputMode="decimal" value={credits} placeholder="0" aria-label={`${label}: credits`} onInput={(e) => onCredits((e.currentTarget as HTMLInputElement).value)} /></label>
      <label class="gx-field"><span class="gx-dim">Research points</span><input class="gx-input" inputMode="decimal" value={research} placeholder="0" aria-label={`${label}: research points`} onInput={(e) => onResearch((e.currentTarget as HTMLInputElement).value)} /></label>
      {options.length > 0 ? (
        <details class="gx-bundle__techs">
          <summary>Technologies · {formatInteger(techs.length)} of {formatInteger(options.length)}</summary>
          <ul>
            {options.slice(0, 40).map((t) => (
              <li key={t.id}>
                <label><input type="checkbox" checked={techs.includes(t.id)} disabled={!techs.includes(t.id) && techs.length >= 16} onChange={(e) => onTechs((e.currentTarget as HTMLInputElement).checked ? [...techs, t.id] : techs.filter((x) => x !== t.id))} /> {t.name}</label>
              </li>
            ))}
          </ul>
        </details>
      ) : <span class="gx-dim">No technologies to exchange in this direction.</span>}
    </fieldset>
  );
}

function TradeForm({ app, state, me, other }: { app: GameApp; state: GameState; me: CivState; other: CivState }) {
  const [gc, setGc] = useState(''); const [gr, setGr] = useState(''); const [gt, setGt] = useState<TechId[]>([]);
  const [wc, setWc] = useState(''); const [wr, setWr] = useState(''); const [wt, setWt] = useState<TechId[]>([]);
  const techName = (id: TechId): string => app.sim.techs.find((t) => t.id === id)?.name ?? id;
  const giveOpts = me.research.completed.filter((t) => !other.research.completed.includes(t)).map((id) => ({ id, name: techName(id) }));
  const getOpts = other.research.completed.filter((t) => !me.research.completed.includes(t)).map((id) => ({ id, name: techName(id) }));
  const give: PlayerTradeBundle = { credits: num(gc), research: num(gr), techs: gt };
  const get: PlayerTradeBundle = { credits: num(wc), research: num(wr), techs: wt };
  const empty = (b: PlayerTradeBundle): boolean => b.credits === 0 && b.research === 0 && b.techs.length === 0;
  const problems: string[] = [];
  if (empty(give) && empty(get)) problems.push('Offer or ask for something.');
  if (give.credits > me.treasury) problems.push(`Our treasury holds ${formatMoney(me.treasury)}.`);
  const text = (b: PlayerTradeBundle): string => {
    const parts: string[] = [];
    if (b.credits > 0) parts.push(formatMoney(b.credits));
    if (b.research > 0) parts.push(`${formatNumber(b.research)} research points`);
    if (b.techs.length) parts.push(b.techs.map(techName).join(', '));
    return parts.length ? parts.join(' + ') : 'nothing';
  };
  const submit = (): void => {
    const terms: PlayerProposalTerms = { kind: 'trade', give, get };
    send(app, { type: 'mp.propose', civId: me.id, to: other.id, terms }, 'Trade offer');
    setGc(''); setGr(''); setGt([]); setWc(''); setWr(''); setWt([]);
  };
  return (
    <form class="gx-trade" data-trade-form={other.id} onSubmit={(e) => { e.preventDefault(); if (!problems.length) submit(); }}>
      <BundleForm label="We give" credits={gc} research={gr} techs={gt} options={giveOpts} onCredits={setGc} onResearch={setGr} onTechs={setGt} />
      <BundleForm label="We ask for" credits={wc} research={wr} techs={wt} options={getOpts} onCredits={setWc} onResearch={setWr} onTechs={setWt} />
      <p class="gx-dim">Offer: we give {text(give)}; {other.name} gives {text(get)}. Goods change hands only when {other.name} accepts — checked again at that moment. Treasury {formatMoney(me.treasury)}.</p>
      {problems.length > 0 && <ul class="gx-reasons">{problems.map((p, i) => <li key={i}><Icon id="lock" size={11} /><span>{p}</span></li>)}</ul>}
      <button type="submit" class="gx-btn is-primary is-small" disabled={problems.length > 0}><Icon id="trade" size={14} />Send offer</button>
    </form>
  );
}

function CivCard({ app, state, v, mine }: { app: GameApp; state: GameState; v: PlayerCivView; mine: string }) {
  const focus = playersFocus.value === v.civId;
  const rel = v.relation;
  const me = state.civs[mine];
  const other = state.civs[v.civId];
  const treatyName = (id: PlayerTreatyId): string => app.sim.playerTreatyDefs.find((d) => d.id === id)?.name ?? id;
  return (
    <li class={`gx-pciv${focus ? ' is-open' : ''}`} data-pciv={v.civId}>
      <button type="button" class="gx-pciv__head" aria-expanded={focus} onClick={() => (playersFocus.value = focus ? null : v.civId)}>
        <div>
          <strong>{v.civName}</strong>
          <span class="gx-dim">{v.playerName ?? 'Unclaimed'} · {CONTROLLER_TEXT[v.controller]} · {app.sim.eras.find((e) => e.id === v.era)?.name ?? v.era}</span>
        </div>
        <div class="gx-pciv__tags">
          {rel?.atWar && <span class="gx-tag is-blocked">At war</span>}
          {rel?.treaties.map((t) => <span key={t} class="gx-tag is-ok">{treatyName(t)}</span>)}
        </div>
      </button>
      <div class="gx-pciv__facts">
        <div class="gx-kv"><span>Population</span><strong>{formatNumber(v.population, 'short')}</strong></div>
        <div class="gx-kv"><span>GDP</span><strong>{formatMoney(v.gdp)}/yr</strong></div>
        {rel && <div class="gx-kv"><span>Tension · trust</span><strong>{formatPercent(rel.tension)} · {formatPercent(rel.trust)}</strong></div>}
        <div class="gx-kv"><span>Home</span><strong><button type="button" class="gx-link" onClick={() => app.focusBody(v.homeBodyId)}>{app.sim.galaxySystem(state, v.homeSystemId)?.descriptor.name ?? v.homeSystemId}</button></strong></div>
      </div>
      {focus && rel && me && other && (
        <div class="gx-pciv__body">
          <Section title="Treaties">
            <div class="gx-pciv__acts">
              {rel.proposable.map((t) => (
                <button key={t} type="button" class="gx-btn is-small" data-propose={t} onClick={() => send(app, { type: 'mp.propose', civId: mine, to: v.civId, terms: { kind: 'treaty', treaty: t } }, `${treatyName(t)} proposal`)}>
                  <Icon id="diplomacy" size={13} />Propose {treatyName(t)}
                </button>
              ))}
              {rel.treaties.map((t) => (
                <ConfirmButton key={t} class="is-small" label={`Revoke ${treatyName(t)}`} question={`Revoke the ${treatyName(t).toLowerCase()}? Trust suffers.`} confirmLabel="Revoke" onConfirm={() => send(app, { type: 'mp.treaty.revoke', civId: mine, other: v.civId, treaty: t }, 'Revocation')} />
              ))}
              {rel.proposable.length === 0 && rel.treaties.length === 0 && <span class="gx-dim">No treaty can be proposed now.</span>}
            </div>
          </Section>
          <Section title="Conflict">
            <div class="gx-pciv__acts">
              {rel.atWar ? (
                <button type="button" class="gx-btn is-small is-primary" onClick={() => send(app, { type: 'mp.propose', civId: mine, to: v.civId, terms: { kind: 'peace' } }, 'Peace proposal')}>Propose peace</button>
              ) : rel.canDeclareWar ? (
                <ConfirmButton class="is-small is-danger" label="Declare war" question={`Declare war on ${v.civName}? Both sides lose people and treasury every year.`} confirmLabel="Declare war" onConfirm={() => send(app, { type: 'mp.war.declare', civId: mine, target: v.civId }, 'Declaration of war')} />
              ) : (
                <span class="gx-dim" data-war-blocker>{rel.warBlocker ?? 'War is not possible.'}</span>
              )}
            </div>
          </Section>
          <Section title="Trade offer">
            <TradeForm app={app} state={state} me={me} other={other} />
          </Section>
        </div>
      )}
    </li>
  );
}

function Civs({ app, state, mine }: { app: GameApp; state: GameState; mine: string }) {
  const views = app.sim.playerCivViews(state, mine).filter((v) => v.civId !== mine);
  if (!views.length) return <p class="gx-dim">No other civilizations have been founded yet. Each player who takes a slot founds one.</p>;
  return <ul class="gx-pcivs">{views.map((v) => <CivCard key={v.civId} app={app} state={state} v={v} mine={mine} />)}</ul>;
}

/* ------------------------------------------------------------------ proposals */

/** ", about N min at the current speed" (real time left; empty while paused). */
function realTimeLeft(app: GameApp, years: number): string {
  const rate = app.yearsPerRealSecond();
  if (!(rate > 0)) return ', time is paused';
  const sec = Math.max(0, years) / rate;
  return sec >= 90 ? `, about ${formatInteger(Math.round(sec / 60))} min at this speed` : `, about ${formatInteger(Math.ceil(sec))} s at this speed`;
}

function ProposalRow({ app, state, p, mine }: { app: GameApp; state: GameState; p: PlayerProposalView; mine: string }) {
  const incoming = p.to === mine;
  const open = p.status === 'open';
  return (
    <li class={`gx-prop is-${p.status}${incoming ? ' is-in' : ' is-out'}`} data-proposal={p.id} data-status={p.status} data-dir={incoming ? 'in' : 'out'}>
      <div class="gx-prop__head">
        <span class="gx-label">{incoming ? `From ${p.fromName}` : `To ${p.toName}`} · {p.terms.kind}</span>
        <span class={`gx-tag ${p.status === 'accepted' ? 'is-ok' : p.status === 'open' ? '' : 'is-blocked'}`}>{STATUS[p.status]}</span>
      </div>
      <p>{p.summary}</p>
      <span class="gx-dim" data-expires={open ? p.id : undefined}>{open ? `Expires ${formatCalendar(p.expiresAge)} (in ${formatDuration(Math.max(0, p.expiresAge - state.age))}${realTimeLeft(app, p.expiresAge - state.age)})` : `Proposed ${formatCalendar(p.createdAge)}`}</span>
      {open && incoming && (
        <div class="gx-prop__acts">
          <button type="button" class="gx-btn is-small is-primary" data-accept={p.id} disabled={!p.canAccept} onClick={() => send(app, { type: 'mp.respond', civId: mine, proposalId: p.id, accept: true }, 'Acceptance')}><Icon id="check" size={13} />Accept</button>
          <button type="button" class="gx-btn is-small" data-decline={p.id} onClick={() => send(app, { type: 'mp.respond', civId: mine, proposalId: p.id, accept: false }, 'Refusal')}>Decline</button>
          {!p.canAccept && p.blocker && <span class="gx-dim"><Icon id="lock" size={11} /> {p.blocker}</span>}
        </div>
      )}
      {open && !incoming && (
        <div class="gx-prop__acts">
          <button type="button" class="gx-btn is-small" data-withdraw={p.id} onClick={() => send(app, { type: 'mp.withdraw', civId: mine, proposalId: p.id }, 'Withdrawal')}>Withdraw</button>
        </div>
      )}
    </li>
  );
}

function Proposals({ app, state, mine }: { app: GameApp; state: GameState; mine: string }) {
  const list = app.sim.playerProposalViews(state, mine);
  const open = list.filter((p) => p.status === 'open');
  const done = list.filter((p) => p.status !== 'open').slice(-12).reverse();
  return (
    <>
      <Section title={`Open · ${formatInteger(open.length)}`}>
        {open.length ? <ul class="gx-props">{open.map((p) => <ProposalRow key={p.id} app={app} state={state} p={p} mine={mine} />)}</ul> : <p class="gx-dim">No open proposals. Make one from the Civilizations tab.</p>}
      </Section>
      {done.length > 0 && (
        <Section title="Recent">
          <ul class="gx-props">{done.map((p) => <ProposalRow key={p.id} app={app} state={state} p={p} mine={mine} />)}</ul>
        </Section>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ panel */

export function PlayersPanel({ onClose }: { onClose: () => void }) {
  const g = useGame();
  if (!g) return null;
  const { app, state } = g;
  const mine = state.player.civId;
  if (!mine) return null;
  const tab = playersTab.value;
  const inbox = app.mpInbox.value.length;
  const lobby = app.lobby.value;
  const reject = app.mpLastReject.value;
  const spectator = app.mpIdentity.value?.role === 'spectator';
  const t = (id: typeof tab, label: string, badge?: number) => (
    <button type="button" role="tab" data-tab={id} aria-selected={tab === id} class={tab === id ? 'is-active' : ''} onClick={() => (playersTab.value = id)}>
      {label}{badge !== undefined && badge > 0 && <span class="gx-tabs__badge">{badge}</span>}
    </button>
  );
  return (
    <>
      <PanelHeader icon="population" kicker={lobby ? `${lobby.worldName} · ${MODE_TEXT[lobby.rules.mode]}` : 'Multiplayer'} title="Players" onClose={onClose} />
      <div class="gx-panel__body gx-scroll">
        <div class="gx-tabs" role="tablist">
          {t('standings', 'Standings')}
          {t('civs', 'Civilizations')}
          {t('proposals', 'Proposals', inbox)}
          {t('chat', 'Chat')}
          {t('rules', 'Rules')}
        </div>
        {spectator && <p class="gx-note"><Icon id="eye" size={14} /><span>You are spectating: you see the world as {state.civs[mine]?.name ?? 'the host'} and cannot give orders.</span></p>}
        {reject && Date.now() - reject.at < 60_000 && (
          <p class="gx-note is-bad" data-reject={reject.code}><Icon id="alert" size={14} /><span>The server refused “{reject.type}”: {reject.error}</span></p>
        )}
        {tab === 'standings' && <Standings app={app} state={state} mine={mine} />}
        {tab === 'civs' && <Civs app={app} state={state} mine={mine} />}
        {tab === 'proposals' && <Proposals app={app} state={state} mine={mine} />}
        {tab === 'chat' && <ChatBox />}
        {tab === 'rules' && (
          <>
            <Section title="Connection"><NetStatus /></Section>
            <Section title="Rules of this world">
              <ul class="gx-rules">{lobby ? describeRules(lobby.rules).map((r, i) => <li key={i}>{r}</li>) : <li>—</li>}</ul>
            </Section>
            <Section title="Session">
              <ConfirmButton class="is-danger" icon="exit" label="Leave the server" question="Leave? Your civilization stays in the world under the caretaker." confirmLabel="Leave" onConfirm={() => app.leaveMultiplayer()} />
              {mine && <ConfirmButton class="is-danger" icon="exit" label="Give up my civilization" question="Leave and give up your civilization? Your slot becomes free: the AI runs it and anyone may take it over." confirmLabel="Give up" onConfirm={() => app.leaveMultiplayer({ release: true })} />}
            </Section>
          </>
        )}
      </div>
    </>
  );
}
