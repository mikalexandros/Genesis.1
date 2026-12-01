#!/usr/bin/env node
/**
 * Packs the production build (dist/) into ONE self-contained HTML file: dist-file/GENESIS.html.
 *
 * Browsers refuse to load module scripts, fonts and fetched files from disk when a page is opened by
 * double-click (file://). The single file avoids all of that: the script, styles and fonts are inlined,
 * and the game's data files (Earth maps, country borders, 3D models) are embedded and served to the
 * game's own fetch() calls from memory. The file can be copied anywhere and opened offline.
 *
 * Usage: npm run build:file   (runs `vite build` first)
 */
import { readFileSync, readdirSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dist = join(root, 'dist');
const outDir = join(root, 'dist-file');

const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.json': 'application/json',
  '.glb': 'model/gltf-binary', '.woff2': 'font/woff2', '.webp': 'image/webp',
};

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

let html = readFileSync(join(dist, 'index.html'), 'utf8');

// 1. Styles, with their fonts as data URLs.
html = html.replace(/<link rel="stylesheet"[^>]*href="\.\/(assets\/[^"]+\.css)"[^>]*>/g, (_, href) => {
  const cssDir = dirname(join(dist, href));
  const css = readFileSync(join(dist, href), 'utf8').replace(/url\(\.\/([^)]+)\)/g, (m, file) => {
    const p = join(cssDir, file);
    const mime = MIME[extname(p)];
    return mime ? `url(data:${mime};base64,${readFileSync(p).toString('base64')})` : m;
  });
  return `<style>${css}</style>`;
});

// 2. Data files the game fetches at run time (everything in dist/ that is not the page, script, style or a font).
const files = {};
for (const p of walk(dist)) {
  const rel = relative(dist, p).split('\\').join('/');
  const ext = extname(p);
  if (rel === 'index.html' || ['.js', '.css', '.woff2'].includes(ext) || rel.endsWith('.gitkeep')) continue;
  files[rel] = [MIME[ext] ?? 'application/octet-stream', readFileSync(p).toString('base64')];
}

const shim = `<script>
(() => {
  // GENESIS single-file build: serve the embedded data files to fetch().
  const FILES = ${JSON.stringify(files)};
  const realFetch = window.fetch.bind(window);
  const rel = (url) => {
    try {
      const u = new URL(url, document.baseURI);
      const base = new URL('./', document.baseURI).href;
      return u.href.startsWith(base) ? decodeURIComponent(u.href.slice(base.length).split(/[?#]/)[0]) : null;
    } catch { return null; }
  };
  const cache = new Map();
  const bytes = (key) => {
    let b = cache.get(key);
    if (!b) {
      const s = atob(FILES[key][1]);
      b = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
      cache.set(key, b);
    }
    return b;
  };
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const key = rel(url);
    if (key && FILES[key]) {
      return Promise.resolve(new Response(bytes(key), { status: 200, headers: { 'Content-Type': FILES[key][0] } }));
    }
    return realFetch(input, init);
  };
  // <img> fallback path (browsers without createImageBitmap): hand out blob URLs for embedded images.
  const srcDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  const blobs = new Map();
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    configurable: true, enumerable: srcDesc.enumerable,
    get() { return srcDesc.get.call(this); },
    set(v) {
      const key = typeof v === 'string' && !v.startsWith('data:') && !v.startsWith('blob:') ? rel(v) : null;
      if (key && FILES[key]) {
        let b = blobs.get(key);
        if (!b) { b = URL.createObjectURL(new Blob([bytes(key)], { type: FILES[key][0] })); blobs.set(key, b); }
        v = b;
      }
      srcDesc.set.call(this, v);
    },
  });
})();
</script>`;

// 3. The game script itself, inline (a module script inside the page needs no file access).
html = html.replace(/<script type="module"[^>]*src="\.\/(assets\/[^"]+\.js)"[^>]*><\/script>/, (_, src) => {
  const js = readFileSync(join(dist, src), 'utf8').replace(/<\/script/gi, '<\\/script');
  return `${shim}\n<script type="module">${js}</script>`;
});

if (/src="\.\/assets|href="\.\/assets/.test(html)) throw new Error('single-file build: an asset reference was left un-inlined');

mkdirSync(outDir, { recursive: true });
const out = join(outDir, 'GENESIS.html');
writeFileSync(out, html);
console.log(`wrote ${relative(root, out)} (${(html.length / 1e6).toFixed(1)} MB, ${Object.keys(files).length} embedded files)`);
