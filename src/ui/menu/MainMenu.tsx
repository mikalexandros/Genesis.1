/** Main menu over the live backdrop: wordmark, continue, new game (scenario timeline), load, settings. */
import { useEffect, useState } from 'preact/hooks';
import { AUTOSAVE_SLOT } from '@/app/save';
import type { ScenarioDef } from '@/sim/types';
import { useApp } from '../ctx';
import { lang, setLang, t } from '../i18n';
import { Icon } from '../icons';
import { ImportSave, SaveList, SessionOnlyNote } from '../shared/SaveList';
import { SettingsForm } from '../shared/SettingsForm';
import { MultiplayerConnect } from '../multiplayer/Lobby';
import { CoopJoin } from '../empire/Coop';

type View = 'home' | 'new' | 'load' | 'settings' | 'multiplayer' | 'coop';

function Wordmark({ compact }: { compact?: boolean }) {
  return (
    <div class={`gx-wordmark${compact ? ' is-compact' : ''}`}>
      <h1 class="gx-wordmark__title gx-gradtext">GENESIS</h1>
      <div class="gx-wordmark__sub">{t('THE INFINITE UNIVERSE')}</div>
      {!compact && <p class="gx-wordmark__tag">{t('From the beginning of existence to the edge of infinity.')}</p>}
    </div>
  );
}

function ScenarioPicker({ onBack }: { onBack: () => void }) {
  const app = useApp();
  const scenarios = [...app.sim.scenarios].sort((a, b) => a.order - b.order);
  const [selectedId, setSelectedId] = useState<string>(() => (scenarios.find((s) => s.id === 'modern' && s.available) ?? scenarios.find((s) => s.available) ?? scenarios[0]).id);
  const [civName, setCivName] = useState('');
  const [seed, setSeed] = useState('');
  const [mode, setMode] = useState<'empire' | 'classic'>('empire');
  const empire = mode === 'empire';
  const picked: ScenarioDef = scenarios.find((s) => s.id === selectedId) ?? scenarios[0];
  // Empire mode always starts today, on Earth.
  const sel: ScenarioDef = empire ? scenarios.find((s) => s.id === 'modern') ?? picked : picked;

  const start = (): void => {
    if (!sel.available) return;
    app.newGame({ scenarioId: sel.id, civName: civName.trim() || undefined, seed: seed.trim() || undefined, mode });
  };

  return (
    <div class="gx-sheet gx-glass gx-picker" role="dialog" aria-label={t('Choose your beginning')}>
      <header class="gx-sheet__head">
        <button type="button" class="gx-btn is-ghost is-icon" aria-label={t('Back to main menu')} onClick={onBack}><Icon id="back" size={16} /></button>
        <div>
          <span class="gx-label">{t('New game')}</span>
          <h2>{t('Choose your beginning')}</h2>
        </div>
      </header>

      <div class="gx-seg gx-picker__mode" role="group" aria-label={t('Game mode')}>
        <button type="button" aria-pressed={empire} data-mode="empire" onClick={() => setMode('empire')}><Icon id="rocket" size={14} />{t('Empire · simple')}</button>
        <button type="button" aria-pressed={!empire} data-mode="classic" onClick={() => setMode('classic')}><Icon id="globe" size={14} />{t('Classic simulation')}</button>
      </div>

      {empire ? (
        <div class="gx-picker__empire">
          <h3>{t('Build a space empire')}</h3>
          <p class="gx-picker__tagline">{t('Start on Earth today. Grow, discover, conquer.')}</p>
          <ul class="gx-picker__how">
            <li><Icon id="treasury" size={14} /><span><strong>{t('Money')}</strong> {t('buys upgrades: houses, factories, labs, mines and military.')}</span></li>
            <li><Icon id="flask" size={14} /><span><strong>XP</strong> {t('pays for research: space, military or economy — you choose.')}</span></li>
            <li><Icon id="eye" size={14} /><span><strong>{t('Telescopes')}</strong> {t('find planets one by one.')} <strong>{t('Rockets')}</strong> {t('decide which ones you can reach.')}</span></li>
            <li><Icon id="mining" size={14} /><span>{t('Every planet has')} <strong>{t('resources')}</strong> {t('that unlock better rockets and weapons.')}</span></li>
            <li><Icon id="military" size={14} /><span>{t('Build an')} <strong>{t('army')}</strong> {t('to conquer planets held by other factions — and to defend your own.')}</span></li>
          </ul>
        </div>
      ) : (
      <ol class="gx-timeline" aria-label={t('Starting periods in cosmic order')}>
        {scenarios.map((s) => (
          <li key={s.id} class={`gx-timeline__item${s.id === sel.id ? ' is-selected' : ''}${s.available ? '' : ' is-locked'}`}>
            <button type="button" aria-pressed={s.id === sel.id} aria-label={`${s.name}, ${s.startLabel}${s.available ? '' : t(', not yet playable')}`} onClick={() => setSelectedId(s.id)}>
              <span class="gx-timeline__dot" aria-hidden="true">{!s.available && <Icon id="lock" size={11} />}</span>
              <span class="gx-timeline__name">{s.name}</span>
              <span class="gx-timeline__when">{s.startLabel}</span>
            </button>
          </li>
        ))}
      </ol>
      )}

      <div class="gx-picker__detail" key={sel.id}>
        {!empire && <div class="gx-picker__text">
          <div class="gx-picker__meta">
            <span class="gx-label">{sel.startLabel}</span>
            {!sel.available && <span class="gx-tag is-locked"><Icon id="lock" size={11} />{t('Not yet playable')}</span>}
          </div>
          <h3>{sel.name}</h3>
          <p class="gx-picker__tagline">{sel.tagline}</p>
          <p class="gx-muted">{sel.description}</p>
          {!sel.available && sel.unavailableNote && <p class="gx-note"><Icon id="lock" size={15} /><span>{sel.unavailableNote}</span></p>}
        </div>}
        {sel.available && (
          <form class="gx-picker__form" onSubmit={(e) => { e.preventDefault(); start(); }}>
            <label class="gx-field">
              <span class="gx-label">{t('Civilization name · optional')}</span>
              <input class="gx-input" maxLength={40} placeholder={t('Humanity')} value={civName} onInput={(e) => setCivName((e.currentTarget as HTMLInputElement).value)} />
            </label>
            <label class="gx-field">
              <span class="gx-label">{t('Universe seed · optional')}</span>
              <input class="gx-input" maxLength={40} placeholder={t('Default universe')} value={seed} onInput={(e) => setSeed((e.currentTarget as HTMLInputElement).value)} />
            </label>
            <button type="submit" class="gx-btn is-primary gx-picker__start">{empire ? t('Start empire · 2026') : t('Begin · {when}', { when: sel.startLabel })}</button>
          </form>
        )}
      </div>
    </div>
  );
}

export function MainMenu() {
  const app = useApp();
  const [view, setView] = useState<View>('home');
  const saves = app.saveList.value;
  const autosave = saves.find((m) => m.slot === AUTOSAVE_SLOT);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && view !== 'home') { e.preventDefault(); setView('home'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view]);

  return (
    <div class={`gx-menu is-${view}`}>
      <div class="gx-menu__veil" aria-hidden="true" />
      {view === 'home' && (
        <div class="gx-menu__home">
          <Wordmark />
          <nav class="gx-menu__nav" aria-label={t('Main menu')}>
            {autosave && (
              <button type="button" class="gx-menu__item is-primary" onClick={() => app.loadGame(AUTOSAVE_SLOT)}>
                <span>{t('Continue')}</span>
                <small>{autosave.clockText} · {autosave.eraName}</small>
              </button>
            )}
            <button type="button" class="gx-menu__item" onClick={() => setView('new')}><span>{t('New Game')}</span></button>
            <button type="button" class="gx-menu__item" data-menu="coop" onClick={() => setView('coop')}><span>{t('Join with a code')}</span><small>{t('Run a friend’s Earth together')}</small></button>
            <button type="button" class="gx-menu__item" data-menu="multiplayer" onClick={() => setView('multiplayer')}><span>{t('Multiplayer')}</span><small>{t('Host or join a shared universe')}</small></button>
            <button type="button" class="gx-menu__item" onClick={() => setView('load')}><span>{t('Load Game')}</span>{saves.length > 0 && <small>{t('{n} saved', { n: saves.length })}</small>}</button>
            <button type="button" class="gx-menu__item" onClick={() => setView('settings')}><span>{t('Settings')}</span></button>
          </nav>
          <div class="gx-seg gx-menu__lang" role="group" aria-label="Language">
            <button type="button" data-lang="en" aria-pressed={lang.value === 'en'} onClick={() => setLang('en')}>EN</button>
            <button type="button" data-lang="nl" aria-pressed={lang.value === 'nl'} onClick={() => setLang('nl')}>NL</button>
          </div>
          <SessionOnlyNote />
        </div>
      )}
      {view === 'new' && <ScenarioPicker onBack={() => setView('home')} />}
      {view === 'coop' && <CoopJoin onBack={() => setView('home')} />}
      {view === 'multiplayer' && <MultiplayerConnect onBack={() => setView('home')} />}
      {(view === 'load' || view === 'settings') && (
        <div class="gx-sheet gx-glass is-narrow" role="dialog" aria-label={view === 'load' ? t('Load game') : t('Settings')}>
          <header class="gx-sheet__head">
            <button type="button" class="gx-btn is-ghost is-icon" aria-label={t('Back to main menu')} onClick={() => setView('home')}><Icon id="back" size={16} /></button>
            <div>
              <span class="gx-label">GENESIS</span>
              <h2>{view === 'load' ? t('Load game') : t('Settings')}</h2>
            </div>
          </header>
          <div class="gx-sheet__body gx-scroll">
            {view === 'load' ? (
              <>
                <SessionOnlyNote />
                <SaveList inGame={false} />
                <ImportSave />
              </>
            ) : (
              <SettingsForm />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
