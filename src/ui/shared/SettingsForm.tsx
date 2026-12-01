/** Settings that exist in src/app/settings.ts and have a real effect in this build. */
import type { QualityPreference } from '@/render/api';
import { useApp } from '../ctx';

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
  const LEVEL: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra' };
  const autosaveOptions = AUTOSAVE.some((o) => o.sec === s.autosaveSec) ? AUTOSAVE : [...AUTOSAVE, { sec: s.autosaveSec, label: `Every ${s.autosaveSec} seconds` }];
  return (
    <div class="gx-settings">
      <div class="gx-setting">
        <span class="gx-setting__text">
          <span>Graphics quality</span>
          <small>Surface detail, sampling, resolution, bloom and star glare of the 3D view.</small>
          <small class="gx-quality-info" data-level={info.level} data-bloom={fx.bloom ? '1' : '0'} data-glare={fx.glare ? '1' : '0'}>
            In use: {LEVEL[info.level] ?? info.level} · {fx.toneMapping === 'agx' ? 'AgX' : 'ACES'} tone mapping · bloom {fx.bloom ? 'on' : 'off'} · glare {fx.glare ? 'on' : 'off'}
            {info.reason ? ` — ${info.reason}` : ''}
          </small>
        </span>
        <div class="gx-seg" role="group" aria-label="Graphics quality">
          {QUALITY.map((q) => (
            <button key={q.id} type="button" aria-pressed={s.quality === q.id} onClick={() => app.updateSettings({ quality: q.id })}>{q.label}</button>
          ))}
        </div>
      </div>
      <div class="gx-setting">
        <span class="gx-setting__text">
          <span>Tone mapping</span>
          <small>How bright light is compressed for the screen: ACES is filmic and punchy, AgX keeps colours truer in bright stars and city lights.</small>
        </span>
        <div class="gx-seg" role="group" aria-label="Tone mapping">
          {(['aces', 'agx'] as const).map((t) => (
            <button key={t} type="button" aria-pressed={(s.toneMapping ?? 'aces') === t} data-tone={t} onClick={() => app.updateSettings({ toneMapping: t })}>{t === 'aces' ? 'ACES' : 'AgX'}</button>
          ))}
        </div>
      </div>
      <Toggle checked={s.pauseOnMajorEvent} onChange={(v) => app.updateSettings({ pauseOnMajorEvent: v })} label="Pause on major events" hint="Stop time while a major discovery is presented." />
      <Toggle checked={s.showLabels} onChange={(v) => app.updateSettings({ showLabels: v })} label="Body labels" hint="Names of worlds and stars in the 3D view." />
      <label class="gx-setting">
        <span class="gx-setting__text"><span>Autosave</span><small>Also saves when the window is hidden or closed.</small></span>
        <select class="gx-select gx-setting__select" aria-label="Autosave interval" value={String(s.autosaveSec)} onChange={(e) => app.updateSettings({ autosaveSec: Number((e.currentTarget as HTMLSelectElement).value) })}>
          {autosaveOptions.map((o) => <option key={o.sec} value={String(o.sec)}>{o.label}</option>)}
        </select>
      </label>
      <label class="gx-setting">
        <span class="gx-setting__text"><span>Interface scale</span><small>{Math.round(s.uiScale * 100)}%</small></span>
        <input
          class="gx-range gx-setting__select"
          type="range"
          min="0.85"
          max="1.3"
          step="0.05"
          aria-label="Interface scale"
          value={s.uiScale}
          onInput={(e) => app.updateSettings({ uiScale: Number((e.currentTarget as HTMLInputElement).value) })}
        />
      </label>
    </div>
  );
}
