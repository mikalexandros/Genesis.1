/** Game menu: save, load, export, import, settings, quit. */
import { useState } from 'preact/hooks';
import { AUTOSAVE_SLOT } from '@/app/save';
import { copyText, saveTextFile } from '@/app/platform';
import { ConfirmButton, PanelHeader, Section } from '../common';
import { openPanel, useApp } from '../ctx';
import { Icon } from '../icons';
import { t } from '../i18n';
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
    if (result === 'saved') { setFallback(null); app.pushNotice('success', t('Exported {name}.', { name: out.filename })); }
    else if (result === 'declined') app.pushNotice('info', t('Export cancelled.'));
    else { setFallback(out.text); setShowText(false); }
  };
  const onCopy = async (): Promise<void> => {
    if (fallback === null) return;
    if (await copyText(fallback)) app.pushNotice('success', t('Save text copied. Keep it in a text file; load it later with “Paste save text”.'));
    else { setShowText(true); app.pushNotice('info', t('Clipboard is blocked here — select and copy the text below.')); }
  };

  return (
    <div class="gx-export">
      <button type="button" class="gx-btn is-small" onClick={onExport}><Icon id="download" size={15} />{t('Export to file')}</button>
      {fallback !== null && (
        <div class="gx-export__fallback">
          <p class="gx-note"><Icon id="alert" size={15} /><span>{t('This window cannot offer file downloads. Copy the save as text instead.')}</span></p>
          <button type="button" class="gx-btn is-small is-primary" onClick={onCopy}><Icon id="copy" size={15} />{t('Copy save text')}</button>
          {showText && <textarea class="gx-textarea" readOnly aria-label={t('Save text')} value={fallback} onFocus={(e) => (e.currentTarget as HTMLTextAreaElement).select()} />}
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
        <PanelHeader icon="menu" kicker={lobby ? t('Multiplayer · {world}', { world: lobby.worldName }) : t('Multiplayer')} title={t('Game menu')} onClose={onClose} />
        <div class="gx-panel__body gx-scroll">
          <p class="gx-note"><Icon id="save" size={15} /><span>{t('This world lives on the server ({url}), which saves it. Leaving keeps your civilization in the world under the caretaker; connect again with the same browser to resume it.', { url: app.connection.value?.url ?? '—' })}</span></p>
          <Section title={t('Settings')}>
            <SettingsForm />
          </Section>
          <Section title={t('Session')}>
            <ConfirmButton class="is-danger" icon="exit" label={t('Leave the server')} question={t('Leave the multiplayer world?')} confirmLabel={t('Leave')} onConfirm={() => { openPanel.value = null; app.leaveMultiplayer(); }} />
          </Section>
        </div>
      </>
    );
  }

  return (
    <>
      <PanelHeader icon="menu" kicker="GENESIS" title={t('Game menu')} onClose={onClose} />
      <div class="gx-panel__body gx-scroll">
        <SessionOnlyNote />
        <Section title={t('Save')}>
          <form class="gx-saveform" onSubmit={(e) => { e.preventDefault(); saveNew(); }}>
            <input class="gx-input" aria-label={t('Save name')} maxLength={48} placeholder={t('Save {n}', { n: manual + 1 })} value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
            <button type="submit" class="gx-btn is-primary"><Icon id="save" size={15} />{t('Save as new')}</button>
          </form>
          <p class="gx-dim gx-hint">{t('Ctrl/⌘ + S quick-saves at any time.')}</p>
        </Section>
        <Section title={t('Saved games · {n}', { n: saves.length })}>
          <SaveList inGame onLoaded={onClose} />
        </Section>
        <Section title={t('Transfer')}>
          <div class="gx-transfer">
            <ExportSave />
            <ImportSave onLoaded={onClose} />
          </div>
        </Section>
        <Section title={t('Settings')}>
          <SettingsForm />
        </Section>
        <Section title={t('Session')}>
          <ConfirmButton class="is-danger" icon="exit" label={t('Quit to main menu')} question={t('Quit? The game is autosaved first.')} confirmLabel={t('Quit')} onConfirm={() => { openPanel.value = null; app.quitToMenu(); }} />
        </Section>
      </div>
    </>
  );
}
