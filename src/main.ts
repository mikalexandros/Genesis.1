import { GameApp } from '@/app/GameApp';
import { createRenderer } from '@/render';
import { mountUI } from '@/ui';

function fatal(message: string): void {
  const el = document.createElement('div');
  el.setAttribute('role', 'alert');
  el.style.cssText =
    'position:fixed;inset:0;display:grid;place-items:center;padding:32px;background:#03040a;color:#dfe7ff;' +
    'font:16px/1.6 system-ui,sans-serif;text-align:center;z-index:9999';
  const box = document.createElement('div');
  box.style.maxWidth = '520px';
  const h = document.createElement('h1');
  h.textContent = 'GENESIS could not start';
  h.style.cssText = 'font-size:20px;letter-spacing:.2em;text-transform:uppercase;margin:0 0 12px';
  const p = document.createElement('p');
  p.textContent = message;
  p.style.cssText = 'margin:0;opacity:.8';
  box.append(h, p);
  el.append(box);
  document.body.append(el);
}

function boot(): void {
  const canvas = document.getElementById('view') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui');
  if (!canvas || !uiRoot) {
    fatal('The page is missing its root elements.');
    return;
  }
  try {
    const app = new GameApp(canvas, createRenderer);
    mountUI(uiRoot, app);
    app.start();
    // Handle for automated tests and debugging.
    (window as unknown as { __genesis: GameApp }).__genesis = app;
  } catch (err) {
    console.error(err);
    const msg = (err as Error)?.message ?? String(err);
    fatal(
      /webgl/i.test(msg)
        ? 'This game needs WebGL 2. Please use a recent desktop browser with hardware acceleration enabled.'
        : `Unexpected error during start-up: ${msg}`,
    );
  }
}

boot();
