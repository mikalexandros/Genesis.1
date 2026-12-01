/** Phase 8 UI helpers: connection indicator, chat box, shared labels. Everything reads GameApp signals. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { formatInteger } from '@/core/format';
import type { ConnectionInfo } from '@/app/net/session';
import type { PlayerController } from '@/sim/types';
import { useApp } from '../ctx';
import { Icon } from '../icons';

export const STATUS_TEXT: Record<ConnectionInfo['status'], string> = {
  connecting: 'Connecting',
  lobby: 'In lobby',
  syncing: 'Loading world',
  synced: 'In sync',
  resyncing: 'Resyncing',
  reconnecting: 'Reconnecting',
  closed: 'Disconnected',
  error: 'Connection error',
};

export const CONTROLLER_TEXT: Record<PlayerController, string> = {
  human: 'Player',
  caretaker: 'Caretaker',
  ai: 'AI',
};

export const MODE_TEXT = { shared: 'Shared universe', competitive: 'Competitive', cooperative: 'Cooperative', persistent: 'Persistent' } as const;

const tone = (s: ConnectionInfo['status']): 'ok' | 'warn' | 'bad' =>
  s === 'synced' || s === 'lobby' ? 'ok' : s === 'closed' || s === 'error' ? 'bad' : 'warn';

/** Compact connection indicator: status, latency, sync check. Click for details and reconnect. */
export function NetStatus() {
  const app = useApp();
  const c = app.connection.value;
  const [open, setOpen] = useState(false);
  if (!c) return null;
  const t = tone(c.status);
  const latency = c.latencyMs === null ? '—' : `${formatInteger(Math.round(c.latencyMs))} ms`;
  return (
    <div class={`gx-net is-${t}`} data-net-status={c.status} data-hash-ok={c.hashOk === null ? '' : c.hashOk ? '1' : '0'}>
      <button type="button" class="gx-net__chip gx-glass" aria-expanded={open} aria-label={`Connection: ${STATUS_TEXT[c.status]}, ${latency}`} onClick={() => setOpen(!open)}>
        <span class="gx-net__dot" aria-hidden="true" />
        <span class="gx-net__status">{STATUS_TEXT[c.status]}</span>
        <span class="gx-net__lat" data-latency={c.latencyMs ?? ''}>{latency}</span>
        {c.pending > 0 && <span class="gx-net__pending" title="Orders waiting for the server">{c.pending}</span>}
      </button>
      {open && (
        <div class="gx-net__pop gx-glass" role="dialog" aria-label="Connection details">
          <div class="gx-kv"><span>Server</span><strong>{c.url}</strong></div>
          <div class="gx-kv"><span>Status</span><strong>{STATUS_TEXT[c.status]}</strong></div>
          <div class="gx-kv"><span>Round trip</span><strong>{latency}</strong></div>
          <div class="gx-kv"><span>Server tick</span><strong data-tick={c.tick}>{formatInteger(c.tick)}</strong></div>
          <div class="gx-kv"><span>State check</span><strong class={c.hashOk === false ? 'gx-neg' : c.hashOk ? 'gx-pos' : ''}>{c.hashOk === null ? 'Not yet' : c.hashOk ? 'Matches the server' : 'Mismatch — reloading'}</strong></div>
          <div class="gx-kv"><span>Checks · corrected desyncs</span><strong>{formatInteger(c.hashChecks)} · {formatInteger(c.desyncs)}</strong></div>
          <div class="gx-kv"><span>Orders awaiting the server</span><strong>{formatInteger(c.pending)}</strong></div>
          {c.error && <p class="gx-note is-warn"><Icon id="alert" size={14} /><span>{c.error}</span></p>}
          <p class="gx-dim gx-hint">The server owns the world. Your client replays its ticks and compares a state hash every few ticks; on any mismatch it reloads the server's snapshot.</p>
          {(c.status === 'closed' || c.status === 'error' || c.status === 'reconnecting') && (
            <button type="button" class="gx-btn is-small is-primary" onClick={() => app.mpReconnect()}><Icon id="load" size={14} />Reconnect now</button>
          )}
        </div>
      )}
    </div>
  );
}

/** Server-relayed chat (rate-limited by the server). */
export function ChatBox({ compact }: { compact?: boolean }) {
  const app = useApp();
  const lines = app.chat.value;
  const me = app.mpIdentity.value?.playerId ?? null;
  const [text, setText] = useState('');
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length]);
  const send = (): void => {
    if (app.mpChat(text)) setText('');
  };
  return (
    <div class={`gx-chat${compact ? ' is-compact' : ''}`}>
      <ol class="gx-chat__list gx-scroll" ref={list} aria-live="polite" aria-label="Chat">
        {lines.length === 0 && <li class="gx-dim">No messages yet.</li>}
        {lines.map((l) => (
          <li key={l.id} class={`gx-chat__line${l.from === me ? ' is-me' : ''}`} data-chat-id={l.id}>
            <strong>{l.name}</strong> <span>{l.text}</span>
          </li>
        ))}
      </ol>
      <form class="gx-chat__form" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <input class="gx-input" aria-label="Chat message" maxLength={280} placeholder="Message everyone…" value={text} onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)} />
        <button type="submit" class="gx-btn is-small" disabled={!text.trim()}>Send</button>
      </form>
    </div>
  );
}
