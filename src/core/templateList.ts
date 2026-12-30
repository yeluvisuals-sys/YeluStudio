// De kant-en-klare ontwerpen, deel 1: de eerste reeks, collage en grote letters.
import { F, G, L, LN, P, PH, PW, R, S, T, make, pin } from './templateKit';
import { border, brush, burst, circle, curve, line, poly, scribble, shards, sketch, wave } from './ornaments';
import { MORE } from './templateList2';
import type { Template, TemplateLayer } from './templates';

const naam = (x: number, y: number, size: number, color: string, al: 'left' | 'center' | 'right' = 'left') => T('Naam', 'yelu.', x, y, size, 'TeX Gyre Heros', color, { b: true, tr: -0.04, al });

const FIRST: Template[] = [
  make('chroom', 'Chroom', 'poster', () => [
    { k: 'art', look: 'silk', set: { colors: ['#04050c', '#0b1030', '#1c2a78', '#4c62c8', '#b9c4ff'], seed: 7, angle: -50, scale: 130, grain: 18 } },
    G(0, 1050, PW, 930, { name: 'Donker onderaan', grad: [['#03040c', 0], ['#03040c', 0.9], ['#03040c', 0.95]] }),
    naam(80, 84, 64, '#ffffff'),
    T('Reeks', 'Studioreeks 01', PW - 80, 96, 30, 'Archivo', '#ffffff', { b: true, al: 'right' }),
    T('Titel', '964', PW / 2, 330, 900, 'Unbounded', '#ffffff', { b: true, al: 'center', tr: -0.05, max: 1240, look: 'look:blue' }),
    ...pin(700, 1180, G(150, 1377, 1120, 76, { oval: true, blur: 26, op: 0.95 }), P('foto', 'Onderwerp', 55, 940, 1290, 480, { cut: true, fy: 1 })),
    T('Kop', 'Lucht, licht\nen lak.', 80, 1640, 104, 'Archivo', '#ffffff', { b: true, ld: 1, tr: -0.03, max: 760 }),
    T('Uitleg', 'Een fotoreeks over\nvorm en kleur.\nTe zien vanaf 11 april.', PW - 80, 1652, 32, 'Archivo', '#cfd7ff', { al: 'right', ld: 1.4, max: 460 }),
  ]),
  make('zeefdruk', 'Zeefdruk', 'poster', () => [
    F('#f3e8d2'),
    P('foto', 'Foto', 80, 520, 1240, 940, { design: ['print', 'screen', { tone: 46, grain: 30, wear: 14, edge: 12, shift: 22 }, ['#182039', '#dc3b2c', '#f0b441', '#f3e8d2']] }),
    T('Titel boven', 'CARS &', 80, 84, 520, 'League Gothic', '#dc3b2c', { tr: -0.01, max: 890, design: ['print', 'stamp', { tone: 60, grain: 18, wear: 14, edge: 12, paper: 0 }, ['#dc3b2c', '#f3e8d2']] }),
    T('Titel onder', 'COFFEE', 80, 1520, 520, 'League Gothic', '#182039', { tr: -0.01, max: 900, design: ['print', 'stamp', { tone: 60, grain: 18, wear: 14, edge: 12, paper: 0 }, ['#182039', '#f3e8d2']] }),
    T('Wanneer', 'Zondag\n11 april\n9 tot 12 uur', PW - 80, 88, 52, 'Archivo', '#182039', { b: true, al: 'right', ld: 1.12, tr: -0.02, max: 320 }),
    T('Waar', 'Oude loods\nVrije toegang', PW - 80, 1530, 48, 'Archivo', '#182039', { b: true, al: 'right', ld: 1.15, tr: -0.01, max: 340 }),
    naam(PW - 80, 1818, 72, '#dc3b2c', 'right'),
  ]),
  make('synthwave', 'Nachtrit', 'poster', () => [
    { k: 'art', look: 'soft', set: { colors: ['#07020f', '#1b0638', '#4a0f6b', '#a01c7a'], seed: 3, angle: 90, scale: 100, warp: 0, grain: 22 } },
    S(circle(700, 900, 500), '#ffffff', { name: 'Zon', design: ['neon', 'sunset', { lines: 50, glow: 45, reach: 40 }] }),
    G(0, 1240, PW, 740, { name: 'Vloer', grad: [['#2a0a4a', 1], ['#07020f', 1]] }),
    LN([
      ...Array.from({ length: 25 }, (_, i) => line(700 + (i - 12) * 70, 1242, 700 + (i - 12) * 330, 1980)),
      ...Array.from({ length: 10 }, (_, i) => line(0, 1242 + 738 * (i / 9.5) ** 2.1, PW, 1242 + 738 * (i / 9.5) ** 2.1)),
    ], '#ff3fb4', 3, { name: 'Lijnen', op: 0.8, flex: true, style: { outerGlow: { color: '#ff3fb4', opacity: 0.7, size: 14 } } }),
    ...pin(700, 1290, G(270, 1532, 860, 80, { oval: true, blur: 22, op: 0.95 }), P('foto', 'Onderwerp', 220, 980, 960, 620, { cut: true, fy: 1 })),
    T('Titel', 'NIGHT', 700, 120, 460, 'Racing Sans One', '#ffffff', { al: 'center', max: 1130, design: ['neon', 'eighties', { glow: 50 }] }),
    T('Ondertitel', 'Run 07', 700, 1690, 170, 'Yellowtail', '#ffffff', { al: 'center', max: 1000, design: ['neon', 'tube', { thick: 30, glow: 60, reach: 45 }, ['#19e3ff']] }),
  ]),
  make('te-koop', 'Te koop', 'post', () => [
    P('foto', 'Foto', 0, 0, 1080, 1350, { fy: 0.6 }),
    R(0, 1030, 1080, 320, '#e01b16', { name: 'Paneel' }),
    T('Titel', 'TE KOOP', 54, 60, 260, 'Special Gothic Expanded One', '#ffffff', { tr: -0.02, max: 972 }),
    T('Wat', 'Porsche 964', 54, 1072, 84, 'Archivo', '#ffffff', { b: true, tr: -0.03, max: 760 }),
    ...([['Bouwjaar', '1991', 54], ['Kilometers', '118.000', 330], ['Versnellingen', 'Manueel', 640]] as const).flatMap(([a, b, x], i) => [T(`Kopje ${i + 1}`, a, x, 1206, 28, 'Archivo', '#ffd4d0', { max: 270 }), T(`Gegeven ${i + 1}`, b, x, 1250, 44, 'Archivo', '#ffffff', { b: true, max: 260 })]),
    naam(1026, 1254, 58, '#ffffff', 'right'),
  ]),
  make('stickers', 'Stickers', 'post', () => [
    F('#f2c230'),
    P('foto2', 'Foto rechtsboven', 560, 70, 440, 560, { design: ['paper', 'torn', { border: 5, shadow: 50 }] }),
    P('foto3', 'Foto linksonder', 80, 700, 400, 400, { design: ['paper', 'instant', { shadow: 45, tape: 1 }] }),
    T('Titel boven', 'NIEUWE', 70, 90, 220, 'Archivo Black', '#141414', { tr: -0.02, max: 560, design: ['paper', 'scissors', { border: 7, rough: 40 }, ['#ffffff']] }),
    T('Titel onder', 'REEKS', 70, 240, 220, 'Archivo Black', '#e2231a', { tr: -0.02, max: 500, design: ['paper', 'scissors', { border: 7, rough: 40 }, ['#ffffff']] }),
    P('foto', 'Onderwerp', 140, 570, 900, 480, { cut: true, rot: 3, design: ['paper', 'sticker', { border: 4, shadow: 55, lift: 35 }] }),
    T('Krabbel', '200 foto’s,\n1 rode 964', 1000, 1120, 76, 'Permanent Marker', '#141414', { rot: -5, al: 'right', ld: 1.1, max: 560 }),
    naam(80, 1230, 60, '#141414'),
  ]),
  make('open-huis', 'Open huis', 'post', () => [
    F('#ece5d8'),
    P('foto', 'Foto', 420, 70, 590, 900, { r: [295, 295, 0, 0] }),
    ...pin(200, 760, T('Titel boven', 'Open', 70, 480, 300, 'Gloock', '#2c2a22', { tr: -0.03, max: 760 }), T('Titel onder', 'huis', 64, 775, 300, 'Gloock', '#2c2a22', { tr: -0.03, max: 760 })),
    R(70, 1100, 940, 2, '#2c2a22', { name: 'Lijn' }),
    T('Wanneer', 'Zaterdag 17 april\n10 tot 13 uur', 70, 1140, 38, 'DM Sans', '#2c2a22', { ld: 1.35, max: 450 }),
    T('Waar', 'Dorpsstraat 1\nSchrijf je in via de link', 1010, 1140, 38, 'DM Sans', '#2c2a22', { al: 'right', ld: 1.35, max: 450 }),
    naam(70, 80, 54, '#2c2a22'),
  ]),
  make('nu-online', 'Nu online', 'story', () => [
    P('foto', 'Foto', 0, 0, 1080, 1920, { design: ['glitch', 'slices', { amount: 38, size: 40, split: 40, scan: 25, noise: 15 }, ['#00e5ff', '#ff1f5a']] }),
    G(0, 0, 1080, 1000, { name: 'Donker boven', grad: [['#05050a', 0.85], ['#05050a', 0]] }),
    G(0, 1300, 1080, 620, { name: 'Donker onder', grad: [['#05050a', 0], ['#05050a', 0.9]] }),
    T('Titel boven', 'NU', 540, 290, 330, 'Special Gothic Expanded One', '#ffffff', { al: 'center', max: 940, design: ['glitch', 'split', { split: 35, noise: 5 }] }),
    T('Titel onder', 'ONLINE', 540, 610, 330, 'Special Gothic Expanded One', '#ffffff', { al: 'center', max: 940, design: ['glitch', 'split', { split: 45, noise: 8 }] }),
    T('Regel', 'De volledige reeks staat op de site', 540, 1500, 44, 'Archivo', '#ffffff', { b: true, al: 'center', max: 940 }),
  ]),
  make('nieuw-bericht', 'Nieuw bericht', 'story', () => [
    { k: 'art', look: 'mesh', set: { colors: ['#e0261b', '#ff6a3d', '#ffb199', '#ffe3d1', '#fff7f0'], seed: 12, scale: 120, grain: 26 } },
    T('Titel', 'Nieuw', 540, 280, 250, 'Instrument Serif', '#3a0906', { al: 'center', tr: -0.03, max: 940 }),
    P('foto', 'Foto', 130, 600, 820, 820, { r: 48, flex: false, style: { dropShadow: { color: '#5a0f08', opacity: 0.4, distance: 24, size: 60, angle: 90 } } }),
    T('Regel', 'Tik door naar het bericht', 540, 1482, 46, 'DM Sans', '#3a0906', { b: true, al: 'center', tr: -0.01, max: 900 }),
  ]),
  make('verkocht', 'Verkocht', 'story', () => [
    { k: 'art', look: 'soft', set: { colors: ['#0d1a14', '#1d3a2c', '#3f6b4f', '#8fae86'], seed: 5, angle: 70, scale: 120, warp: 45, grain: 24 } },
    P('foto', 'Foto', 90, 420, 900, 960),
    T('Stempel', 'VERKOCHT', 540, 1180, 260, 'Alfa Slab One', '#b3261a', { rot: -9, al: 'center', max: 960, design: ['paper', 'torn', { border: 9, shadow: 50 }, ['#f4efe4']] }),
    T('Regel', 'Binnen twee weken een nieuwe eigenaar', 540, 1450, 40, 'DM Sans', '#eef4e6', { al: 'center', max: 940 }),
    naam(540, 300, 72, '#eef4e6', 'center'),
  ]),
];

const COLLAGE: Template[] = [
  make('catalogus', 'Catalogus', 'poster', () => {
    const cut = (n: number, label: string, x: number, y: number, w: number, h: number, bx: number, by: number, bw: number, bh: number, a: number, c: string): TemplateLayer[] => pin(x + w / 2, y + h / 2,
      S(poly([[x + w * 0.62, y - h * 0.05], [x + w * 0.95, y + h * 0.1], [x + w * 0.72, y + h * 0.75], [x + w * 0.4, y + h * 0.55]]), '#8f8d89', { name: 'Papiersnipper', op: 0.75, style: { innerShadow: { opacity: 0.6, distance: 0, size: 60 } } }),
      LN(poly([[x + w * 0.04, y + h * 0.2], [x + w * 0.5, y - h * 0.06], [x + w * 0.96, y + h * 0.3], [x + w * 0.8, y + h * 0.95], [x + w * 0.15, y + h * 0.9]]), '#1c1b1a', 2, { name: 'Lijn', op: 0.6 }),
      P(`foto${n}`, label, x, y, w, h, { cut: true, fy: 1, tone: { bw: true, contrast: 35, bright: 12 } }),
      S(brush(bx, by, bw, bh, a, n * 7 + 3), c, { name: 'Penseelstreek', blend: 'multiply', rule: 'nonzero' }),
    );
    return [
      F('#e8e6e1'),
      LN([line(470, 0, 470, 1980), line(930, 0, 930, 1980), line(0, 660, PW, 660), line(0, 1330, PW, 1330)], '#1c1b1a', 2, { name: 'Raster', op: 0.5, flex: true }),
      ...cut(1, 'Foto linksboven', 60, 150, 560, 400, 310, 480, 540, 150, -10, '#e21f3f'),
      ...cut(2, 'Foto rechtsboven', 790, 170, 560, 420, 1080, 420, 520, 170, 12, '#2458e8'),
      ...cut(3, 'Foto linksonder', 50, 1400, 580, 410, 330, 1740, 560, 150, 8, '#f02a8a'),
      ...cut(4, 'Foto rechtsonder', 780, 1390, 570, 430, 1070, 1690, 520, 160, -10, '#1746d1'),
      T('Titel vet', 'Voorjaar', 80, 800, 190, 'Special Gothic Expanded One', '#141312', { tr: -0.03, max: 860 }),
      T('Titel licht', 'Catalogus', 80, 965, 190, 'Archivo', '#141312', { tr: -0.04, max: 860 }),
      S(poly([[985, 1160], [1065, 780], [1110, 780], [1030, 1160]]), '#141312', { name: 'Schuine streep' }),
      T('Jaar', '2027', 1120, 1012, 150, 'Archivo Black', '#141312', { tr: -0.04, max: 240 }),
      T('Uitleg', 'Alles wat dit seizoen nieuw binnenkomt, op één blad.\nVraag ernaar in de winkel of kijk op de site.', 80, 1200, 30, 'Archivo', '#141312', { ld: 1.4, max: 860 }),
      naam(80, 70, 44, '#141312'),
      T('Site', 'www.jouwsite.be', PW - 80, 76, 28, 'Archivo', '#141312', { b: true, al: 'right', max: 500 }),
    ];
  }),
  make('middeleeuws', 'Middeleeuws', 'poster', () => {
    const b = border(36, 36, PW - 72, PH - 72, 150);
    return [
      F('#efebe3'),
      LN(b.lines, '#151312', 4, { name: 'Sierrand', flex: true }),
      S(b.fills, '#151312', { name: 'Sierrand vol', flex: true }),
      L('Titel boven', 'MODERN', 200, 205, 1000, 640, 'League Gothic', '#e3121b', { lgap: 0.02 }),
      P('foto', 'Foto', 330, 470, 740, 1060, { subs: [circle(0.5, 0.5, 0.5, 0.5)], tone: { contrast: 45, bright: 6, duo: ['#0b0909', '#ff2a2a'] }, flex: false, style: { stroke: { color: '#efebe3', size: 10 } } }),
      LN(circle(700, 1000, 395, 555), '#151312', 5, { name: 'Ring' }),
      T('Titel onder', 'Ridderlijk', 700, 1420, 420, 'UnifrakturCook', '#e3121b', { al: 'center', max: 1130, style: { stroke: { color: '#efebe3', size: 12 } } }),
      T('Regel', 'Een avond vol oude ambachten en nieuwe muziek', 700, 1748, 34, 'Grenze Gotisch', '#151312', { al: 'center', max: 940 }),
    ];
  }),
  make('aero', 'Aero', 'poster', () => [
    { k: 'sky', sky: 'fair' },
    G(0, 0, PW, 900, { name: 'Licht', grad: [['#dff6ff', 0.75], ['#dff6ff', 0]] }),
    S(curve([[-60, 1290], [300, 1180], [760, 1270], [1120, 1150], [1470, 1230], [1470, 2060], [-60, 2060]], true, 0.12), '#4fae17', { name: 'Gras', flex: true, style: { innerShadow: { color: '#d9ff5c', opacity: 0.9, blend: 'normal', distance: 26, size: 60, angle: 90 } } }),
    S(wave(-60, 1560, 1520, 520, 46, 9, 4), '#0b86dc', { name: 'Water', flex: true, style: { stroke: { color: '#d8f6ff', size: 7 }, innerShadow: { color: '#7fe9ff', opacity: 0.95, blend: 'normal', distance: 50, size: 90, angle: 90 } } }),
    G(0, 1600, PW, 380, { name: 'Diep water', grad: [['#04307f', 0], ['#04307f', 0.85]] }),
    S([circle(180, 640, 92), circle(1240, 860, 130), circle(1090, 640, 46), circle(110, 1050, 58), circle(1290, 1180, 60)], '#bff2ff', { name: 'Bellen', op: 0.85, design: ['solid', 'glass', { puff: 100, depth: 4, shine: 100, shadow: 10, turn: 0, tilt: 0 }, ['#bfefff']] }),
    T('Titel boven', 'Helder', 700, 190, 330, 'Righteous', '#ffffff', { al: 'center', max: 1200, design: ['solid', 'aqua', {}, ['#0a6fd6', '#b9f7ff']], style: { stroke: { color: '#ffffff', size: 9 } } }),
    T('Titel onder', 'water', 700, 500, 260, 'Righteous', '#ffffff', { al: 'center', max: 1100, design: ['solid', 'aqua', {}, ['#0f8a3c', '#d6ff9e']], style: { stroke: { color: '#ffffff', size: 9 } } }),
    P('foto', 'Onderwerp', 110, 820, 1180, 800, { cut: true, fy: 1, style: { stroke: { color: '#ffffff', size: 8 }, dropShadow: { color: '#063a78', opacity: 0.5, distance: 18, size: 40, angle: 90 } } }),
    T('Uitleg', 'Glanzend, fris en vol kleur.\nZoals we het ons herinneren.', 700, 1700, 46, 'Michroma', '#ffffff', { al: 'center', ld: 1.45, max: 1180, style: { dropShadow: { color: '#063a78', opacity: 0.7, distance: 4, size: 12, angle: 90 } } }),
    naam(80, 70, 56, '#0a4fa8'),
  ]),
  make('chaos', 'Chaos', 'post', () => [
    { k: 'sky', sky: 'fair' },
    S(curve([[-80, 640], [120, 760], [330, 640], [560, 800], [820, 690], [1160, 830], [1160, 1450], [-80, 1450]], true, 0.17), '#ff2f86', { name: 'Golf', flex: true, style: { stroke: { color: '#ffe92e', size: 10 } } }),
    S(poly([[-10, 905], [1090, 1140], [1090, 1360], [-10, 1360]]), '#c9c8c6', { name: 'Papier', flex: true }),
    L('Titel', 'FEEST\nREGELS', 60, 50, 960, 530, 'Chango', '#ffec33', { gap: 0.03, jit: 0.25, seed: 4 }, { style: { stroke: { color: '#ff2f86', size: 12 }, dropShadow: { color: '#1b2f9b', opacity: 1, distance: 12, size: 0, angle: 120 } } }),
    P('foto', 'Onderwerp', 60, 360, 960, 800, { cut: true, fy: 1, design: ['paper', 'scissors', { border: 3, rough: 35, tex: 10, crumple: 0, shadow: 45 }, ['#ffffff']] }),
    ...pin(238, 1160, S(poly([[70, 1130], [395, 1090], [405, 1190], [78, 1232]]), '#ff2f86', { name: 'Briefje', style: { dropShadow: { opacity: 0.35, distance: 5, size: 14, angle: 120 } } }), T('Briefje', 'Niets moet,\nalles mag.', 238, 1121, 42, 'Permanent Marker', '#ffffff', { rot: -7, al: 'center', ld: 1.05, max: 290 })),
    ...pin(815, 1240, S(brush(815, 1240, 420, 80, -6, 12), '#ffffff', { name: 'Verf', rule: 'nonzero' }), T('Wanneer', 'zaterdag 17 april', 815, 1216, 48, 'Permanent Marker', '#1b2f9b', { rot: -6, al: 'center', max: 400 })),
  ]),
  make('maximaal', 'Maximaal', 'poster', () => [
    F('#f3dcc0'),
    LN([...sketch([[70, 520], [170, 460], [210, 560], [120, 620], [80, 560]], 3, 16, 2, true), ...sketch([[1180, 300], [1320, 260], [1340, 420], [1220, 470], [1170, 380]], 8, 18, 2, true), scribble(1150, 1180, 200, 110, 9, 2)], '#1c1a18', 7, { name: 'Potlood', round: true }),
    L('Titel', 'MAXIMAAL', 40, 40, 1320, 1180, 'League Gothic', '#ef1c1c', { tall: [1, 0.72, 0.52, 0.86, 0.62, 0.48, 0.8, 1], hang: 'top', lgap: 0.02, fill: true }),
    P('foto', 'Onderwerp', 150, 760, 560, 440, { zoom: 1.8, fx: 0.3, fy: 0.7, tone: { bw: true, contrast: 50, bright: -14 }, flex: false }),
    P('foto', 'Onderwerp', 790, 840, 470, 320, { zoom: 2, fx: 0.75, fy: 0.75, tone: { contrast: 40, duo: ['#1a1fb8', '#ff7a5c'] }, flex: false }),
    P('foto', 'Onderwerp', 60, 820, 1280, 1080, { cut: true, fy: 1, tone: { bw: true, contrast: 30 } }),
    LN([scribble(180, 1500, 460, 200, 15, 5, 12), scribble(820, 1640, 460, 170, 13, 9, -10)], '#19e04b', 12, { name: 'Groene krabbel', round: true }),
    LN([scribble(420, 640, 520, 130, 17, 6, -4)], '#1d22e0', 13, { name: 'Blauwe krabbel', round: true }),
    LN(sketch([[260, 1190], [420, 1110], [640, 1150], [900, 1080], [1130, 1160]], 11, 26, 3), '#f2f03a', 11, { name: 'Gele lijn', round: true }),
    T('Uitleg', 'MEER KLEUR, MEER LAGEN, MEER LAWAAI.\nGEEN PLEK OP DIT BLAD BLIJFT LEEG.', 700, 1230, 54, 'Anton', '#ef1c1c', { al: 'center', ld: 1.15, max: 1100 }),
    naam(80, 1868, 64, '#ef1c1c'),
  ]),
  make('letterkader', 'Letterkader', 'poster', () => {
    const f = 'League Gothic', k = '#150f0c';
    return [
      F('#f0561d'),
      L('Boven', 'ZOMER', 40, 40, 1320, 400, f, k, { lgap: 0.03, quad: [[0, 0], [1, 0], [0.76, 1], [0.24, 1]] }),
      L('Links', '20', 40, 80, 290, 1820, f, k, { lgap: 0.04, quad: [[0, 1], [0, 0], [1, 0.22], [1, 0.78]] }),
      L('Rechts', '27', 1070, 80, 290, 1820, f, k, { lgap: 0.04, quad: [[1, 0], [1, 1], [0, 0.78], [0, 0.22]] }),
      L('Onder', 'AVOND', 40, 1540, 1320, 400, f, k, { lgap: 0.03, quad: [[0.24, 0], [0.76, 0], [1, 1], [0, 1]] }),
      P('foto', 'Foto', 360, 470, 680, 1040),
    ];
  }),
  make('scherven', 'Scherven', 'post', () => [
    F('#ef1a22'),
    P('foto', 'Foto', 110, 110, 860, 1130),
    S([poly([[60, 60], [680, 60], [60, 600]]), poly([[690, 60], [1018, 60], [1018, 700]]), poly([[60, 780], [470, 1290], [60, 1290]]), poly([[1018, 760], [1018, 1290], [440, 1290]])], '#ffffff', { name: 'Scherven', flex: true }),
    S([poly([[0, 0], [1080, 0], [1080, 62], [0, 62]]), poly([[0, 1288], [1080, 1288], [1080, 1350], [0, 1350]]), poly([[0, 0], [64, 0], [64, 1350], [0, 1350]]), poly([[1016, 0], [1080, 0], [1080, 1350], [1016, 1350]])], '#ef1a22', { name: 'Rand', flex: true }),
    T('Dag', 'VRIJDAG', 118, 100, 120, 'TeX Gyre Heros', '#ef1a22', { b: true, tr: -0.05, max: 380 }),
    T('Datum', '29\nJAN', 984, 100, 120, 'TeX Gyre Heros', '#ef1a22', { b: true, al: 'right', tr: -0.05, ld: 0.9, max: 190 }),
    T('Uur', '20u', 96, 1120, 150, 'TeX Gyre Heros', '#ef1a22', { b: true, tr: -0.05, max: 260 }),
    T('Titel', 'TWEE\nSTEMMEN', 984, 1130, 100, 'TeX Gyre Heros', '#ef1a22', { b: true, al: 'right', tr: -0.05, ld: 0.92, max: 320 }),
    T('Rand boven', 'Live in de oude loods', 540, 18, 26, 'TeX Gyre Heros', '#ffffff', { b: true, al: 'center', max: 900 }),
    T('Rand onder', 'Kaarten via de link', 540, 1306, 26, 'TeX Gyre Heros', '#ffffff', { b: true, al: 'center', max: 900 }),
  ]),
  make('ruit', 'Ruit', 'post', () => {
    const y = '#f6ff1f', b = 'League Gothic', d = 0.68;
    return [
      P('foto', 'Foto', 0, 0, 1080, 1350),
      R(0, 0, 1080, 64, '#0d0d0b', { name: 'Balk boven' }), R(0, 1286, 1080, 64, '#0d0d0b', { name: 'Balk onder' }),
      L('Titel boven', 'DURF', 20, 84, 1040, 590, b, y, { lgap: 0.02, env: { b: [0, d, 0] } }),
      L('Titel onder', 'NU', 20, 676, 1040, 590, b, y, { lgap: 0.04, env: { t: [0, d, 0] } }),
      L('Lint', 'DURF NU / DURF NU / DURF NU / DURF NU', 0, 16, 1080, 32, 'Archivo Black', y, { keep: true }),
      L('Lint', 'DURF NU / DURF NU / DURF NU / DURF NU', 0, 1302, 1080, 32, 'Archivo Black', y, { keep: true }),
    ];
  }),
  make('tunnel', 'Tunnel', 'post', () => {
    const ring = (r0: number, r1: number, from: number, c: string, t: string, id: string, op: number): TemplateLayer => L(id, t, -260, -125, 1600, 1600, 'Archivo', c, { ring: { from, to: from + 350, inner: r0, outer: r1 } }, { op, b: true, flex: false });
    return [
      F('#d9d6d1'),
      G(-200, -65, 1480, 1480, { name: 'Diepte', oval: true, blur: 240, grad: [['#4b4742', 0.75], ['#8a857e', 0.6]], flex: false }),
      ring(0.8, 0.97, 10, '#ffffff', 'kijk door de lens en zoom in op wat telt', 'Buitenste ring', 0.8),
      ring(0.62, 0.76, 60, '#ffffff', 'kijk door de lens en zoom in op wat telt', 'Buitenste ring', 0.7),
      ring(0.49, 0.59, 130, '#3a3632', 'kijk door de lens en zoom in op wat telt', 'Buitenste ring', 0.55),
      ring(0.4, 0.465, 200, '#3a3632', 'kijk door de lens en zoom in op wat telt', 'Buitenste ring', 0.45),
      P('foto', 'Foto', 260, 395, 560, 560, { r: 280, flex: false, style: { innerShadow: { opacity: 0.55, distance: 0, size: 60 } } }),
      L('Titel', 'KIJK\nOVERAL', 90, 800, 900, 430, 'Rubik Mono One', '#e3261b', { gap: 0.05, rows: [0.8, 1], round: true, env: { t: [0.14, 0, 0.14], b: [0, 0.1, 0], l: [0.18, 0], r: [0.18, 0] } }, { style: { stroke: { color: '#ffffff', size: 10 } } }),
    ];
  }),
];

const BOLD: Template[] = [
  make('knal', 'Knal', 'poster', () => {
    const t = (c: string, o = {}) => L('Titel', 'MAAK\nHET\nLUID', 70, 80, 1260, 1560, 'Bowlby One', c, { gap: 0.03, lgap: 0.01 }, o);
    return [
      F('#efe4cf'), t('#2f6de0'),
      S(burst(700, 860, 860, 900, 17, 0.42, 5, 0.5), '#ef3b2a', { name: 'Knal', flex: true }),
      t('#efe4cf', { clip: true, name: 'Titel in de knal' }),
      T('Wat', 'Workshop affiches maken', 70, 1735, 60, 'Archivo', '#2f6de0', { b: true, tr: -0.02, max: 1260 }),
      T('Wanneer', '17 april, 14 uur', 70, 1830, 60, 'Archivo', '#ef3b2a', { b: true, tr: -0.02, max: 820 }),
      naam(PW - 70, 1822, 68, '#2f6de0', 'right'),
    ];
  }),
  make('knipletters', 'Knipletters', 'poster', () => [
    F('#f285d1'),
    LN([...Array.from({ length: 9 }, (_, i) => line(-20, 150 + i * 210, 1420, 90 + i * 230))], '#e2231a', 7, { name: 'Rode lijnen', flex: true }),
    L('Titel', 'WOENS\nDAG\nIS VAN\nONS', 90, 110, 1220, 1500, 'Archivo Black', '#141012', { gap: 0.025, lgap: 0.02, jit: 0.55, wob: 0.35, seed: 6 }),
    S(shards(1080, 520, 240, 11, 34, 3), '#e2231a', { name: 'Ster', rule: 'nonzero' }),
    T('Uitleg', 'Elke woensdag van 14 tot 17 uur. Kom binnen,\nneem een schaar en maak je eigen blad.', 90, 1700, 48, 'Archivo', '#141012', { b: true, ld: 1.25, max: 1220 }),
    naam(90, 1860, 60, '#e2231a'),
  ]),
  make('splinters', 'Splinters', 'poster', () => [
    F('#f4efe4'),
    S(shards(720, 800, 1050, 26, 60, 9), '#e3171f', { name: 'Splinters', flex: true, rule: 'nonzero' }),
    L('Titel', 'BREEK\nHET\nOPEN', 60, 140, 1280, 1400, 'Bowlby One', '#12100f', { gap: 0.03 }, { design: ['optic', 'shatter', { amount: 30, size: 45, shade: 0, x: 51, y: 47 }] }),
    T('Wat', 'Debat over de stad van morgen', 60, 1660, 62, 'Archivo', '#12100f', { b: true, tr: -0.02, max: 1280 }),
    T('Wanneer', 'Donderdag 22 april\n19.30 uur, zaal 2', 60, 1760, 46, 'Archivo', '#12100f', { ld: 1.25, max: 800 }),
    naam(PW - 60, 1812, 68, '#e3171f', 'right'),
  ]),
  make('neongroen', 'Neongroen', 'post', () => [
    P('foto', 'Foto', 0, 0, 1080, 1350, { tone: { contrast: 12, bright: -8 } }),
    T('Titel', 'DE\nGROTE\nSHOW.', 50, 560, 260, 'Special Gothic Expanded One', '#35ff2e', { tr: -0.03, ld: 0.92, max: 980 }),
    T('Boven', 'Tot 30 mei', 50, 56, 46, 'Archivo', '#35ff2e', { b: true, tr: -0.02, max: 480 }),
    T('Boven rechts', 'Zaal 3', 1030, 56, 46, 'Archivo', '#35ff2e', { b: true, al: 'right', tr: -0.02, max: 420 }),
    naam(1030, 1262, 56, '#35ff2e', 'right'),
  ]),
  make('golfletters', 'Golfletters', 'poster', () => {
    const w = (i: number) => (i % 2 ? [0.02, 0.3, 0.06, 0.26, 0] : [0.24, 0, 0.28, 0.04, 0.2]);
    const row = (label: string, t: string, y: number, h: number, i: number): TemplateLayer => L(label, t, 60, y, 1280, h, 'Bowlby One', '#1b35e0', { round: true, lgap: 0.01, env: { t: w(i), b: w(i + 1).map((v) => 0.3 - v) } });
    return [
      F('#ffffff'),
      row('Regel 1', 'EXTRA', 90, 560, 0), row('Regel 2', 'VROLIJK', 530, 560, 1), row('Regel 3', 'TRIO', 970, 640, 0),
      T('Wanneer', 'Zondagen in mei, 15 uur', 60, 1690, 72, 'Bowlby One', '#1b35e0', { max: 1280 }),
      T('Waar', 'Cultuurhuis, grote zaal\nToegang vrij', 60, 1800, 40, 'Archivo', '#1b35e0', { b: true, ld: 1.25, max: 800 }),
      naam(PW - 60, 1826, 64, '#1b35e0', 'right'),
    ];
  }),
  make('blokletters', 'Blokletters', 'post', () => [
    F('#f58fd8'),
    L('Titel', 'DE\nKNAPPE\nRIGE\nZONDAG', 50, 50, 980, 880, 'Rubik Mono One', '#17070f', { gap: 0.022, lgap: 0.006, rows: [0.8, 1, 0.9, 1] }),
    L('Onder', 'BROOD & BOTER\nEN VEEL KOFFIE', 50, 962, 980, 210, 'Rubik Mono One', '#17070f', { gap: 0.08 }),
    T('Regel', 'Elke zondag van 8 tot 13 uur', 50, 1240, 40, 'Archivo', '#17070f', { b: true, max: 700 }),
    naam(1030, 1232, 58, '#17070f', 'right'),
  ]),
];

export const TEMPLATES: Template[] = [...FIRST, ...COLLAGE, ...BOLD, ...MORE];
export const templateById = (id: string) => TEMPLATES.find((t) => t.id === id);
