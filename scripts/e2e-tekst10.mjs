// Fase 10 blok 5: tekstopmaak, buigen, stijlen, spelling en tekst naar vorm.
// Gebruik: xvfb-run -a node scripts/e2e-tekst10.mjs <foto.jpg>
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ok, shot, tmp, docToPage } from './e2e-lib.mjs';
import { suite } from './e2e-suite10.mjs';

const wit = path.join(tmp, 'wit.png');
execFileSync('python3', ['-c', `import sys;from PIL import Image;Image.new('RGB',(1600,1000),(255,255,255)).save(sys.argv[1])`, wit]);

await suite('tekst10', async ({ win, ev, change, run, open }) => {
  await win.setViewportSize({ width: 1536, height: 816 }).catch(() => {});
  await open(wit);
  const add = (o) => change(() => ev(async (o) => { const d = window.__yelu.activeDoc(); const T = await window.__yelu.textOps(); await T.addTextLayer(d, { content: 'Hallo', x: 200, y: 200, font: 'Montserrat', size: 80, bold: false, italic: false, color: '#000000', align: 'left', leading: 1.2, tracking: 0, vertical: false, ...o }); }, o));
  const L = () => ev(() => { const l = window.__yelu.activeDoc().activeLayer; return { text: l.text, shape: l.shape && { kind: l.shape.kind, n: l.shape.subs?.length }, b: l.smart?.bounds, name: l.name }; });
  const P = '.text-props';
  const tog = (t) => win.locator(`button[title*="${t}"]`).first();
  /** Eerste en laatste kolom met inkt tussen twee rijen (documentpixels). */
  const ink = (y0, y1) => ev(async ([y0, y1]) => {
    const d = window.__yelu.activeDoc(); let min = 1e9, max = -1;
    for (let y = y0; y <= y1; y += 5) for (let x = 190; x < 730; x += 3) {
      if (x > 330 && x < 660) continue; // alleen de randen zijn van belang
      const c = await d.compositor.samplePixel(d.program, x, y);
      if (c[0] < 0.5) { min = Math.min(min, x); max = Math.max(max, x); }
    }
    return [min, max];
  }, [y0, y1]);

  // ---- teken ----
  await add({});
  await win.waitForSelector(P);
  const b0 = (await L()).b;
  await change(() => tog('All Caps').click());
  const b1 = (await L()).b;
  ok(b1.w > b0.w * 1.15 && (await L()).text.content === 'Hallo', `hoofdletters: breder, tekst zelf blijft (${b0.w} → ${b1.w})`);
  await change(() => tog('Small Caps').click());
  const b2 = (await L()).b;
  ok(b2.w > b0.w && b2.w < b1.w, `kleine kapitalen (${b2.w})`);
  await change(() => tog('Small Caps').click());
  await change(() => tog('Underline').click());
  ok((await L()).b.h > b0.h, 'onderstreept');
  await change(() => tog('Underline').click());
  await change(() => tog('Superscript').click());
  ok((await L()).b.h < b0.h * 0.75, 'superscript is kleiner');
  await change(() => tog('Superscript').click());
  await change(async () => { const f = win.locator(`${P} label[title*="Horizontal Scale"]`).locator('input[type=number]').first(); await f.fill('200'); await f.press('Enter'); });
  ok(Math.abs((await L()).b.w / b0.w - 2) < 0.06, `letterbreedte 200 % (${(await L()).b.w})`);
  await shot(win, 'tekst10-01-teken');
  await run('edit.undo');

  // ---- letterfuncties van een meegeleverd lettertype ----
  await change(() => ev(async () => { const d = window.__yelu.activeDoc(); const T = await window.__yelu.textOps(); await T.updateTextLayer(d, d.activeLayer.id, { ...d.activeLayer.text, font: 'Montserrat', content: 'Hallo 1234' }); }));
  await win.locator(`${P} summary`).click();
  await win.waitForSelector('.feat-list input', { timeout: 20000 });
  const feats = await win.locator('.feat-list label').allInnerTexts();
  ok(feats.length > 2, `letterfuncties gelezen: ${feats.slice(0, 6).join(', ')}`);
  const w1 = (await L()).b.w;
  await change(() => win.locator('.feat-list input').first().click());
  ok(!!(await L()).text.feat, `functie aan (${(await L()).text.feat}, ${w1} → ${(await L()).b.w})`);
  await run('edit.undo');
  await run('edit.undo');
  await win.locator(`${P} summary`).click();

  // ---- buigen ----
  await change(() => win.locator('select[aria-label="Tekst buigen"]').selectOption('arc'));
  const arc = await L();
  ok(arc.text.warp?.style === 'arc' && arc.b.h > b0.h * 1.2, `boog (${b0.h} → ${arc.b.h} hoog)`);
  await shot(win, 'tekst10-02-boog');
  // opnieuw typen kan
  await ev(() => window.__yelu.setUi({ tool: 'text' }));
  await win.mouse.click(...(await docToPage(win, arc.b.x + arc.b.w / 2, arc.b.y + arc.b.h / 2)));
  await win.waitForFunction(() => document.querySelector('.text-box')?.contains(document.activeElement));
  await win.keyboard.press('End');
  await win.keyboard.type('!');
  await win.waitForFunction(() => document.querySelector('.text-box')?.textContent.includes('!') || document.querySelector('.text-box textarea')?.value.includes('!'));
  await change(() => win.locator('.options-bar button:has-text("Toepassen")').click());
  ok((await L()).text.content.includes('!') && (await L()).text.warp?.style === 'arc', 'gebogen tekst verder getypt');
  // naar vorm, en terug
  await run('text.toShape');
  const sh = await L();
  ok(sh.shape?.kind === 'path' && !sh.text && Math.abs(sh.b.w - arc.b.w) < arc.b.w * 0.2, `gebogen tekst is een vorm (${sh.shape?.n} contouren)`);
  await shot(win, 'tekst10-03-vorm');
  await run('edit.undo');
  await run('layer.toPath');
  ok(await ev(() => window.__yelu.activeDoc().activePath?.subpaths.length > 4), 'tekst naar pad');
  await run('edit.undo');
  await run('edit.delete').catch(() => {});

  // ---- alinea ----
  await ev(() => { const d = window.__yelu.activeDoc(); d.setLayerProps(d.activeLayer.id, { visible: false }, 'weg'); });
  const lap = 'De fotografe bewerkt haar vakantiefoto’s met veel verantwoordelijkheidsgevoel en onvoorstelbare nauwkeurigheid tijdens regenachtige zondagnamiddagen aan zee.';
  await add({ content: lap, size: 40, box: 520, x: 200, y: 200 });
  const rag = (await L()).b;
  const lines = () => ev(() => Math.round(window.__yelu.activeDoc().activeLayer.smart.bounds.h / 48));
  const n0 = await lines();
  await change(() => tog('Justify Last Left').click());
  const [l0, r0] = await ink(205, 235);
  ok(l0 < 212 && r0 > 700 && r0 <= 724, `uitgevuld: eerste regel loopt van ${l0} tot ${r0}`);
  await change(() => win.locator('select[aria-label="Woorden afbreken"]').selectOption('nl'));
  const n1 = await lines();
  ok(n1 < n0, `met afbreken minder regels (${n0} → ${n1})`);
  await shot(win, 'tekst10-04-uitgevuld');
  const field = async (en, v) => change(async () => { const f = win.locator(`label[title*="${en}"]`).locator('input[type=number]').first(); await f.fill(String(v)); await f.press('Enter'); });
  await field('Indent First Line', 80);
  const [l1] = await ink(205, 235);
  ok(Math.abs(l1 - 280) < 12, `eerste regel springt in (${l1})`);
  const over = await ev(() => { const d = document.querySelector('.text-props').closest('.dock, .right-dock, aside') ?? document.body; return d.scrollWidth - d.clientWidth; });
  ok(over <= 1, `paneel niet te breed (${over})`);

  // ---- stijlen ----
  await win.locator('input[aria-label="Naam voor een nieuwe stijl"]').fill('Broodtekst');
  await change(() => win.locator('.style-row:has(select[aria-label="Alineastijl"]) button').first().click());
  ok(await ev(() => window.__yelu.activeDoc().state.textStyles?.[0]?.name === 'Broodtekst'), 'alineastijl bewaard');
  await add({ content: 'Andere tekst', x: 900, y: 500, box: 400, size: 30 });
  await change(() => win.locator('select[aria-label="Alineastijl"]').selectOption({ label: 'Broodtekst' }));
  ok((await L()).text.indent === 80 && (await L()).text.align === 'justify' && (await L()).text.size === 40, 'stijl op een andere tekst toegepast');
  await change(() => tog('Center Text').click());
  await change(() => win.locator('button[title*="Redefine Style"]').last().click());
  ok(await ev(() => { const t = window.__yelu.activeDoc().state.layers.filter((l) => l.text?.ps); return t.length === 2 && t.every((l) => l.text.align === 'center'); }), 'stijl bijgewerkt: beide teksten veranderen mee');
  await run('edit.undo');
  ok(await ev(() => window.__yelu.activeDoc().state.layers.filter((l) => l.text?.ps && l.text.align === 'justify').length === 1), 'in één stap ongedaan');

  // ---- spelling ----
  await add({ content: 'Een mooie fotto van de zee', x: 200, y: 800, size: 50 });
  await ev(() => void window.__yelu.run('text.spell'));
  await win.waitForSelector('.spell mark', { timeout: 60000 });
  const seen = [];
  for (let i = 0; i < 6; i++) {
    const w = await win.locator('.spell mark').innerText().catch(() => null);
    if (!w) break;
    seen.push(w);
    if (w === 'fotto') break;
    await win.locator('.spell button:has-text("Altijd overslaan")').click();
    await win.waitForTimeout(200);
  }
  ok(seen.includes('fotto'), `spelfout gevonden (${seen.join(', ')})`);
  await win.waitForSelector('.spell [aria-label="Voorstellen"] button', { timeout: 60000 });
  const opts = await win.locator('.spell [aria-label="Voorstellen"] button').allInnerTexts();
  ok(opts.includes('foto'), `voorstellen: ${opts.join(', ')}`);
  await shot(win, 'tekst10-05-spelling');
  await win.locator('.spell input').first().fill('foto');
  await change(() => win.locator('.spell button.primary').click());
  ok(await ev(() => window.__yelu.activeDoc().state.layers.some((l) => l.text?.content === 'Een mooie foto van de zee')), 'fout verbeterd');
  await win.locator('.spell button:has-text("Sluiten")').click();
  void rag;
});
