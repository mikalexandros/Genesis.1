// Packs the production build (dist/) into one self-contained HTML file that runs when opened
// straight from disk (file://), where browsers refuse to load separate scripts and assets.
//
//   npm run build && node tools/singlefile.mjs   ->  dist-single/GENESIS.html
//
// Script and stylesheet are inlined (fonts as data URIs); every other file in dist/ (Earth maps,
// world data, 3D models) is embedded as base64 and served to the game by a small fetch() shim.
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const DIST = 'dist';
const OUT_DIR = 'dist-single';
const OUT = join(OUT_DIR, 'GENESIS.html');

const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.json': 'application/json', '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream',
  '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain',
};
const mimeOf = (f) => MIME[extname(f).toLowerCase()] ?? 'application/octet-stream';

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

let html = readFileSync(join(DIST, 'index.html'), 'utf8');
const scriptSrc = html.match(/<script type="module"[^>]*src="\.\/([^"]+)"[^>]*><\/script>/);
const cssHref = html.match(/<link rel="stylesheet"[^>]*href="\.\/([^"]+)"[^>]*>/);
if (!scriptSrc || !cssHref) throw new Error('dist/index.html: script or stylesheet tag not found');

// Stylesheet with its fonts inlined.
const cssDir = join(DIST, cssHref[1], '..');
const css = readFileSync(join(DIST, cssHref[1]), 'utf8').replace(/url\(\.\/([^)]+)\)/g, (_, f) => {
  const data = readFileSync(join(cssDir, f)).toString('base64');
  return `url(data:${mimeOf(f)};base64,${data})`;
});

// Every other file: embedded, keyed by its path relative to the page.
const skip = new Set([join(DIST, 'index.html'), join(DIST, scriptSrc[1]), join(DIST, cssHref[1])]);
const files = {};
for (const p of walk(DIST)) {
  if (skip.has(p) || p.endsWith('.woff2')) continue;
  files[relative(DIST, p).split('\\').join('/')] = [mimeOf(p), readFileSync(p).toString('base64')];
}

// fetch() shim: URLs under the page's folder are answered from the embedded files.
const shim = `
(() => {
  const files = ${JSON.stringify(files)};
  const base = new URL('./', location.href).href;
  const realFetch = globalThis.fetch.bind(globalThis);
  const cache = new Map();
  const blobOf = (key) => {
    let b = cache.get(key);
    if (!b) {
      const [type, b64] = files[key];
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      b = new Blob([bytes], { type });
      cache.set(key, b);
    }
    return b;
  };
  const keyOf = (input) => {
    try {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href);
      if (!url.href.startsWith(base)) return null;
      const key = decodeURIComponent(url.href.slice(base.length).split(/[?#]/)[0]);
      return key in files ? key : null;
    } catch { return null; }
  };
  globalThis.fetch = (input, init) => {
    const key = keyOf(input);
    if (key === null) return realFetch(input, init);
    const blob = blobOf(key);
    return Promise.resolve(new Response(blob, { status: 200, headers: { 'Content-Type': blob.type, 'Content-Length': String(blob.size) } }));
  };
  // <img> fallback path (browsers without createImageBitmap): point it at a blob URL.
  const desc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    configurable: true,
    get() { return desc.get.call(this); },
    set(v) {
      const key = keyOf(String(v));
      desc.set.call(this, key === null ? v : URL.createObjectURL(blobOf(key)));
    },
  });
})();
`;

const js = readFileSync(join(DIST, scriptSrc[1]), 'utf8');
const safe = (s) => s.replace(/<\/script/gi, '<\\/script');

html = html
  .replace(scriptSrc[0], () => '')
  .replace(cssHref[0], () => `<style>${css}</style>`)
  .replace('</body>', () => `<script>${safe(shim)}</script>\n<script type="module">${safe(js)}</script>\n</body>`);

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT, html);
console.log(`${OUT}: ${(Buffer.byteLength(html) / 1e6).toFixed(1)} MB, ${Object.keys(files).length} embedded files`);
