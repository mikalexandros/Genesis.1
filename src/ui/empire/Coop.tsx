/** "Play together": share your Earth with a room code (top bar), or join a friend's Earth with a code (main menu). */
import { useState } from 'preact/hooks';
import { normalizeRoomCode } from '@/app/net/coop';
import { useApp } from '../ctx';
import { Icon } from '../icons';
import { t, tr } from '../i18n';

/** Top-bar button + card: start sharing, show the code and who is here, stop / leave. */
export function CoopButton() {
  const app = useApp();
  const info = app.coop.value;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const guest = info?.role === 'guest';
  const players = info?.players ?? 1;

  const share = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    await app.startSharing();
    setBusy(false);
  };
  const copy = (): void => {
    if (!info?.code) return;
    void navigator.clipboard?.writeText(info.code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {});
  };

  return (
    <div class="gx-coop">
      <button type="button" class={`gx-btn is-ghost gx-coop__btn${info ? ' is-on' : ''}`} aria-expanded={open} data-coop-toggle onClick={() => setOpen(!open)}
        title={t('Play together')}>
        <Icon id="diplomacy" size={15} />
        <span>{info?.status === 'open' && players > 1 ? t('{n} playing', { n: players }) : t('Together')}</span>
      </button>
      {open && (
        <div class="gx-coop__card gx-glass" role="dialog" aria-label={t('Play together')}>
          <h4>{t('Play together')}</h4>
          {!info && (
            <>
              <p>{t('Run this Earth together with friends. You get a code; they type it in at “Join with a code” in the main menu.')}</p>
              <button type="button" class="gx-btn is-primary" disabled={busy} data-coop-share onClick={() => void share()}>
                <Icon id="diplomacy" size={14} />{busy ? t('Starting…') : t('Share my Earth')}
              </button>
            </>
          )}
          {info && info.status === 'connecting' && <p>{t('Starting…')}</p>}
          {info && info.status === 'open' && !guest && (
            <>
              <p>{t('Give your friends this code:')}</p>
              <button type="button" class="gx-coop__code" data-coop-code={info.code} title={t('Copy')} onClick={copy}>{info.code}</button>
              {copied && <small class="gx-pos">{t('Copied')}</small>}
              <p class="gx-muted">{players > 1 ? t('{n} people are running this Earth.', { n: players }) : t('Waiting for friends… Keep this game open.')}</p>
              <button type="button" class="gx-btn is-ghost" data-coop-stop onClick={() => { app.leaveCoop(); setOpen(false); }}>{t('Stop sharing')}</button>
            </>
          )}
          {info && guest && (
            <>
              <p>{t('You are playing on a friend’s Earth (code {code}).', { code: info.code })}</p>
              <p class="gx-muted">{t('{n} people are running this Earth.', { n: players })}</p>
              <button type="button" class="gx-btn is-ghost" data-coop-leave onClick={() => app.leaveCoop()}>{t('Leave')}</button>
            </>
          )}
          {info?.error && <p class="gx-note is-warn"><Icon id="alert" size={14} /><span>{tr(info.error)}</span></p>}
        </div>
      )}
    </div>
  );
}

/** Main menu sheet: type a friend's code to join their Earth. */
export function CoopJoin({ onBack }: { onBack: () => void }) {
  const app = useApp();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = normalizeRoomCode(code);

  const join = async (): Promise<void> => {
    if (!clean || busy) return;
    setBusy(true);
    setError(null);
    const r = await app.joinCoop(clean);
    setBusy(false);
    if (!r.ok) setError(r.error);
  };

  return (
    <div class="gx-sheet gx-glass is-narrow gx-mpconnect" role="dialog" aria-label={t('Join with a code')}>
      <header class="gx-sheet__head">
        <button type="button" class="gx-btn is-ghost is-icon" aria-label={t('Back to main menu')} onClick={onBack}><Icon id="back" size={16} /></button>
        <div>
          <span class="gx-label">{t('Play together')}</span>
          <h2>{t('Join with a code')}</h2>
        </div>
      </header>
      <div class="gx-sheet__body gx-scroll">
        <form class="gx-mpconnect__form" onSubmit={(e) => { e.preventDefault(); void join(); }}>
          <label class="gx-field">
            <span class="gx-label">{t('Code from your friend')}</span>
            <input class="gx-input gx-coop__input" name="code" aria-label={t('Code from your friend')} placeholder="ABC234" maxLength={9} autoComplete="off" spellcheck={false}
              value={code} onInput={(e) => setCode((e.currentTarget as HTMLInputElement).value.toUpperCase())} />
          </label>
          <button type="submit" class="gx-btn is-primary" disabled={!clean || busy} data-coop-join>
            <Icon id="globe" size={15} />{busy ? t('Joining…') : t('Join')}
          </button>
          {error && <p class="gx-note is-warn" role="alert"><Icon id="alert" size={14} /><span>{tr(error)}</span></p>}
        </form>
        <p class="gx-muted">{t('To share your own Earth: start or continue a game, then press “Together” at the top.')}</p>
      </div>
    </div>
  );
}
