/**
 * Phase 8: multiplayer entry (connect form with host instructions) and the lobby (world, mode, rules incl. fairness,
 * slots / players with civ, online, ready, chat, start). Everything comes from the server's lobby / presence messages.
 */
import { useState } from 'preact/hooks';
import { formatInteger } from '@/core/format';
import { describeRules } from '@/net/rules';
import { DEFAULT_PORT, MAX_NAME_LENGTH, type NetRole } from '@/net/protocol';
import { normalizeServerUrl } from '@/app/net/url';
import { useApp } from '../ctx';
import { Icon } from '../icons';
import { t } from '../i18n';
import { ChatBox, CONTROLLER_TEXT, MODE_TEXT, NetStatus, STATUS_TEXT } from './common';

const URL_KEY = 'genesis.mp.url';
const NAME_KEY = 'genesis.mp.name';

function stored(key: string, fallback: string): string {
  try {
    return window.localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function remember(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage blocked: nothing to remember */
  }
}

const defaultUrl = (): string => `ws://${(typeof location !== 'undefined' && location.hostname) || 'localhost'}:${DEFAULT_PORT}`;

export function MultiplayerConnect({ onBack }: { onBack: () => void }) {
  const app = useApp();
  const [url, setUrl] = useState(() => stored(URL_KEY, defaultUrl()));
  const [name, setName] = useState(() => stored(NAME_KEY, ''));
  const [role, setRole] = useState<NetRole>('player');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = normalizeServerUrl(url);
  const cleanName = name.trim();

  const connect = async (): Promise<void> => {
    if (!target || !cleanName || busy) return;
    setBusy(true);
    setError(null);
    remember(URL_KEY, url.trim());
    remember(NAME_KEY, cleanName);
    const ok = await app.connectMultiplayer(target, cleanName, role);
    setBusy(false);
    if (!ok) setError(t('No GENESIS server answered at {url}. Is it running (see “Host a world”)?', { url: target }));
  };

  return (
    <div class="gx-sheet gx-glass is-narrow gx-mpconnect" role="dialog" aria-label={t('Multiplayer')}>
      <header class="gx-sheet__head">
        <button type="button" class="gx-btn is-ghost is-icon" aria-label={t('Back to main menu')} onClick={onBack}><Icon id="back" size={16} /></button>
        <div>
          <span class="gx-label">{t('One universe, many civilizations')}</span>
          <h2>{t('Multiplayer')}</h2>
        </div>
      </header>
      <div class="gx-sheet__body gx-scroll">
        <form class="gx-mpconnect__form" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
          <label class="gx-field">
            <span class="gx-label">{t('Server address')}</span>
            <input class="gx-input" name="server" aria-label={t('Server address')} placeholder={defaultUrl()} value={url} onInput={(e) => setUrl((e.currentTarget as HTMLInputElement).value)} />
          </label>
          <label class="gx-field">
            <span class="gx-label">{t('Your name')}</span>
            <input class="gx-input" name="player" aria-label={t('Your name')} maxLength={MAX_NAME_LENGTH} placeholder={t('Commander')} value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
          </label>
          <div class="gx-field">
            <span class="gx-label">{t('Join as')}</span>
            <div class="gx-seg" role="radiogroup" aria-label={t('Join as')}>
              <button type="button" role="radio" aria-checked={role === 'player'} class={role === 'player' ? 'is-active' : ''} onClick={() => setRole('player')}>{t('Player')}</button>
              <button type="button" role="radio" aria-checked={role === 'spectator'} class={role === 'spectator' ? 'is-active' : ''} onClick={() => setRole('spectator')}>{t('Spectator')}</button>
            </div>
          </div>
          <button type="submit" class="gx-btn is-primary" disabled={!target || !cleanName || busy} data-mp-connect>
            <Icon id="globe" size={15} />{busy ? t('Connecting…') : t('Connect')}
          </button>
          {!target && url.trim() !== '' && <p class="gx-note is-warn"><Icon id="alert" size={14} /><span>{t('That is not a server address (e.g. {example}).', { example: defaultUrl() })}</span></p>}
          {error && <p class="gx-note is-warn" role="alert"><Icon id="alert" size={14} /><span>{error}</span></p>}
        </form>
        <details class="gx-mphost">
          <summary>{t('Host a world')}</summary>
          <p class="gx-muted">{t("A world runs on a GENESIS server — the single authority over time, orders and saves. Start one from the game folder, then connect to it above (others use your machine's address):")}</p>
          <pre class="gx-code">npm run server</pre>
          <p class="gx-muted">{t('Options (environment variables):')} <code>PORT</code> ({t('default')} {DEFAULT_PORT}), <code>MODE</code> = shared · competitive · cooperative · persistent, <code>SCENARIO</code> ({t('default')} modern), <code>SEED</code>, <code>WORLD</code> ({t('save name')}), <code>DATA_DIR</code> ({t('where worlds are saved')}). {t('The first player to connect hosts the lobby and starts the game.')}</p>
          <pre class="gx-code">MODE=competitive PORT=8787 npm run server</pre>
        </details>
      </div>
    </div>
  );
}

export function Lobby() {
  const app = useApp();
  const lobby = app.lobby.value;
  const me = app.mpIdentity.value;
  const conn = app.connection.value;
  if (!lobby || !me) {
    return (
      <div class="gx-menu is-lobby">
        <div class="gx-menu__veil" aria-hidden="true" />
        <div class="gx-sheet gx-glass is-narrow" role="dialog" aria-label="Connecting">
          <div class="gx-sheet__body">
            <p class="gx-muted">{conn ? `${STATUS_TEXT[conn.status]} — ${conn.url}` : 'Connecting…'}</p>
            {conn?.error && <p class="gx-note is-warn"><Icon id="alert" size={14} /><span>{conn.error}</span></p>}
            <button type="button" class="gx-btn" onClick={() => app.leaveMultiplayer()}><Icon id="exit" size={15} />Back to menu</button>
          </div>
        </div>
      </div>
    );
  }
  const isHost = lobby.hostId === me.playerId;
  const mySlot = me.slotId;
  const meP = lobby.players.find((p) => p.playerId === me.playerId);
  const spectator = me.role === 'spectator';
  const running = lobby.phase !== 'lobby';
  const claimed = lobby.slots.filter((s) => s.playerId).length;
  const rules = describeRules(lobby.rules);
  const synced = conn?.status === 'synced';
  // The server starts only when every other online player with a civilization is ready.
  const waiting = lobby.players.filter((p) => p.slotId && p.online && p.playerId !== me.playerId && !p.ready).map((p) => p.name);
  const nameOf = (id: string | null): string | null => (id ? lobby.players.find((p) => p.playerId === id)?.name ?? null : null);

  return (
    <div class="gx-menu is-lobby">
      <div class="gx-menu__veil" aria-hidden="true" />
      <div class="gx-sheet gx-glass gx-lobby" role="dialog" aria-label="Multiplayer lobby" data-phase={lobby.phase}>
        <header class="gx-sheet__head">
          <button type="button" class="gx-btn is-ghost is-icon" aria-label="Leave the server" onClick={() => app.leaveMultiplayer()}><Icon id="back" size={16} /></button>
          <div class="gx-lobby__title">
            <span class="gx-label">{MODE_TEXT[lobby.rules.mode]} · {running ? (lobby.phase === 'ended' ? 'Ended' : 'Running') : 'Lobby'} · {lobby.scenarioId}</span>
            <h2>{lobby.worldName}</h2>
          </div>
          <NetStatus />
        </header>
        <div class="gx-lobby__grid">
          <section class="gx-lobby__col" aria-label="Civilizations">
            <h3 class="gx-label">Civilizations · {formatInteger(claimed)} of {formatInteger(lobby.slots.length)} claimed</h3>
            <ul class="gx-slots">
              {lobby.slots.map((s) => {
                const owner = nameOf(s.playerId);
                const p = s.playerId ? lobby.players.find((x) => x.playerId === s.playerId) : undefined;
                const mine = s.slotId === mySlot;
                const free = !s.playerId;
                return (
                  <li key={s.slotId} class={`gx-slot${mine ? ' is-mine' : ''}${free ? ' is-free' : ''}`} data-slot={s.slotId} data-player={owner ?? ''} data-online={p?.online ? '1' : '0'} data-ready={p?.ready ? '1' : '0'}>
                    <span class="gx-slot__no">{s.slotId.toUpperCase()}</span>
                    <div class="gx-slot__body">
                      <strong>{s.civName ?? (s.slotId === 'p1' ? 'Earth' : 'A new world')}</strong>
                      <span class="gx-dim">
                        {owner ? `${owner}${mine ? ' (you)' : ''}` : s.slotId === 'p1' ? 'Earth · nations, alien search and alien diplomacy' : 'Founded on the most Earth-like free world nearby'}
                      </span>
                    </div>
                    <div class="gx-slot__state">
                      {p && <span class={`gx-tag ${p.online ? 'is-ok' : ''}`}>{p.online ? 'Online' : 'Offline'}</span>}
                      {p && !running && <span class={`gx-tag ${p.ready ? 'is-ok' : 'is-locked'}`}>{p.ready ? 'Ready' : 'Not ready'}</span>}
                      {p?.isHost && <span class="gx-tag is-home">Host</span>}
                      {!p && <span class="gx-tag">{CONTROLLER_TEXT[s.controller]}</span>}
                      {free && !mySlot && !spectator && lobby.phase !== 'ended' && (
                        <button type="button" class="gx-btn is-small is-primary" data-take={s.slotId} onClick={() => app.mpJoin(s.slotId)}>Take</button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <h3 class="gx-label">Connected · {formatInteger(lobby.players.filter((p) => p.online).length)}</h3>
            <ul class="gx-lobby__people">
              {lobby.players.filter((p) => p.online).map((p) => (
                <li key={p.playerId} data-lobby-player={p.name}>
                  <span class="gx-net__dot is-ok" aria-hidden="true" />
                  <span>{p.name}{p.playerId === me.playerId ? ' (you)' : ''}</span>
                  <span class="gx-dim">{p.role === 'spectator' ? 'Spectator' : p.slotId ? p.slotId.toUpperCase() : 'No civilization yet'}{p.latencyMs !== null ? ` · ${formatInteger(p.latencyMs)} ms` : ''}</span>
                </li>
              ))}
            </ul>
            <div class="gx-lobby__actions">
              {!running && mySlot && (
                <button type="button" class={`gx-btn${meP?.ready ? '' : ' is-primary'}`} data-ready-toggle onClick={() => app.mpReady(!meP?.ready)}>
                  <Icon id="check" size={15} />{meP?.ready ? 'Not ready' : 'Ready'}
                </button>
              )}
              {!running && isHost && (
                <button type="button" class="gx-btn is-primary" data-start disabled={!mySlot || waiting.length > 0} onClick={() => app.mpStart()} title={!mySlot ? 'Take a civilization first' : waiting.length ? `Waiting for ${waiting.join(', ')} to be ready` : 'Start the game for everyone'}>
                  <Icon id="play" size={15} />Start game
                </button>
              )}
              {!running && isHost && mySlot && waiting.length > 0 && <p class="gx-dim" data-start-waiting>Waiting for {waiting.join(', ')} to be ready.</p>}
              {!running && !isHost && <p class="gx-dim">The host ({nameOf(lobby.hostId) ?? '—'}) starts the game.</p>}
              {running && !mySlot && !spectator && <p class="gx-note"><Icon id="alert" size={14} /><span>The game is running: take a free civilization to join it.</span></p>}
              {running && (mySlot || spectator) && !synced && <p class="gx-dim">Loading the world…</p>}
            </div>
          </section>
          <section class="gx-lobby__col" aria-label="Rules">
            <h3 class="gx-label">Rules of this world (enforced by the server)</h3>
            <ul class="gx-rules gx-scroll" data-rules>
              {rules.map((r, i) => <li key={i}>{r}</li>)}
            </ul>
          </section>
          <section class="gx-lobby__col" aria-label="Chat">
            <h3 class="gx-label">Chat</h3>
            <ChatBox />
          </section>
        </div>
      </div>
    </div>
  );
}
