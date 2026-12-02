import { describe, expect, it } from 'vitest';
import { EMP_RESEARCH, EMP_BUILDINGS, EMP_ROCKETS, EMP_SUITS, EMP_TELESCOPES, EMP_RESOURCES } from '@/sim/empire';
import { setLang, t, tr, trDate } from '@/ui/i18n';
import { trAir } from '@/ui/i18n/nlEmpire';
import { layoutEmpireTree } from '@/ui/empire/TechTree';

describe('language', () => {
  it('falls back to English and fills placeholders', () => {
    setLang('en');
    expect(t('{n} days', { n: 3 })).toBe('3 days');
    setLang('nl');
    expect(t('{n} days', { n: 3 })).toBe('3 dagen');
    expect(t('Some brand new text')).toBe('Some brand new text');
  });

  it('translates every Empire content name to Dutch', () => {
    setLang('nl');
    const names = [
      ...EMP_RESEARCH.flatMap((r) => [r.name, r.description]),
      ...EMP_BUILDINGS.flatMap((b) => [b.name, b.effect]),
      ...EMP_ROCKETS.flatMap((r) => [r.name, r.reach]),
      ...EMP_TELESCOPES.flatMap((x) => [x.name, x.sees]),
      ...EMP_SUITS.flatMap((x) => [x.name, x.protects]),
      ...EMP_RESOURCES.flatMap((r) => [r.name, r.use]),
    ];
    const missing = names.filter((n) => tr(n) === n && !['Helium-3', 'Upgrades'].includes(n));
    expect(missing).toEqual([]);
  });

  it('translates simulation messages with names and numbers', () => {
    setLang('nl');
    expect(tr('Research complete: Mk II heavy rocket')).toBe('Onderzoek klaar: Mk II zware raket');
    expect(tr('Discovered: Mercury')).toBe('Ontdekt: Mercurius');
    expect(tr('Desert world, 0.52 AU. Iron-rich red desert with frozen water under the surface.')).toBe('Woestijnwereld, 0,52 AE. IJzerrijke rode woestijn met bevroren water onder de grond.');
    expect(tr('Resources: Metals 2/day, Water ice 1.5/day.')).toBe('Grondstoffen: Metalen 2/dag, Waterijs 1,5/dag.');
    expect(tr('Needs 120 XP (you have 40).')).toBe('Kost 120 XP (je hebt er 40).');
    expect(tr('Missing resources: 20 Metals, 5 Water ice.')).toBe('Grondstoffen tekort: 20 Metalen, 5 Waterijs.');
    expect(trDate('14 Mar 2027')).toBe('14 mrt 2027');
    expect(tr('Too dangerous: freezing cold (-63 °C), air far too thin to breathe. Needs Heated suits and habitats (research “Heated suits and habitats”).'))
      .toBe('Te gevaarlijk: ijskoud (-63 °C), lucht veel te dun om te ademen. Verwarmde pakken en woningen nodig (onderzoek “Verwarmde pakken en woningen”).');
    expect(trAir('Thin carbon dioxide, nitrogen, argon')).toBe('Dun koolstofdioxide, stikstof, argon');
    expect(tr('Crushing air pressure (92× Earth)')).toBe('Verpletterende luchtdruk (92× de Aarde)');
    setLang('en');
    expect(tr('Discovered: Mercury')).toBe('Discovered: Mercury');
  });
});

describe('Empire tech tree layout', () => {
  it('places every project, right of its prerequisites, without overlaps', () => {
    const l = layoutEmpireTree(EMP_RESEARCH);
    expect(l.pos.size).toBe(EMP_RESEARCH.length);
    const seen = new Set<string>();
    for (const r of EMP_RESEARCH) {
      const p = l.pos.get(r.id)!;
      const key = `${p.x},${p.y}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
      for (const req of r.requires) expect(l.pos.get(req)!.x).toBeLessThan(p.x);
    }
    expect(l.links.length).toBe(EMP_RESEARCH.reduce((n, r) => n + r.requires.length, 0));
  });
});
