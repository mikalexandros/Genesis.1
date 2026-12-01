/**
 * Phase 8 model gallery: every Blender asset (public/models, MODEL_ASSETS) drawn with the in-game model shader
 * (src/render/assets/modelBatch.ts) under a star and planet shine, in a grid. For looking at the assets as the game
 * shades them (tools/render-engine/models.cjs captures it).
 *
 * URL: ?logdepth=1 (as the game renderer)  ?yaw=<rad>  ?pitch=<rad>  ?only=<id,id>
 * window.__models = { ready, status }
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { MODEL_ASSETS, type ModelAssetId } from '@/render/assets/registry';
import { getModelData, modelStatus } from '@/render/assets/loader';
import { ModelBatch, createModelLighting } from '@/render/assets/modelBatch';
import type { RenderContext } from '@/render/internal';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('view') as HTMLCanvasElement;
const labels = document.getElementById('labels') as HTMLDivElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: params.get('logdepth') === '1' });
renderer.setPixelRatio(1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const ctx: RenderContext = { renderer, quality: 'high', assetBase: import.meta.env.BASE_URL };
const only = params.get('only')?.split(',') ?? null;
const ids = (Object.keys(MODEL_ASSETS) as ModelAssetId[]).filter((id) => !only || only.includes(id));
const cols = Math.min(4, ids.length);
const rows = Math.ceil(ids.length / cols);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x020306);
const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
// Planet frame: planet radius 1 at the origin; the models sit on a shell above it (shadow + planet shine).
const light = createModelLighting();
light.uEnv.value.set(1, 0, 0.35, 0.6);
light.uFill.value.set(0.05, 0.07, 0.11, 0.004);
light.uSunColor.value.set(1.7, 1.65, 1.58);
const sunDir = new THREE.Vector3(-0.55, 0.55, 0.62).normalize();
light.uSunDir.value.copy(sunDir);
const H = 3; // shell radius: the grid is laid out on the plane y = H (local frame below)
const yaw = Number(params.get('yaw') ?? 0.65);
const pitch = Number(params.get('pitch') ?? 0.35);
const batches = new Map<ModelAssetId, ModelBatch>();
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new OutputPass());
const m = new THREE.Matrix4();
const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
const cellPos = (i: number): THREE.Vector3 => new THREE.Vector3(((i % cols) - (cols - 1) / 2) * 1.4, H + (((rows - 1) / 2) - Math.floor(i / cols)) * 1.2, 0);

function resize(): void {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
resize();
addEventListener('resize', resize);
camera.position.set(0, H, 0.92 * Math.max(cols * 1.4 / camera.aspect, rows * 1.2) / (2 * Math.tan((camera.fov * Math.PI) / 360)) + 0.8);
camera.lookAt(0, H, 0);
light.uCamPos.value.copy(camera.position);

let t = 0;
function frame(): void {
  t += 1 / 30;
  light.uEnv.value.y = t;
  let ready = 0;
  ids.forEach((id, i) => {
    let b = batches.get(id);
    if (!b) {
      const d = getModelData(ctx, id);
      if (!d) return;
      b = new ModelBatch(renderer, d, 1, light);
      scene.add(b.mesh);
      batches.set(id, b);
      const el = document.createElement('div');
      el.textContent = id;
      labels.appendChild(el);
      const p = cellPos(i).add(new THREE.Vector3(-0.55, 0.52, 0)).project(camera);
      el.style.left = `${((p.x + 1) / 2) * innerWidth}px`;
      el.style.top = `${((1 - p.y) / 2) * innerHeight}px`;
    }
    ready++;
    b.setSpin(t * 0.25);
    m.compose(cellPos(i), q, new THREE.Vector3(1, 1, 1));
    b.set(0, m, 1, i * 0.37);
    b.commit(1);
  });
  composer.render();
  (window as unknown as { __models: unknown }).__models = { ready: ready === ids.length, status: Object.fromEntries(ids.map((id) => [id, modelStatus(ctx, id)])) };
  requestAnimationFrame(frame);
}
frame();
