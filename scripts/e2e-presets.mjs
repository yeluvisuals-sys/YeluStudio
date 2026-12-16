// End-to-end test fase 4: voorinstellingen in het RAW-venster (sidecar overnemen, Lightroom-presets
// importeren, toepassen, eigen preset bewaren en verwijderen). De presets maakt deze test zelf.
// Gebruik: xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-presets.mjs <bestand.ARW>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ok, failed, shot, tmp } from './e2e-lib.mjs';

const src = path.resolve(process.argv[2] ?? '');
if (!fs.existsSync(src)) throw new Error('geef een RAW-bestand mee');

// testbestanden: een kopie van de RAW met een eigen sidecar, en drie presets
const dir = path.join(tmp, 'presets');
fs.mkdirSync(path.join(dir, 'Mijn looks'), { recursive: true });
const raw = path.join(dir, 'Test.ARW');
fs.copyFileSync(src, raw);
const xmp = (name, body, group = 'Mijn looks') => `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" crs:Version="15.0" crs:ProcessVersion="11.0" ${name ? `crs:Name="${name}"` : ''} ${name && group ? `crs:Group="${group}"` : ''} ${body}/>
</rdf:RDF></x:xmpmeta>`;
fs.writeFileSync(path.join(dir, 'Test.xmp'), xmp('', 'crs:Exposure2012="+1.50" crs:Saturation="-100" crs:HasSettings="True"'));
const p1 = path.join(dir, 'Mijn looks', 'Donker.xmp');
fs.writeFileSync(p1, xmp('Donker en koel', 'crs:Exposure2012="-1.20" crs:Temperature="4000" crs:Tint="0" crs:WhiteBalance="Custom" crs:HasSettings="True"'));
const p2 = path.join(dir, 'Warm.lrtemplate');
fs.writeFileSync(p2, `s = { id = "X", internalName = "Warm", title = "Warm oud", type = "Develop",
  value = { settings = { Exposure2012 = 0.4, Vibrance = 30, SaturationAdjustmentRed = 20, ToneCurvePV2012 = { 0, 0, 128, 150, 255, 255, }, }, uuid = "X", }, version = 0, }`);
const zipDir = path.join(dir, 'zip', 'Pakket');
fs.mkdirSync(zipDir, { recursive: true });
fs.writeFileSync(path.join(zipDir, 'Een.xmp'), xmp('Pakket een', 'crs:Contrast2012="+40" crs:HasSettings="True"', ''));
fs.writeFileSync(path.join(zipDir, 'Twee.xmp'), xmp('Pakket twee', 'crs:Clarity2012="+30" crs:HasSettings="True"', ''));
const p3 = path.join(dir, 'pakket.zip');
execFileSync('python3', ['-c', 'import shutil,sys;shutil.make_archive(sys.argv[1][:-4],"zip",sys.argv[2])', p3, path.join(dir, 'zip')]);

const { app, win, errors } = await launch();
const ev = (fn, arg) => win.evaluate(fn, arg);
const RD = '.raw-dialog';
const stats = () =>
  ev(() => {
    const c = document.querySelector('.raw-preview canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 16) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
    return [r / n, g / n, b / n];
  });
const settled = async () => {
  await win.waitForTimeout(400);
  await win.waitForFunction(() => document.querySelector('.raw-badges .badge')?.textContent !== 'Bezig…', null, { timeout: 120000 });
  await win.waitForTimeout(200);
};
const spread = (s) => Math.max(...s) - Math.min(...s);
const num = (label) => win.locator(`${RD} .slider:has(.slider-label:text-is("${label}")) input[type=number]`).first().inputValue().then(Number);
win.on('dialog', (d) => d.accept());

try {
  ev((p) => window.__yelu.openFiles([p]), raw).catch(() => {});
  await win.waitForSelector(`${RD} .raw-preview canvas`, { timeout: 120000 });
  await settled();
  const s0 = await stats();

  // 1. sidecar naast de RAW
  const take = win.locator(`${RD} .preset-sidecar button`, { hasText: 'Overnemen' });
  await take.waitFor({ timeout: 20000 });
  ok(true, 'Lightroom-instellingen naast het bestand worden gevonden');
  await take.click();
  await settled();
  const s1 = await stats();
  ok(Math.abs((await num('Belichting')) - 1.5) < 0.01, 'belichting +1,5 overgenomen uit de sidecar');
  ok(s1[1] > s0[1] + 10 && spread(s1) < 3, `sidecar maakt lichter en zwart-wit (${s0[1].toFixed(0)} → ${s1[1].toFixed(0)}, kleurverschil ${spread(s1).toFixed(1)})`);
  await shot(win, 'presets-01-sidecar');

  // 2. importeren (het bestandsvenster wordt hier vervangen door een vaste keuze)
  await app.evaluate(({ dialog }, files) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
  }, [p1, p2, p3]);
  await win.locator(`${RD} button`, { hasText: 'Importeren…' }).click();
  await win.locator(`${RD} .preset-name`, { hasText: 'Pakket twee' }).waitFor({ timeout: 20000 });
  const names = await win.locator(`${RD} .preset-name`).allTextContents();
  ok(['Donker en koel', 'Warm oud', 'Pakket een', 'Pakket twee'].every((n) => names.includes(n)), `vier presets geïmporteerd (xmp, lrtemplate, zip): ${names.join(', ')}`);
  const groups = await win.locator(`${RD} .preset-list summary`).allTextContents();
  ok(groups.some((g) => g.startsWith('Mijn looks')) && groups.some((g) => g.startsWith('Pakket')), `groepen uit de presets en de zip: ${groups.join(' | ')}`);

  // 3. toepassen
  await win.locator(`${RD} .preset-name`, { hasText: 'Donker en koel' }).click();
  await settled();
  const s2 = await stats();
  ok(Math.abs((await num('Belichting')) + 1.2) < 0.01 && (await num('Temperatuur')) === 4000, 'preset zet belichting −1,2 en 4000 K');
  ok(s2[1] < s1[1] - 10, `preset maakt donkerder (${s1[1].toFixed(0)} → ${s2[1].toFixed(0)})`);
  ok(Math.abs((await num('Verzadiging')) + 100) < 0.01, 'wat de preset niet noemt (verzadiging) blijft staan');
  await win.locator(`${RD} .preset-name`, { hasText: 'Warm oud' }).click();
  await settled();
  ok(Math.abs((await num('Levendigheid')) - 30) < 0.01 && Math.abs((await num('Belichting')) - 0.4) < 0.01, 'lrtemplate zet levendigheid op 30 en belichting op 0,4');
  const pc = await ev(() => document.querySelector('.raw-dialog .preset-note')?.textContent ?? '');
  ok(pc.includes('Warm oud'), `melding na toepassen: "${pc}"`);
  await shot(win, 'presets-02-toegepast');

  // 4. eigen preset bewaren, opnieuw toepassen, verwijderen
  await win.locator(`${RD} button`, { hasText: 'Huidige bewaren…' }).click();
  await win.locator(`${RD} .preset-save input`).first().fill('Mijn test');
  await win.locator(`${RD} .preset-save button[type=submit]`).click();
  await win.locator(`${RD} .preset-name`, { hasText: 'Mijn test' }).waitFor({ timeout: 10000 });
  ok(true, 'eigen preset bewaard in de lijst');
  await win.locator(`${RD} button`, { hasText: 'Standaard' }).click();
  await settled();
  await win.locator(`${RD} .preset-name`, { hasText: 'Mijn test' }).click();
  await settled();
  ok(Math.abs((await num('Belichting')) - 0.4) < 0.01, 'eigen preset zet de belichting terug op 0,4');
  const stored = await ev(() => window.yelu.presetList());
  ok(stored.length === 5 && !('geometry' in stored.find((p) => p.name === 'Mijn test').settings), `5 presets bewaard, eigen preset zonder lens/perspectief`);
  await win.locator(`${RD} .preset-row:has(.preset-name:text-is("Mijn test")) .preset-del`).click({ force: true });
  await win.waitForFunction(() => ![...document.querySelectorAll('.raw-dialog .preset-name')].some((b) => b.textContent === 'Mijn test'), null, { timeout: 10000 });
  ok((await ev(() => window.yelu.presetList())).length === 4, 'eigen preset verwijderd');

  // 5. kapot bestand geeft een nette melding
  const bad = path.join(dir, 'kapot.xmp');
  fs.writeFileSync(bad, '<x:xmpmeta><rdf:RDF><rdf:Description crs:Exposure2012="');
  const r = await ev((p) => window.yelu.presetImportFiles([p]), bad);
  ok(r.added.length === 0 && r.errors.length === 1, `kapot bestand: ${r.errors[0]}`);
  ok(errors.length === 0, 'geen fouten in de console' + (errors.length ? ': ' + errors.join(' | ') : ''));
} catch (e) {
  ok(false, 'onverwachte fout: ' + (e?.stack ?? e));
  await shot(win, 'presets-fout').catch(() => {});
} finally {
  await app.close();
}
process.exit(failed() ? 1 : 0);
