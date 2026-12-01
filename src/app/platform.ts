/**
 * Host-platform helpers. The game runs as a normal web page, inside a desktop shell, or embedded
 * in a sandboxed viewer that blocks page-initiated downloads and offers its own save prompt
 * (`window.claude.use('downloads')`). Everything here degrades to plain browser behaviour.
 */

interface HostDownloads {
  save(req: { filename: string; data: string | Blob }): Promise<{ status: string }>;
}
interface HostClaude {
  use(name: string): Promise<unknown>;
}

export type SaveFileResult = 'saved' | 'declined' | 'unavailable';

let hostDownloads: HostDownloads | null = null;
let probed = false;

/**
 * Ask the host (if any) for its download capability. Call once at start-up: the capability must
 * already be resolved when the player clicks, so the save happens inside their click gesture.
 */
export function probeHost(): void {
  if (probed) return;
  probed = true;
  const claude = (globalThis as { claude?: HostClaude }).claude;
  if (!claude || typeof claude.use !== 'function') return;
  claude.use('downloads').then(
    (ns) => { hostDownloads = (ns as HostDownloads | null) ?? null; },
    () => { hostDownloads = null; },
  );
}

/** True when the page is embedded in a host frame (where plain downloads are blocked). */
export function isEmbedded(): boolean {
  try {
    return globalThis.self !== globalThis.top;
  } catch {
    return true;
  }
}

/** Offer a text file to the player. Call from a click handler. */
export async function saveTextFile(filename: string, text: string, mime = 'application/json'): Promise<SaveFileResult> {
  if (hostDownloads) {
    try {
      await hostDownloads.save({ filename, data: text });
      return 'saved';
    } catch (err) {
      return (err as { code?: string })?.code === 'declined' ? 'declined' : 'unavailable';
    }
  }
  if (isEmbedded()) return 'unavailable';
  try {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return 'saved';
  } catch {
    return 'unavailable';
  }
}

/** Copy text to the clipboard (fallback when a file cannot be offered). Call from a click handler. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
