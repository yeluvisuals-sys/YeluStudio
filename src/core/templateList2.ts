// De kant-en-klare ontwerpen, deel 2: ribbelglas en strepen, cijfers, en typografische affiches.
import { F, FRAME, G, L, LN, P, PH, PW, R, S, T, make, pin } from './templateKit';
import { circle, coral, curve, line, lobes, poly, rays, rng } from './ornaments';
import type { SubPath, Vec } from './path';
import type { DesignPick, Template, TemplateLayer } from './templates';

const naam = (x: number, y: number, size: number, color: string, al: 'left' | 'center' | 'right' = 'left') => T('Naam', 'yelu.', x, y, size, 'TeX Gyre Heros', color, { b: true, tr: -0.04, al });
const optic = (style: string, set: Record<string, number>, colors?: string[]): DesignPick => ['optic', style, set, colors];
const ART = (look: string, colors: string[], set: object = {}): TemplateLayer => ({ k: 'art', look: look as never, set: { colors, grain: 14, ...set } });

const GLASS: Template[] = [
  make('vier-vlakken', 'Vier vlakken', 'post', () => [
    F('#efece2'),
    R(40, 40, 490, 625, '#1d1d1f', { name: 'Vlak donker', flex: true }), R(550, 685, 490, 625, '#1d1d1f', { name: 'Vlak donker 2', flex: true }), R(40, 685, 490, 625, '#d4d2cc', { name: 'Vlak grijs', flex: true }),
    P('foto', 'Foto', 550, 40, 490, 625, { tone: { bw: true, contrast: 40 } }),
    P('foto2', 'Onderwerp', 60, 760, 450, 530, { cut: true, fy: 1, tone: { bw: true, contrast: 45, bright: -8 }, design: optic('slats', { amount: 22, size: 18, vary: 60, angle: 0 }) }),
    T('Woord', 'beeld', 285, 352, 190, 'Archivo Black', '#efece2', { al: 'center', v: 'mid', tr: -0.05, max: 430 }),
    L('Cijfer boven', '2', 640, 90, 380, 540, 'Archivo Black', '#efece2', {}, { op: 0.94, design: optic('slats', { amount: 30, size: 60, vary: 80, angle: 90 }) }),
    L('Cijfer onder', '7', 600, 730, 390, 540, 'Archivo Black', '#efece2', {}, { design: optic('slats', { amount: 48, size: 34, vary: 70, angle: 90 }) }),
    T('Regel', 'Fotografie\nen vorm', 80, 80, 28, 'Archivo', '#efece2', { b: true, ld: 1.25, max: 380 }),
  ]),
  make('ribbelwaaier', 'Ribbelwaaier', 'poster', () => [
    F('#15110e'),
    P('foto', 'Foto', 90, 150, 1220, 1130, { design: optic('fan', { amount: 60, size: 40, shade: 55, vary: 40, x: 88, y: 96 }) }),
    T('Wie', 'HET FILMHUIS', PW - 90, 1866, 38, 'Archivo', '#efe6d8', { b: true, al: 'right', tr: 0.08, max: 700 }),
    L('Titel', 'FANTASIE', 90, 1322, 1220, 210, 'Archivo', '#efe6d8', { lgap: 0 }),
    T('Kolom 1', 'Zaal 1\n12 mei\n20 uur', 90, 1620, 38, 'Archivo', '#efe6d8', { ld: 1.35, max: 360 }),
    T('Kolom 2', 'Regie en montage\neigen productie', 500, 1620, 38, 'Archivo', '#efe6d8', { ld: 1.35, max: 400 }),
    T('Kolom 3', 'Kaarten aan de kassa\nof via de site', 940, 1620, 38, 'Archivo', '#efe6d8', { ld: 1.35, max: 370 }),
    naam(90, 1846, 60, '#d98a4a'),
  ]),
  make('ribbelfoto', 'Ribbelfoto', 'post', () => [
    F('#f1e6e4'),
    P('foto', 'Foto', 50, 50, 980, 1130, { tone: { bw: true, contrast: 60 }, design: optic('reeded', { amount: 62, size: 48, shade: 35, angle: 0 }) }),
    LN(Array.from({ length: 17 }, (_, i) => line(50 + (i * 980) / 16, 50, 50 + (i * 980) / 16, 1180)), '#f1e6e4', 4, { name: 'Lijnen', flex: true }),
    T('Titel', 'Door het glas', 50, 1226, 74, 'Archivo', '#141213', { b: true, tr: -0.04, max: 700 }),
    naam(1030, 1232, 62, '#141213', 'right'),
  ]),
  make('ribbelwoord', 'Ribbelwoord', 'post', () => {
    const row = (y: number, a: number, s: number): TemplateLayer => L('Woord', 'GERIBD', 60, y, 960, 330, 'Alfa Slab One', '#ffffff', {}, { design: optic('reeded', { amount: a, size: s, shade: 20, angle: 0 }) });
    return [
      G(0, 0, 1080, 1350, { name: 'Verloop', angle: 90, grad: [['#050505', 1], ['#3a3a3a', 1], ['#c9c9c9', 1]] }),
      row(110, 10, 24), row(490, 18, 34), row(870, 28, 44),
      T('Regel', 'Drie keer hetzelfde woord, telkens dikker glas', 60, 1256, 34, 'Archivo', '#ffffff', { b: true, max: 700 }),
    ];
  }),
  make('neoncijfer', 'Neoncijfer', 'poster', () => [
    F('#0c1410'),
    { ...ART('mesh', ['#17e8b0', '#2bf08a', '#7dff5a', '#a8ffd9', '#3df2c9'], { seed: 4, scale: 130, grain: 10 }), name: 'Verloop' },
    FRAME(PW, PH, 44, '#0c1410'),
    L('Cijfer', '19', 110, 270, 1180, 1290, 'Archivo Black', '#ffffff', { lgap: 0.03 }, { design: optic('reeded', { amount: 26, size: 44, shade: 10, angle: 0 }) }),
    T('Linksboven', '10 jaar\nsamen', 100, 100, 44, 'Archivo', '#0c1410', { b: true, ld: 1.1, max: 420 }),
    T('Rechtsboven', 'Feest', PW - 100, 100, 44, 'Archivo', '#0c1410', { b: true, al: 'right', max: 420 }),
    T('Onder', 'Zaterdag 19 juni, vanaf 20 uur', 100, 1812, 48, 'Archivo', '#0c1410', { b: true, tr: -0.02, max: 860 }),
    naam(PW - 100, 1802, 64, '#0c1410', 'right'),
  ]),
  make('letterstrook', 'Letterstrook', 'post', () => [
    F('#efe9dc'),
    L('Regel 1', 'STIJL', 50, 90, 980, 440, 'Archivo Black', '#121212', {}, { design: optic('slats', { amount: 22, size: 22, vary: 85, angle: 0 }) }),
    L('Regel 2', 'STUDIO', 50, 710, 980, 440, 'Archivo Black', '#121212', {}, { design: optic('slats', { amount: 20, size: 36, vary: 85, angle: 0 }) }),
    R(0, 614, 1080, 12, '#121212', { name: 'Lijn' }),
    T('Regel', 'Ontwerp voor merken met karakter', 50, 1262, 36, 'Archivo', '#121212', { b: true, max: 720 }),
    naam(1030, 1248, 56, '#121212', 'right'),
  ]),
  make('zaagtand', 'Zaagtand', 'post', () => {
    const teeth = Array.from({ length: 6 }, (_, i) => poly([[90, 290 + i * 128], [90, 418 + i * 128], [600, 354 + i * 128]]));
    return [
      P('foto', 'Foto', 0, 0, 1080, 1350, { tone: { bw: true, contrast: 10, bright: -35 } }),
      ...pin(540, 675, R(90, 290, 900, 770, '#ffffff', { name: 'Paneel' }), S(teeth, '#0b0b0b', { name: 'Tanden' }), L('Cijfer', '18', 640, 400, 300, 550, 'Jost', '#0b0b0b', { lgap: 0.03 }), S([lobes(790, 345, 110, 36, 3, 0.25), lobes(790, 1005, 110, 36, 3, 0.25)], '#0b0b0b', { name: 'Vormen' })),
      T('Titel', 'Scherp gesneden', 90, 1120, 88, 'Archivo', '#ffffff', { b: true, tr: -0.04, max: 900 }),
      naam(90, 90, 60, '#ffffff'),
    ];
  }),
  make('ribbelletter', 'Ribbelletter', 'poster', () => [
    F('#15131a'),
    { ...ART('glow', ['#b8ff5a', '#8df06a', '#b9a0e8', '#c86cf2', '#d9b8ff'], { seed: 6, scale: 110, grain: 16 }), name: 'Verloop' },
    FRAME(PW, PH, 44, '#15131a'),
    L('Letter', 'R', 190, 290, 1020, 1330, 'Archivo Black', '#0f0d12', {}, { design: optic('slats', { amount: 34, size: 28, vary: 90, angle: 0 }) }),
    T('Linksboven', 'Nummer 10', 100, 100, 44, 'Archivo', '#15131a', { b: true, max: 520 }),
    T('Rechtsboven', 'Lente', PW - 100, 100, 44, 'Archivo', '#15131a', { b: true, al: 'right', max: 520 }),
    T('Onder', 'Een letter, honderd stroken', 100, 1812, 48, 'Archivo', '#15131a', { b: true, tr: -0.02, max: 860 }),
    naam(PW - 100, 1802, 64, '#15131a', 'right'),
  ]),
  make('ribbelbalk', 'Ribbelbalk', 'story', () => [
    { ...ART('soft', ['#0d0d0e', '#55534f', '#d8d3ca', '#8d8981', '#161617'], { seed: 9, angle: 0, scale: 90, warp: 10 }), name: 'Verloop' },
    ...[0, 1].map((i): TemplateLayer => G(0, i * 960, 1080, 960, { name: 'Glas', op: 0.5, blend: 'softLight', grad: i ? [['#ffffff', 0], ['#000000', 0.8]] : [['#000000', 0.8], ['#ffffff', 0]] })),
    LN(Array.from({ length: 27 }, (_, i) => line(i * 41.5, 0, i * 41.5, 1920)), '#ffffff', 2, { name: 'Ribben licht', op: 0.35, flex: true }),
    LN(Array.from({ length: 27 }, (_, i) => line(i * 41.5 - 5, 0, i * 41.5 - 5, 1920)), '#000000', 8, { name: 'Ribben donker', op: 0.4, flex: true }),
    L('Cijfers', '14\n18', 80, 420, 920, 880, 'Archivo Black', '#ffffff', { gap: 0.05 }, { design: optic('reeded', { amount: 40, size: 40, shade: 8, angle: 0 }) }),
    T('Regel', 'Open van 14 tot 18 uur', 540, 1400, 56, 'Archivo', '#ffffff', { b: true, al: 'center', tr: -0.02, max: 920 }),
    naam(540, 300, 62, '#ffffff', 'center'),
  ]),
  make('glasadvertentie', 'Glasadvertentie', 'post', () => [
    F('#111214'),
    P('foto', 'Foto', 470, 0, 610, 1350, { tone: { bw: true, contrast: 25 }, design: optic('reeded', { amount: 50, size: 40, shade: 65, angle: 0 }) }),
    G(400, 0, 340, 1350, { name: 'Overgang', angle: 90, grad: [['#111214', 1], ['#111214', 0]] }),
    T('Kop', 'Wat je\nmaakt,\nmag\ngezien\nworden.', 70, 90, 118, 'Instrument Serif', '#f4f1ea', { ld: 1, tr: -0.02, max: 560 }),
    T('Uitleg', 'Foto, film en ontwerp\nvoor zelfstandigen.', 70, 1070, 36, 'Archivo', '#c9c6bf', { ld: 1.35, max: 400 }),
    naam(70, 1220, 64, '#f4f1ea'),
  ]),
  make('glassluier', 'Glassluier', 'story', () => {
    const teeth = Array.from({ length: 12 }, (_, i) => poly([[i * 90, 1920], [i * 90 + 90, 1920], [i * 90 + 78, 1500 - Math.sin((i / 11) * Math.PI) * 330]]));
    return [
      P('foto', 'Foto', 0, 0, 1080, 1920, { tone: { bw: true, contrast: 12, bright: 6 }, design: optic('reeded', { amount: 55, size: 52, shade: 60, angle: 0 }) }),
      S(teeth, '#f7f7f5', { name: 'Lichte tanden', op: 0.92, flex: true }),
      G(0, 0, 1080, 1100, { name: 'Donker boven', grad: [['#08090a', 0.75], ['#08090a', 0.6], ['#08090a', 0]] }),
      T('Titel', 'Stil\nbeeld', 80, 300, 260, 'Archivo', '#ffffff', { tr: -0.06, ld: 0.92, max: 920 }),
      T('Regel', 'Nieuwe reeks, vanaf vrijdag', 84, 790, 50, 'Archivo', '#ffffff', { b: true, tr: -0.02, max: 900 }),
    ];
  }),
  make('halve-ribfoto', 'Half achter glas', 'post', () => {
    const half: SubPath[] = [poly([[0, 0], [0.46, 0], [0.46, 1], [0, 1]])];
    return [
      P('foto', 'Foto', 0, 0, 1080, 1350, { design: optic('reeded', { amount: 65, size: 55, shade: 35, angle: 0 }) }),
      P('foto', 'Foto', 0, 0, 1080, 1350, { subs: half }),
      R(494, 0, 5, 1350, '#ffffff', { name: 'Glasrand', op: 0.85 }),
      T('Titel', 'Voor', 50, 1110, 170, 'Archivo', '#ffffff', { b: true, tr: -0.06, max: 420, style: { dropShadow: { opacity: 0.35, distance: 0, size: 40 } } }),
      T('Titel rechts', 'en na', 540, 1110, 170, 'Archivo', '#ffffff', { b: true, tr: -0.06, max: 500, style: { dropShadow: { opacity: 0.35, distance: 0, size: 40 } } }),
      naam(50, 60, 60, '#ffffff'),
    ];
  }),
  make('jaartal', 'Jaartal in strepen', 'poster', () => [
    L('Jaartal', '20\n27', 0, 0, PW, PH, 'Archivo Black', '#6ccf4a', { gap: 0.02, lgap: 0.005 }, { design: optic('stripes', { amount: 50, size: 40, angle: 0, paper: 1 }, ['#6fce46', '#2f43ad']) }),
    R(0, 1800, PW, 180, '#2f43ad', { name: 'Balk' }),
    T('Regel', 'Een nieuw jaar vol goede ideeën', 80, 1860, 56, 'Archivo', '#ffffff', { b: true, tr: -0.02, max: 940 }),
    naam(PW - 80, 1850, 68, '#ffffff', 'right'),
  ]),
  make('druppelcirkel', 'Druppelcirkel', 'post', () => {
    const caps: SubPath[] = [];
    // de cirkel in schijven, die naar boven en onder uit elkaar lopen
    for (const [y, h, w] of [[540, 270, 400], [395, 96, 330], [282, 62, 250], [196, 36, 175], [132, 18, 110]]) for (const s of y === 540 ? [1] : [-1, 1]) {
      const c = 675 + (y === 540 ? 0 : s * (675 - y)), q = s * h;
      caps.push(y === 540 ? curve([[540 - w, c - h / 2], [540 - w * 0.62, c - h], [540 + w * 0.62, c - h], [540 + w, c - h / 2], [540 + w, c + h / 2], [540 + w * 0.62, c + h], [540 - w * 0.62, c + h], [540 - w, c + h / 2]] as Vec[], true, 0.17) : curve([[540 - w, c], [540, c + q * 0.75], [540 + w, c], [540, c - q * 0.12]] as Vec[], true, 0.2));
    }
    return [
      F('#7fe6d4'), S(caps, '#0b1026', { name: 'Schijven' }),
      T('Titel', 'druppel', 540, 675, 170, 'Archivo', '#7fe6d4', { b: true, al: 'center', v: 'mid', tr: -0.06, max: 640 }),
      T('Links', 'Concert', 50, 56, 40, 'Archivo', '#0b1026', { b: true, max: 300 }), T('Rechts', '8 mei', 1030, 56, 40, 'Archivo', '#0b1026', { b: true, al: 'right', max: 300 }),
      T('Onder', 'Kapel, 20 uur', 50, 1262, 40, 'Archivo', '#0b1026', { b: true, max: 400 }), naam(1030, 1250, 56, '#0b1026', 'right'),
    ];
  }),
  make('kettingletters', 'Kettingletters', 'story', () => {
    const cols = 6;
    return [
      F('#111111'),
      ...Array.from({ length: cols }, (_, i): TemplateLayer => L('Woord', 'RITME', 80 + i * 158, 250 + i * 150, 142, 1400 - i * 150, 'Archivo Black', '#ffffff', { lgap: 0.02, quad: [[0, 1], [0, 0], [1, 0], [1, 1]] }, { design: optic('slats', { amount: 6 + i * 2, size: 22, vary: 70, angle: 0 }) })),
      T('Regel', 'Dansavond, vrijdag 21 uur', 540, 1700, 50, 'Archivo', '#ffffff', { b: true, al: 'center', max: 920 }),
    ];
  }),
];

const TYPE: Template[] = [
  make('slangencijfer', 'Schubbencijfer', 'poster', () => [
    F('#0a0a0a'),
    S(rays(700, 880, 570, 790, 84, 0.45), '#d9d9d9', { name: 'Krans' }),
    L('Cijfer achter', '7', 60, 90, 560, 1500, 'League Gothic', '#5c5c5c', { quad: [[0, 0], [1, 0], [0.72, 1], [0.1, 1]] }, { id: 'cijfer' }),
    ...[0, 1, 2, 3].map((i): TemplateLayer => LN(circle(700 + (i % 2 ? 40 : -40), 560 + i * 225, 420 - i * 22, 165), '#ffffff', 215, { name: `Ring ${i + 1}`, design: optic('scales', { amount: 60, size: 20 + i * 5, bulge: 55, angle: 12 + i * 9 }, ['#ffffff', '#0a0a0a']), style: { dropShadow: { opacity: 0.85, distance: 26, size: 50, angle: 90 }, innerShadow: { opacity: 0.8, distance: 0, size: 70 } } })),
    T('Titel', 'Nummer zeven', 80, 1740, 100, 'Archivo', '#ffffff', { b: true, tr: -0.04, max: 1240 }),
    T('Regel', 'Nachtconcert in het depot', 80, 1866, 44, 'Archivo', '#b5b5b5', { max: 860 }),
    naam(PW - 80, 1852, 64, '#ffffff', 'right'),
  ]),
  make('kleurbanden', 'Kleurbanden', 'poster', () => [
    F('#08080a'),
    L('Cijfer', '4', 70, 80, 1260, 1600, 'Archivo Black', '#ffffff'),
    { ...ART('lines', ['#0b1b6e', '#1f5cff', '#7a1fd1', '#e8252b', '#ff7a1a', '#ffd21a', '#2fae4a', '#0b0b12'], { angle: 48, scale: 90, warp: 12, seed: 5, grain: 8 }), clip: true, name: 'Banden' },
    LN([line(0, 560, PW, 560), line(0, 1230, PW, 1230), line(930, 0, 930, 1760), line(180, 0, 180, 1760)], '#08080a', 5, { name: 'Vouwlijnen', flex: true }),
    T('Titel', 'Vier dagen kleur', 70, 1760, 92, 'Archivo', '#ffffff', { b: true, tr: -0.04, max: 1000 }),
    T('Regel', '4 tot 7 maart, stadspark', 70, 1868, 44, 'Archivo', '#ffffff', { max: 860 }),
    naam(PW - 70, 1852, 64, '#ffffff', 'right'),
  ]),
  make('takken', 'Takken', 'poster', () => [
    F('#1c34b8'),
    S(coral(640, 1700, 1500, 11, 7), '#f3f5ff', { name: 'Takken', rule: 'nonzero' }),
    S(coral(1060, 1500, 900, 23, 6), '#f3f5ff', { name: 'Takken klein', rule: 'nonzero', op: 0.9 }),
    R(0, 1770, PW, 210, '#1c34b8', { name: 'Bodem' }),
    T('Titel', 'Onder\nwater', 80, 90, 210, 'Instrument Serif', '#f3f5ff', { tr: -0.03, ld: 0.92, max: 900 }),
    T('Regel', 'Tekeningen van koraal en wier\nTot 30 juni', 80, 1810, 42, 'Archivo', '#f3f5ff', { ld: 1.3, max: 860 }),
    naam(PW - 80, 1842, 62, '#f3f5ff', 'right'),
  ]),
  make('krantenaffiche', 'Krantenaffiche', 'poster', () => {
    const r = '#e3231b', b = '#1a4e8f', f = 'League Gothic', k = 'Special Gothic Expanded One';
    return [
      F('#ffc90b'),
      L('Boven', 'HET VERBORGEN VERHAAL', 50, 50, 1300, 110, k, r), L('Boven klein', 'WAT NIEMAND JE OVER DE BUURT VERTELDE', 50, 180, 1300, 40, 'Archivo Black', r),
      LN([line(50, 245, 1350, 245), line(690, 245, 690, 1660), line(50, 1660, 1350, 1660), line(50, 640, 690, 640), line(690, 760, 1350, 760)], r, 6, { name: 'Lijnen', flex: true }),
      L('Links 1', 'STRAAT\nVERHALEN', 50, 280, 600, 320, k, r, { gap: 0.08 }), L('Links 2', 'BUURT', 50, 680, 600, 260, 'Bowlby One', b),
      L('Links 3', 'NIEUW', 50, 980, 190, 640, f, r, { quad: [[0, 1], [0, 0], [1, 0], [1, 1]] }), L('Links 4', 'ONTDEK\nONTDEK\nONTDEK', 260, 980, 390, 640, f, r, { gap: 0.04, quad: [[0, 1], [0, 0], [1, 0], [1, 1]] }),
      L('Rechts 1', 'SAMEN', 730, 280, 620, 440, f, r), S(circle(1180, 500, 175), b, { name: 'Stip' }),
      L('Rechts 2', '1950', 730, 800, 620, 210, k, r), L('Rechts 3', 'WIJK', 730, 1040, 620, 150, k, r), L('Rechts 4', 'GEMAAKT', 730, 1220, 620, 400, f, r),
      L('Onder', 'EEN AVOND VERTELLEN', 50, 1700, 1300, 110, k, r), L('Onder klein', 'ZATERDAG 8 MEI OM 20 UUR IN DE BUURTZAAL', 50, 1840, 1300, 44, 'Archivo Black', b),
    ];
  }),
  make('stilte', 'Stilte', 'story', () => [
    F('#000000'),
    S([circle(540, 780, 34), circle(540, 1140, 34)], '#ffffff', { name: 'Punten' }),
    T('Woord', 'STILTE', 540, 960, 84, 'Archivo', '#ffffff', { b: true, al: 'center', v: 'mid', tr: 0.02, max: 900 }),
    T('Boven', 'Even niets', 70, 280, 30, 'Archivo', '#ffffff', { max: 500 }), T('Onder', 'Zondag, de hele dag', 70, 1600, 30, 'Archivo', '#ffffff', { max: 600 }),
  ]),
  make('kegelletters', 'Kegelletters', 'poster', () => [
    F('#b9bab6'),
    L('Tekst', 'WIE HET\nHOOGST\nKLIMT ZIET\nHET VERST\nEN VALT\nHET LANGST', 60, 60, 1280, 1660, 'League Gothic', '#f2451c', { fill: true, cone: 0.62, gap: 0.018, lgap: 0.01 }),
    S(circle(PW - 120, 1850, 60), '#f2451c', { name: 'Stip' }),
    T('Regel', 'Klimhal, elke dinsdag', 60, 1810, 60, 'Archivo', '#f2451c', { b: true, tr: -0.02, max: 900 }),
  ]),
  make('moire', 'Moiré', 'poster', () => [
    L('Titel', 'KIJK\nDAN\nGOED', 0, 0, PW, PH, 'Archivo Black', '#3f8f6b', { gap: 0.03 }, { design: optic('moire', { amount: 100, size: 22, angle: 45, thick: 50, paper: 1 }, ['#57d39b', '#2b4a78', '#07080c']) }),
    R(0, 1830, PW, 150, '#07080c', { name: 'Balk' }),
    T('Regel', 'Beelden die bewegen terwijl ze stilstaan', 70, 1882, 46, 'Archivo', '#57d39b', { b: true, tr: -0.01, max: 960 }), naam(PW - 70, 1872, 62, '#57d39b', 'right'),
  ]),
  make('gescheurd', 'Gescheurd', 'poster', () => {
    const r = rng(8), edge: Vec[] = Array.from({ length: 34 }, (_, i): Vec => [760 - i * 9 + Math.sin(i * 0.55) * 60 + (r() - 0.5) * 46, -20 + i * 62]);
    const right = edge.map(([x, y]): Vec => [x + 34 + Math.abs(Math.sin(y * 0.004)) * 70, y]);
    return [
      F('#f1f1ef'),
      L('Woord links', 'Vandaag', -60, 20, 1080, 1940, 'Archivo', '#101010', { rep: 9, gap: 0.02 }, { b: true }),
      S(poly([...right, [1440, 2060], [1440, -20]]), '#e4e4e1', { name: 'Blad rechts', flex: true, style: { innerShadow: { opacity: 0.4, distance: 10, size: 40, angle: 180 } } }),
      L('Woord rechts', 'Morgen', 560, 20, 900, 1940, 'Archivo', '#101010', { rep: 9, gap: 0.02, quad: [[1, 1], [0, 1], [0, 0], [1, 0]] }, { b: true, clip: true }),
      S(poly([...edge, ...[...right].reverse()]), '#0c0c0d', { name: 'Scheur', flex: true, style: { dropShadow: { opacity: 0.45, distance: 0, size: 30 } } }),
    ];
  }),
  make('stempelvormen', 'Stempelvormen', 'post', () => {
    const w = '#f4f2ec', p = '#f0398f', bg = '#1b1b1c', c = (i: number, j: number): Vec => [200 + i * 340, 215 + j * 340];
    const cell: [number, number, SubPath, string][] = [];
    const add = (i: number, j: number, n: number, deep: number, col: string, turn = 0) => { const [x, y] = c(i, j); cell.push([i, j, lobes(x, y, 160, 160, n, deep, turn), col]); };
    add(0, 0, 4, 0.34, w, 1); add(1, 0, 8, 0.2, p); add(2, 0, 3, 0.4, w); add(0, 1, 6, 0.28, p); add(1, 1, 5, 0.3, w); add(2, 1, 4, 0.5, p); add(0, 2, 12, 0.14, w); add(1, 2, 3, 0.3, p, 3); add(2, 2, 7, 0.32, w);
    const word = 'VORM'.split('');
    return [
      F(bg), ...pin(540, 555, S(cell.filter((x) => x[3] === w).map((x) => x[2]), w, { name: 'Witte vormen' }), S(cell.filter((x) => x[3] === p).map((x) => x[2]), p, { name: 'Roze vormen' }),
      ...word.map((t, i): TemplateLayer => { const [x, y] = c(...([[0, 0], [2, 0], [1, 1], [2, 2]] as [number, number][])[i]); return T(`Letter ${i + 1}`, t, x, y, 170, 'Archivo Black', bg, { al: 'center', v: 'mid' }); }),
      S([circle(540, 215, 48), circle(200, 555, 48), circle(880, 555, 34), circle(540, 895, 40)], bg, { name: 'Gaten' })),
      T('Titel', 'Vormen snijden', 50, 1130, 100, 'Archivo', w, { b: true, tr: -0.04, max: 980 }), T('Regel', 'Atelier, zaterdag 10 tot 16 uur', 50, 1262, 38, 'Archivo', p, { b: true, max: 700 }), naam(1030, 1250, 56, w, 'right'),
    ];
  }),
  make('krabbel', 'Krabbel', 'post', () => {
    const r = rng(12), dots = Array.from({ length: 90 }, () => circle(r() * 1080, r() * 1350, 1 + r() * r() * 7));
    return [
      F('#20230f'), S(dots, '#f0ff3c', { name: 'Spetters', op: 0.55, flex: true }),
      T('Titel', 'ergens in\nde nacht', 540, 470, 210, 'Reenie Beanie', '#f0ff3c', { rot: 9, al: 'center', ld: 0.9, max: 900 }),
      T('Regel', 'gedichten en slaapliedjes', 540, 1190, 62, 'Reenie Beanie', '#f0ff3c', { rot: -2, al: 'center', max: 900 }),
    ];
  }),
  make('echo', 'Echo', 'poster', () => [
    F('#e7e7e5'),
    L('Titel', 'GEHEUGEN', 100, 1240, 1200, 380, 'Special Gothic Expanded One', '#1a1a1a', {}, { design: optic('echo', { amount: 100, size: 62, angle: 90, thick: 14, paper: 1 }, ['#2a2a2a']) }),
    T('Regel', 'Wat blijft er hangen?', 100, 1748, 60, 'Archivo', '#1a1a1a', { b: true, tr: -0.02, max: 900 }), T('Wanneer', 'Lezing, 3 juni, 20 uur', 100, 1836, 44, 'Archivo', '#1a1a1a', { max: 800 }),
    naam(PW - 100, 1826, 62, '#1a1a1a', 'right'),
  ]),
  make('warmtebeeld', 'Warmtebeeld', 'post', () => [
    F('#f2f1ef'),
    ...pin(540, 675,
    G(170, 260, 740, 830, { name: 'Gloed rood', oval: true, blur: 130, c: '#e8112d', flex: false }), G(300, 400, 480, 600, { name: 'Gloed roze', oval: true, blur: 110, c: '#ff3fa4', flex: false }), G(390, 610, 300, 340, { name: 'Gloed geel', oval: true, blur: 100, c: '#ffe02b', flex: false }),
    LN([0, 1, 2, 3, 4].map((i) => curve([[330 + i * 105, 200], [345 + i * 100, 480 + (i % 2) * 130], [350 + i * 95, 760 - (i % 3) * 90]])), '#ffffff', 22, { name: 'Kralen', round: true, dash: [0.1, 1.7] as [number, number] }),
    L('Rond', 'steeds sneller vooruit, steeds verder van huis, en ondertussen ', -40, 95, 1160, 1160, 'TeX Gyre Heros', '#141414', { ring: { from: -30, to: 325, inner: 0.76, outer: 0.88 } }, { b: true, flex: false }),
    T('Midden', 'adem\nin', 540, 675, 120, 'TeX Gyre Heros', '#141414', { b: true, al: 'center', v: 'mid', tr: -0.05, ld: 0.9, max: 420 })),
    naam(540, 1262, 50, '#141414', 'center'),
  ]),
  make('blauwe-waas', 'Blauwe waas', 'poster', () => {
    const row = (i: number, t: string, x: number, w: number): TemplateLayer => L(`Regel ${i + 1}`, t, x, 70 + i * 288, w, 250, 'Archivo Black', '#1a2bff', {}, { design: ['glitch', 'smear', { amount: 60 + i * 5, size: 45, split: 0, noise: 12 }, ['#1a2bff', '#0510c0']] });
    return [
      F('#03030f'),
      row(0, 'TRAAG', 60, 1000), row(1, 'VOORUIT', 260, 1090), row(2, 'DROOM', 60, 880), row(3, 'VERDER', 380, 970), row(4, 'BLAUW', 60, 1080), row(5, 'NACHT', 300, 1050),
      T('Regel', 'Elektronische muziek tot de ochtend', 60, 1872, 46, 'Archivo', '#5b68ff', { b: true, id: 'uitleg', max: 960 }), naam(PW - 60, 1862, 62, '#5b68ff', 'right'),
    ];
  }),
  make('handschrift', 'Handschrift', 'poster', () => [
    F('#f7ec3a'),
    L('Tekst', 'EEN HALF BROOD,\nTWEE EIEREN,\nEEN POT JAM\nVAN VORIG JAAR\nEN NOG EEN\nHELE ZONDAG\nVOOR ONS\nALLEEN.', 80, 90, 1240, 1560, 'Archivo Narrow', '#171509', { keep: true, gap: 0.045, wob: 0.6, jit: 0.22, seed: 3 }, { al: 'left' }),
    T('Regel', 'Ontbijt op bed, een kookboek', 80, 1800, 52, 'Archivo', '#171509', { b: true, tr: -0.02, max: 900 }), naam(PW - 80, 1790, 64, '#171509', 'right'),
  ]),
  make('cijfer-lijnen', 'Cijfer met lijnen', 'poster', () => [
    F('#4a2bff'),
    L('Cijfer', '2', 230, 270, 940, 1350, 'Rubik Mono One', '#ff2e93'),
    LN([line(620, 120, 620, 1800), line(130, 610, 780, 610), line(620, 1800, 1260, 520), line(780, 520, 1260, 520)], '#ffffff', 9, { name: 'Lijnen' }),
    T('Linksboven', 'Deel twee', 70, 70, 40, 'Archivo', '#ffffff', { b: true, max: 500 }), T('Rechtsonder', '24 en 25 april', PW - 70, 1872, 40, 'Archivo', '#ffffff', { b: true, al: 'right', max: 600 }), naam(70, 1856, 60, '#ffffff'),
  ]),
  make('stoffen-letters', 'Stoffen letters', 'post', () => [
    { k: 'sky', sky: 'fair' },
    L('Titel', 'ZACHT\nALS\nEEN\nWOLK', 90, 80, 900, 1010, 'Chango', '#e2574c', { gap: 0.045, keep: true, jit: 0.5, seed: 9 }, { design: ['solid', 'fabric', { shadow: 45 }, ['#d8452f', '#fff1e6']] }),
    T('Links', 'nieuw', 80, 1150, 70, 'Alfa Slab One', '#b3261a', { rot: -8, max: 380 }), T('Rechts', 'beddengoed', 1000, 1190, 70, 'Alfa Slab One', '#b3261a', { rot: 5, al: 'right', max: 520 }),
    naam(540, 1276, 46, '#ffffff', 'center'),
  ]),
];

export const MORE: Template[] = [...GLASS, ...TYPE];
