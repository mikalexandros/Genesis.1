/** Game menu: save, load, export, import, settings, quit. */
import { useState } from 'preact/hooks';
import { AUTOSAVE_SLOT } from '@/app/save';
import { copyText, saveTextFile } from '@/app/platform';
import { ConfirmButton, PanelHeader, Section } from '../common';
import { openPanel, useApp } from '../ctx';
import { Icon } from '../icons';
import { ImportSave, SaveList, SessionOnlyNote } from '../shared/SaveList';
import { SettingsForm } from '../shared/SettingsForm';

function ExportSave() {
  const app = useApp();
  /** Set when the host cannot offer a file: the save text to hand over another way. */
  const [fallback, setFallback] = useState<string | null>(null);
  const [showText, setShowText] = useState(false);

  const onExport = async (): Promise<void> => {
    const out = app.exportSave();
    if (!out) return;
    const result = await saveTextFile(out.filename, out.text);
    if (result === 'saved') { setFallback(null); app.pushNotice('success', `Exported ${out.filename}.`); }
    else if (result === 'declined') app.pushNotice('info', 'Export cancelled.');
    else { setFallback(out.text); setShowText(false); }
  };
  const onCopy = async (): Promise<void> => {
    if (fallback === null) return;
    if (await copyText(fallback)) app.pushNotice('success', 'Save text copied. Keep it in a text file; load it later with “Paste save text”.');
    else { setShowText(true); app.pushNotice('info', 'Clipboard is blocked here — select and copy the text below.'); }
  };

  return (
    <div class="gx-export">
      <button type="button" class="gx-btn is-small" onClick={onExport}><Icon id="download" size={15} />Export to file</button>
      {fallback !== null && (
        <div class="gx-export__fallback">
          <p class="gx-note"><Icon id="alert" size={15} /><span>This window cannot offer file downloads. Copy the save as text instead.</span></p>
          <button type="button" class="gx-btn is-small is-primary" onClick={onCopy}><Icon id="copy" size={15} />Copy save text</button>
          {showText && <textarea class="gx-textarea" readOnly aria-label="Save text" value={fallback} onFocus={(e) => (e.currentTarget as HTMLTextAreaElement).select()} />}
        </div>
      )}
    </div>
  );
}

export function GameMenuPanel({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const [name, setName] = useState('');
  const saves = app.saveList.value;
  const manual = saves.filter((m) => m.slot !== AUTOSAVE_SLOT).length;

  const saveNew = (): void => {
    const meta = app.saveGame(undefined, name.trim() || undefined);
    if (meta) setName('');
  };

  if (app.sessionMode.value === 'multi') {
    const lobby = app.lobby.value;
    return (
      <>
        <PanelHeader icon="menu" kicker={lobby ? `Multiplayer · ${lobby.worldName}` : 'Multiplayer'} title="Game menu" onClose={onClose} />
        <div class="gx-panel__body gx-scroll">
          <p class="gx-note"><Icon id="save" size={15} /><span>This world lives on the server ({app.connection.value?.url ?? '—'}), which saves it. Leaving keeps your civilization in the world under the caretaker; connect again with the same browser to resume it.</span></p>
          <Section title="Settings">
            <SettingsForm />
          </Section>
          <Section title="Session">
            <ConfirmButton class="is-danger" icon="exit" label="Leave the server" question="Leave the multiplayer world?" confirmLabel="Leave" onConfirm={() => { openPanel.value = null; app.leaveMultiplayer(); }} />
          </Section>
        </div>
      </>
    );
  }

  return (
    <>
      <PanelHeader icon="menu" kicker="GENESIS" title="Game menu" onClose={onClose} />
      <div class="gx-panel__body gx-scroll">
        <SessionOnlyNote />
        <Section title="Save">
          <form class="gx-saveform" onSubmit={(e) => { e.preventDefault(); saveNew(); }}>
            <input class="gx-input" aria-label="Save name" maxLength={48} placeholder={`Save ${manual + 1}`} value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
            <button type="submit" class="gx-btn is-primary"><Icon id="save" size={15} />Save as new</button>
          </form>
          <p class="gx-dim gx-hint">Ctrl/⌘ + S quick-saves at any time.</p>
        </Section>
        <Section title={`Saved games · ${saves.length}`}>
          <SaveList inGame onLoaded={onClose} />
        </Section>
        <Section title="Transfer">
          <div class="gx-transfer">
            <ExportSave />
            <ImportSave onLoaded={onClose} />
          </div>
        </Section>
        <Section title="Settings">
          <SettingsForm />
        </Section>
        <Section title="Session">
          <ConfirmButton class="is-danger" icon="exit" label="Quit to main menu" question="Quit? The game is autosaved first." confirmLabel="Quit" onConfirm={() => { openPanel.value = null; app.quitToMenu(); }} />
        </Section>
      </div>
    </>
  );
}
