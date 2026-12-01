/**
 * WebGL 2 context creation with fallbacks and a diagnosis when it fails.
 *
 * Browsers refuse a context for reasons the player can fix (hardware acceleration switched off,
 * 3D blocked for the site after GPU crashes until the browser restarts, a blocklisted driver), and
 * some refuse only one set of attributes (a 'high-performance' request on a hybrid-GPU laptop). So
 * the context is requested several ways before giving up, and the failure names what was seen.
 */

/** Thrown when no WebGL 2 context can be created. `reason` selects the player-facing text. */
export class WebGLUnavailableError extends Error {
  readonly reason: WebGLFailureReason;
  /** Browser-supplied detail (webglcontextcreationerror statusMessage), if any. */
  readonly detail: string;

  constructor(reason: WebGLFailureReason, detail: string) {
    super(`WebGL 2 unavailable (${reason})${detail ? `: ${detail}` : ''}`);
    this.name = 'WebGLUnavailableError';
    this.reason = reason;
    this.detail = detail;
  }
}

/**
 * - `unsupported`: the browser has no WebGL 2 at all (very old browser).
 * - `blocked`: the browser said it blocked 3D for this page (after GPU crashes / context losses),
 *   or handed out a context that was already lost: the GPU process is unhealthy.
 * - `webgl2-only`: WebGL 1 works but WebGL 2 was refused — the GPU or driver is blocklisted for
 *   (or cannot run) WebGL 2.
 * - `disabled`: no WebGL context of any kind — hardware acceleration is off, WebGL is disabled,
 *   or the browser blocked 3D without saying so.
 */
export type WebGLFailureReason = 'unsupported' | 'blocked' | 'webgl2-only' | 'disabled';

export interface ContextAttributes {
  alpha: boolean;
  antialias: boolean;
  depth: boolean;
  stencil: boolean;
}

const POWER: WebGLPowerPreference[] = ['high-performance', 'default', 'low-power'];

/** Status messages browsers use when 3D is blocked for the page (Chrome, Firefox). */
const BLOCKED_RE = /block|context loss|lost|crash/i;

/** Creates a WebGL 2 context on `canvas`, trying each power preference in turn. */
export function createWebGL2Context(canvas: HTMLCanvasElement, attrs: ContextAttributes): WebGL2RenderingContext {
  if (typeof WebGL2RenderingContext === 'undefined') throw new WebGLUnavailableError('unsupported', '');
  const messages: string[] = [];
  const note = (m: string | undefined): void => {
    if (m && !messages.includes(m)) messages.push(m);
  };
  const onError = (e: Event): void => note((e as WebGLContextEvent).statusMessage);
  let lostOnCreation = false;
  canvas.addEventListener('webglcontextcreationerror', onError);
  try {
    for (const powerPreference of POWER) {
      let gl: WebGL2RenderingContext | null = null;
      try {
        gl = canvas.getContext('webgl2', { ...attrs, powerPreference, failIfMajorPerformanceCaveat: false });
      } catch (err) {
        note((err as Error)?.message ?? String(err));
      }
      if (!gl) continue;
      if (!gl.isContextLost()) return gl;
      // Once a context exists the canvas is bound to it: later calls return the same lost object,
      // so other power preferences cannot be tried.
      lostOnCreation = true;
      note('context was lost on creation');
      break;
    }
  } finally {
    canvas.removeEventListener('webglcontextcreationerror', onError);
  }
  const detail = messages.join(' · ');
  if (lostOnCreation || BLOCKED_RE.test(detail)) throw new WebGLUnavailableError('blocked', detail);
  throw new WebGLUnavailableError(webgl1Works() ? 'webgl2-only' : 'disabled', detail);
}

/** Probes WebGL 1 on a throwaway canvas (the game canvas must not get a WebGL 1 context bound). */
function webgl1Works(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl') ?? c.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}
