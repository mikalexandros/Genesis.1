/** Save slots: load, delete, (optionally) overwrite, and import from a file or pasted text. */
import { useRef, useState } from 'preact/hooks';
import { formatNumber } from '@/core/format';
import type { SaveMeta } from '@/app/save';
import { ConfirmButton } from '../common';
import { useApp } from '../ctx';
import { Icon } from '../icons';

export function formatPlaytime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min`;
  return `${s} s`;
}

function formatWhen(ms: number): string {
  try {
    return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return new Date(ms).toISOString();
  }
}

export function SessionOnlyNote() {
  const app = useApp();
  if (app.saves.persistent) return null;
  return (
    <p class="gx-note is-warn" role="status">
      <Icon id="alert" size={15} />
      <span>Browser storage is unavailable here, so saves last only for this session. Export a save to a file to keep it.</span>
    </p>
  );
}

export function SaveRow({ meta, inGame, onLoaded }: { meta: SaveMeta; inGame: boolean; onLoaded?: () => void }) {
  const app = useApp();
  const load = (): void => { if (app.loadGame(meta.slot)) onLoaded?.(); };
  return (
    <li class="gx-save">
      <div class="gx-save__main">
        <div class="gx-save__name">{meta.name}</div>
        <div class="gx-save__line">
          <strong>{meta.clockText}</strong> · {meta.eraName} · {formatNumber(meta.population, 'long')} people
        </div>
        <div class="gx-save__line gx-dim">
          {meta.scenarioName} · {meta.civName} · {formatWhen(meta.savedAt)} · played {formatPlaytime(meta.playtimeSec)}
        </div>
      </div>
      <div class="gx-save__actions">
        {inGame ? (
          <>
            <ConfirmButton class="is-small" label="Load" question="Leave the current game?" confirmLabel="Load" onConfirm={load} ariaLabel={`Load ${meta.name}`} />
            <ConfirmButton class="is-small" label="Overwrite" question="Replace this save?" confirmLabel="Overwrite" onConfirm={() => app.saveGame(meta.slot)} ariaLabel={`Overwrite ${meta.name}`} />
          </>
        ) : (
          <button type="button" class="gx-btn is-small is-primary" onClick={load} aria-label={`Load ${meta.name}`}>Load</button>
        )}
        <ConfirmButton class="is-small is-ghost is-icon" icon="trash" label="" question="Delete this save?" confirmLabel="Delete" onConfirm={() => app.deleteSave(meta.slot)} ariaLabel={`Delete ${meta.name}`} />
      </div>
    </li>
  );
}

export function SaveList({ inGame, onLoaded }: { inGame: boolean; onLoaded?: () => void }) {
  const app = useApp();
  const list = app.saveList.value;
  return (
    <div class="gx-saves">
      {list.length === 0 ? (
        <p class="gx-empty">No saved games yet.</p>
      ) : (
        <ul class="gx-saves__list">
          {list.map((m) => <SaveRow key={m.slot} meta={m} inGame={inGame} onLoaded={onLoaded} />)}
        </ul>
      )}
    </div>
  );
}

/** Import from a .genesis.json file, or from pasted text (the fallback pair of "copy save text"). */
export function ImportSave({ onLoaded }: { onLoaded?: () => void }) {
  const app = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pasting, setPasting] = useState(false);
  const [text, setText] = useState('');

  const onFile = async (e: Event): Promise<void> => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      if (app.importSave(await file.text())) onLoaded?.();
    } catch {
      app.pushNotice('error', 'Could not read that file.');
    }
  };

  return (
    <div class="gx-import">
      <input ref={fileRef} type="file" accept=".json,application/json" class="gx-sr" tabIndex={-1} aria-hidden="true" onChange={onFile} />
      <div class="gx-row">
        <button type="button" class="gx-btn is-small" onClick={() => fileRef.current?.click()}><Icon id="upload" size={15} />Import from file</button>
        <button type="button" class="gx-btn is-small is-ghost" aria-expanded={pasting} onClick={() => setPasting(!pasting)}>Paste save text</button>
      </div>
      {pasting && (
        <div class="gx-import__paste">
          <textarea class="gx-textarea" aria-label="Save text" placeholder="Paste the text of an exported save here" value={text} onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)} />
          <button
            type="button"
            class="gx-btn is-small is-primary"
            disabled={!text.trim()}
            onClick={() => { if (app.importSave(text.trim())) { setText(''); setPasting(false); onLoaded?.(); } }}
          >
            Load pasted save
          </button>
        </div>
      )}
    </div>
  );
}
