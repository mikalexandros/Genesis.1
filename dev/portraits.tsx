/** Portrait gallery: every body plan with varied portrait parameters (dev/portraits.html). */
import { render } from 'preact';
import type { BodyPlan, SpeciesPortrait } from '@/sim/types';
import { SpeciesPortraitSvg } from '@/ui/life/Portrait';
import '@/ui/styles/tokens.css';
import '@/ui/styles/life.css';

const PLANS: BodyPlan[] = ['bilateral-biped', 'bilateral-quadruped', 'hexapod', 'radial', 'cephalopod', 'serpentine', 'colonial', 'floater', 'sessile-network'];
const COVER: SpeciesPortrait['covering'][] = ['skin', 'scales', 'fur', 'feathers', 'shell', 'gel', 'crystal'];
const PAT: SpeciesPortrait['pattern'][] = ['plain', 'striped', 'spotted', 'mottled', 'bioluminescent'];
const items: { plan: BodyPlan; p: SpeciesPortrait }[] = [];
let k = 0;
for (const plan of PLANS) {
  for (let v = 0; v < 2; v++, k++) {
    items.push({ plan, p: {
      seed: 1000 + k * 7919, symmetry: plan === 'radial' ? 'radial' : 'bilateral', segments: 1 + (k * 3) % 8, limbs: [2, 4, 6, 0, 8][k % 5], manipulators: [2, 4, 0, 6][k % 4],
      eyes: [2, 1, 4, 0, 3, 6][k % 6], covering: COVER[k % COVER.length], pattern: PAT[(k * 2) % PAT.length], hue: (k * 47) % 360, saturation: 0.35 + (k % 4) * 0.15,
      lightness: 0.35 + (k % 3) * 0.12, elongation: (k % 5) / 4, headSize: ((k * 3) % 5) / 4,
    } });
  }
}
render(
  <>{items.map(({ plan, p }) => <figure key={p.seed}><SpeciesPortraitSvg portrait={p} bodyPlan={plan} size={150} title={plan} /><figcaption>{plan} · {p.covering} · {p.pattern}</figcaption></figure>)}</>,
  document.getElementById('g')!,
);
