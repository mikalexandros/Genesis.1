/**
 * WebGL 2 context creation with fallbacks and a diagnosis when it fails.
 *
 * Browsers refuse a context for reasons the player can fix (hardware acceleration switched off,
 * WebGL blocked after a GPU crash until the browser restarts, a blocklisted driver), and some
 * refuse only one set of attributes (a 'high-performance' request on a hybrid-GPU laptop). So
 * the context is requested several ways before giving up, and the failure names what was seen.
 */

/** Thrown when no WebGL 2 context can be created. `reason` is safe to show to the player. */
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
 * - `blocked`: the browser supports WebGL 2 but refused a context, while WebGL 1 works — almost
 *   always a blocked/blocklisted GPU or WebGL disabled after a GPU crash.
 * - `disabled`: neither WebGL 2 nor WebGL 1 could be created — hardware acceleration is off or
 *   WebGL is disabled entirely.
 */
export type WebGLFailureReason = 'unsupported' | 'blocked' | 'disabled';

export interface ContextAttributes {
  alpha: boolean;
  antialias: boolean;
  depth: boolean;
  stencil: boolean;
}

const POWER: WebGLPowerPreference[] = ['high-performance', 'default', 'low-power'];

/** Creates a WebGL 2 context on `canvas`, trying each power preference in turn. */
export function createWebGL2Context(canvas: HTMLCanvasElement, attrs: ContextAttributes): WebGL2RenderingContext {
  const messages: string[] = [];
  const onError = (e: Event): void => {
    const m = (e as WebGLContextEvent).statusMessage;
    if (m && !messages.includes(m)) messages.push(m);
  };
  canvas.addEventListener('webglcontextcreationerror', onError);
  try {
    if (typeof WebGL2RenderingContext !== 'undefined') {
      for (const powerPreference of POWER) {
        let gl: WebGL2RenderingContext | null = null;
        try {
          gl = canvas.getContext('webgl2', { ...attrs, powerPreference, failIfMajorPerformanceCaveat: false });
        } catch (err) {
          messages.push((err as Error)?.message ?? String(err));
        }
        if (gl && !gl.isContextLost()) return gl;
      }
    }
  } finally {
    canvas.removeEventListener('webglcontextcreationerror', onError);
  }
  const detail = messages.join(' · ');
  if (typeof WebGL2RenderingContext === 'undefined') throw new WebGLUnavailableError('unsupported', detail);
  throw new WebGLUnavailableError(webgl1Works() ? 'blocked' : 'disabled', detail);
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
