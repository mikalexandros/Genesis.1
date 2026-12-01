/** Interface harness: the real GameApp and UI over a stand-in 2D renderer (no WebGL needed). */
import { GameApp } from '@/app/GameApp';
import { mountUI } from '@/ui';
import { makeNullRenderer } from './nullRenderer';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const root = document.getElementById('ui') as HTMLElement;
const app = new GameApp(canvas, makeNullRenderer);
const unmount = mountUI(root, app);
app.start();
Object.assign(window as unknown as Record<string, unknown>, { __genesis: app, __unmountUI: unmount });
