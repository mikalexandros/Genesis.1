/**
 * Packs the production build (dist/) into ONE self-contained HTML file that runs from disk (file://):
 * script, styles and fonts are inlined, and every asset the game fetches (Earth textures, world map,
 * 3D models) is embedded as a data: URL served through a small fetch shim.
 *
 *   npm run build && node tools/package-offline.cjs     →  release/GENESIS.html
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const OUT_DIR = path.join(ROOT, 'release');
const MIME = { '.jpg': 'image/jpeg', '.png': 'image/png', '.json': 'application/json', '.glb': 'model/gltf-binary', '.woff2': 'font/woff2', '.css': 'text/css' };

const dataUrl = (file) => `data:${MIME[path.extname(file)] ?? 'application/octet-stream'};base64,${fs.readFileSync(file).toString('base64')}`;

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

let html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');

// Styles, with fonts inlined.
html = html.replace(/<link rel="stylesheet"[^>]*href="\.\/(assets\/[^"]+\.css)"[^>]*>/, (_, rel) => {
  const cssPath = path.join(DIST, rel);
  const css = fs.readFileSync(cssPath, 'utf8').replace(/url\(\.?\/?([^)"']+\.woff2)\)/g, (m, f) => `url(${dataUrl(path.join(path.dirname(cssPath), f))})`);
  return `<style>${css}</style>`;
});

// Assets the game fetches at run time.
const assets = {};
for (const file of walk(DIST)) {
  const rel = path.relative(DIST, file).split(path.sep).join('/');
  if (/^(assets\/(earth|world)\/|models\/)/.test(rel) && MIME[path.extname(file)]) assets[rel] = dataUrl(file);
}
const shim = `<script>(function(){var A=${JSON.stringify(assets)};var f=window.fetch.bind(window);
function hit(u){try{u=typeof u==='string'?u:(u&&u.url)||String(u);var p=decodeURIComponent(new URL(u,document.baseURI).pathname);for(var k in A){if(p.slice(-k.length-1)==='/'+k)return A[k];}}catch(e){}return null;}
window.fetch=function(i,o){var d=hit(i);return d?f(d):f(i,o);};
var X=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){var d=hit(u);var a=Array.prototype.slice.call(arguments);if(d)a[1]=d;return X.apply(this,a);};
var D=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');Object.defineProperty(HTMLImageElement.prototype,'src',{get:D.get,set:function(v){var d=hit(v);D.set.call(this,d||v);},configurable:true});
})();</script>`;

// The game script, inline (a module script inside the page needs no file access).
html = html.replace(/<script type="module"[^>]*src="\.\/(assets\/[^"]+\.js)"><\/script>/, (_, rel) => {
  const js = fs.readFileSync(path.join(DIST, rel), 'utf8').replace(/<\/script/gi, '<\\/script');
  return `${shim}\n<script type="module">${js}</script>`;
});
if (/src="\.\/assets|href="\.\/assets/.test(html)) throw new Error('Some file was not inlined.');

fs.mkdirSync(OUT_DIR, { recursive: true });
const out = path.join(OUT_DIR, 'GENESIS.html');
fs.writeFileSync(out, html);
console.log(`${out}  ${(fs.statSync(out).size / 1e6).toFixed(1)} MB, ${Object.keys(assets).length} embedded assets`);
