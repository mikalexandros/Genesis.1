/** Settings that exist in src/app/settings.ts and have a real effect in this build. */
import type { QualityPreference } from '@/render/api';
import { useApp } from '../ctx';
import { lang, setLang, t } from '../i18n';

const QUALITY: { id: QualityPreference; label: string }[] = [
  { id: 'auto', label: 'Auto' }, { id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' }, { id: 'ultra', label: 'Ultra' },
];
const AUTOSAVE: { sec: number; label: string }[] = [
  { sec: 0, label: 'Off' }, { sec: 30, label: 'Every 30 seconds' }, { sec: 90, label: 'Every 90 seconds' },
  { sec: 180, label: 'Every 3 minutes' }, { sec: 300, label: 'Every 5 minutes' },
];

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label class="gx-setting">
      <span class="gx-setting__text"><span>{label}</span><small>{hint}</small></span>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} class={`gx-switch${checked ? ' is-on' : ''}`} onClick={() => onChange(!checked)}><i /></button>
    </label>
  );
}

export function SettingsForm() {
  const app = useApp();
  const s = app.settings.value;
  void app.tick.value; // 'auto' may step down while playing: re-read the renderer's choice with the UI refresh
  const info = app.renderer.qualityInfo();
  const fx = info.postFx;
  const LEVEL: Record<string, string> = { low: t('Low'), medium: t('Medium'), high: t('High'), ultra: t('Ultra') };
  const autosaveOptions = AUTOSAVE.some((o) => o.sec === s.autosaveSec) ? AUTOSAVE : [...AUTOSAVE, { sec: s.autosaveSec, label: t('Every {n} seconds', { n: s.autosaveSec }) }];
  return (
    <div class="gx-settings">
      <div class="gx-setting">
        <span class="gx-setting__text"><span>{t('Language')}</span><small>{t('Language of the game.')}</small></span>
        <div class="gx-seg" role="group" aria-label={t('Language')}>
          <button type="button" data-lang="en" aria-pressed={lang.value === 'en'} onClick={() => setLang('en')}>English</button>
          <button type="button" data-lang="nl" aria-pressed={lang.value === 'nl'} onClick={() => setLang('nl')}>Nederlands</button>
        </div>
      </div>
      <div class="gx-setting">
        <span class="gx-setting__text">
          <span>{t('Graphics quality')}</span>
          <small>{t('Surface detail, sampling, resolution, bloom and star glare of the 3D view.')}</small>
          <small class="gx-quality-info" data-level={info.level} data-bloom={fx.bloom ? '1' : '0'} data-glare={fx.glare ? '1' : '0'}>
            {t('In use: {level} · {tone} tone mapping · bloom {bloom} · glare {glare}', { level: LEVEL[info.level] ?? info.level, tone: fx.toneMapping === 'agx' ? 'AgX' : 'ACES', bloom: fx.bloom ? t('on') : t('off'), glare: fx.glare ? t('on') : t('off') })}
            {info.reason ? ` — ${info.reason}` : ''}
          </small>
        </span>
        <div class="gx-seg" role="group" aria-label={t('Graphics quality')}>
          {QUALITY.map((q) => (
            <button key={q.id} type="button" aria-pressed={s.quality === q.id} onClick={() => app.updateSettings({ quality: q.id })}>{t(q.label)}</button>
          ))}
        </div>
      </div>
      <div class="gx-setting">
        <span class="gx-setting__text">
          <span>{t('Tone mapping')}</span>
          <small>{t('How bright light is compressed for the screen: ACES is filmic and punchy, AgX keeps colours truer in bright stars and city lights.')}</small>
        </span>
        <div class="gx-seg" role="group" aria-label={t('Tone mapping')}>
          {(['aces', 'agx'] as const).map((tm) => (
            <button key={tm} type="button" aria-pressed={(s.toneMapping ?? 'aces') === tm} data-tone={tm} onClick={() => app.updateSettings({ toneMapping: tm })}>{tm === 'aces' ? 'ACES' : 'AgX'}</button>
          ))}
        </div>
      </div>
      <Toggle checked={s.pauseOnMajorEvent} onChange={(v) => app.updateSettings({ pauseOnMajorEvent: v })} label={t('Pause on major events')} hint={t('Stop time while a major discovery is presented.')} />
      <Toggle checked={s.showLabels} onChange={(v) => app.updateSettings({ showLabels: v })} label={t('Body labels')} hint={t('Names of worlds and stars in the 3D view.')} />
      <label class="gx-setting">
        <span class="gx-setting__text"><span>{t('Autosave')}</span><small>{t('Also saves when the window is hidden or closed.')}</small></span>
        <select class="gx-select gx-setting__select" aria-label={t('Autosave interval')} value={String(s.autosaveSec)} onChange={(e) => app.updateSettings({ autosaveSec: Number((e.currentTarget as HTMLSelectElement).value) })}>
          {autosaveOptions.map((o) => <option key={o.sec} value={String(o.sec)}>{t(o.label)}</option>)}
        </select>
      </label>
      <label class="gx-setting">
        <span class="gx-setting__text"><span>{t('Interface scale')}</span><small>{Math.round(s.uiScale * 100)}%</small></span>
        <input
          class="gx-range gx-setting__select"
          type="range"
          min="0.85"
          max="1.3"
          step="0.05"
          aria-label={t('Interface scale')}
          value={s.uiScale}
          onInput={(e) => app.updateSettings({ uiScale: Number((e.currentTarget as HTMLInputElement).value) })}
        />
      </label>
    </div>
  );
}
