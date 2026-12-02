import { GameApp } from '@/app/GameApp';
import { WebGLUnavailableError, createRenderer, noteGpuReset } from '@/render';
import { mountUI } from '@/ui';
import { resetStoredQuality } from '@/app/settings';

interface FatalInfo {
  title: string;
  message: string;
  /** Things the player can try, in order. */
  steps?: string[];
  /** Technical detail, shown small so it can be reported. */
  detail?: string;
}

const GPU_KEY = 'genesis.gpu.v1';

/** Remember the graphics chip GENESIS last ran on, so a later failure screen can name it (useful in bug reports). */
function rememberGpu(canvas: HTMLCanvasElement): void {
  try {
    const gl = canvas.getContext('webgl2');
    if (!gl) return;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
    if (name) localStorage.setItem(GPU_KEY, name.slice(0, 200));
  } catch { /* no storage or no context: nothing to remember */ }
}

function knownGpu(): string | null {
  try {
    return localStorage.getItem(GPU_KEY);
  } catch {
    return null;
  }
}

function fatal(info: FatalInfo): void {
  const gpu = knownGpu();
  if (gpu) info = { ...info, detail: `${info.detail ?? ''}${info.detail ? ' · ' : ''}GPU: ${gpu}` };
  const el = document.createElement('div');
  el.setAttribute('role', 'alert');
  el.style.cssText =
    'position:fixed;inset:0;display:grid;place-items:center;padding:32px;background:#03040a;color:#dfe7ff;' +
    'font:16px/1.6 system-ui,sans-serif;text-align:center;z-index:9999;overflow:auto';
  const box = document.createElement('div');
  box.style.maxWidth = '560px';
  const h = document.createElement('h1');
  h.textContent = info.title;
  h.style.cssText = 'font-size:20px;letter-spacing:.2em;text-transform:uppercase;margin:0 0 12px';
  const p = document.createElement('p');
  p.textContent = info.message;
  p.style.cssText = 'margin:0;opacity:.85';
  box.append(h, p);
  if (info.steps?.length) {
    const ol = document.createElement('ol');
    ol.style.cssText = 'text-align:left;margin:20px auto 0;padding-left:22px;opacity:.8;font-size:15px';
    for (const s of info.steps) {
      const li = document.createElement('li');
      li.textContent = s;
      li.style.margin = '6px 0';
      ol.append(li);
    }
    box.append(ol);
  }
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = 'Try again';
  retry.style.cssText =
    'margin-top:24px;padding:10px 22px;border-radius:8px;border:1px solid #3a4a7a;background:#111a33;color:#dfe7ff;' +
    'font:inherit;letter-spacing:.08em;cursor:pointer';
  retry.addEventListener('click', () => location.reload());
  box.append(retry);
  if (info.detail) {
    const d = document.createElement('p');
    d.textContent = info.detail;
    d.style.cssText = 'margin:20px 0 0;font:12px/1.5 ui-monospace,monospace;opacity:.5;word-break:break-word';
    box.append(d);
  }
  el.append(box);
  document.body.append(el);
}

/** Player-facing explanation for a failed start-up. */
function explain(err: unknown): FatalInfo {
  if (err instanceof WebGLUnavailableError) {
    // A block follows a GPU reset: once 3D works again, start at the lightest level.
    if (err.reason === 'blocked') {
      noteGpuReset();
      resetStoredQuality();
    }
    const detail = `WebGL 2 ${err.reason}${err.detail ? ` — ${err.detail}` : ''}`;
    if (err.reason === 'unsupported') {
      return {
        title: 'GENESIS could not start',
        message: 'This browser does not support WebGL 2, which the game needs for its 3D graphics.',
        steps: ['Update your browser, or use a recent version of Chrome, Edge or Firefox.'],
        detail,
      };
    }
    const message = {
      blocked:
        'Your browser has blocked 3D graphics (WebGL) for this page. Browsers do this after the graphics driver crashed or reset, and keep it blocked until the browser is restarted.',
      'webgl2-only':
        'Your browser can show basic 3D graphics, but refused WebGL 2 on this computer. Its graphics driver is probably too old or on the browser\'s blocklist for WebGL 2.',
      disabled:
        'Your browser could not create any 3D (WebGL) context. Hardware acceleration may be switched off, or the browser blocked WebGL after a graphics crash.',
    }[err.reason];
    const restart = 'Close the browser completely (all windows) and open it again. GENESIS then starts at low graphics quality, to keep the load on the graphics card small.';
    const hybrid = 'On a laptop with two graphics chips: Windows Settings → System → Display → Graphics, pick the browser and choose "High performance", then restart the browser.';
    const accel = 'Make sure hardware acceleration is on: in Chrome or Edge, Settings → System → "Use graphics acceleration when available", then restart the browser.';
    const drivers = 'Update your graphics drivers, or try another browser.';
    const gpuPage = 'In Chrome or Edge, open chrome://gpu (edge://gpu) and check that WebGL2 says "Hardware accelerated".';
    return {
      title: 'GENESIS could not start',
      message,
      steps: err.reason === 'webgl2-only' ? [drivers, gpuPage, restart] : err.reason === 'blocked' ? [restart, hybrid, drivers, gpuPage] : [restart, accel, hybrid, drivers, gpuPage],
      detail,
    };
  }
  const msg = (err as Error)?.message ?? String(err);
  return {
    title: 'GENESIS could not start',
    message: 'An unexpected error stopped the game during start-up.',
    steps: ['Reload the page.', 'If it keeps happening, report the error below.'],
    detail: msg,
  };
}

/** How long a lost WebGL context may stay lost before the player is told (the browser usually restores it within a second or two). */
const CONTEXT_RESTORE_WAIT_MS = 4000;

/**
 * When the graphics driver resets, the browser takes the 3D canvas away (Chrome shows a sad-face icon on it) and may never
 * give it back. The engine pauses drawing meanwhile; if the context does not come back, explain it instead of leaving the
 * player on a broken, blank screen. Reloading starts at low quality (the reset was noted).
 */
function watchContextLoss(canvas: HTMLCanvasElement): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let shown = false;
  canvas.addEventListener('webglcontextlost', () => {
    resetStoredQuality();
    if (timer !== null || shown) return;
    timer = setTimeout(() => {
      timer = null;
      shown = true;
      fatal({
        title: 'The 3D graphics stopped',
        message:
          'Your graphics driver was reset and the browser took 3D graphics (WebGL) away from this page. Your progress up to the last autosave is kept.',
        steps: [
          'Click "Try again" below. GENESIS then starts at low graphics quality, to keep the load on the graphics card small.',
          'If the screen stays blank or this message comes back: close the browser completely (all windows), open it again and reopen the game.',
          'On a laptop with two graphics chips: Windows Settings → System → Display → Graphics, pick the browser and choose "High performance", then restart the browser.',
          'Update your graphics drivers, or try another browser.',
        ],
        detail: 'WebGL context lost and not restored',
      });
    }, CONTEXT_RESTORE_WAIT_MS);
  });
  canvas.addEventListener('webglcontextrestored', () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  });
}

function boot(): void {
  const canvas = document.getElementById('view') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui');
  if (!canvas || !uiRoot) {
    fatal({ title: 'GENESIS could not start', message: 'The page is missing its root elements.' });
    return;
  }
  watchContextLoss(canvas);
  try {
    const app = new GameApp(canvas, createRenderer);
    rememberGpu(canvas);
    mountUI(uiRoot, app);
    app.start();
    // Handle for automated tests and debugging.
    (window as unknown as { __genesis: GameApp }).__genesis = app;
  } catch (err) {
    console.error(err);
    fatal(explain(err));
  }
}

boot();
