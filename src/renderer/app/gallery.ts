// Klantgalerij: een map met webfoto's en één index.html die de klant zonder internet opent.
// De klant kiest favorieten en schrijft opmerkingen; "Keuze bewaren" maakt een klein .json-bestand
// dat de klant terugstuurt. YeluStudio leest dat in en zet vlaggen en opmerkingen in de bibliotheek.
// Er wordt niets geüpload: jij beslist zelf hoe je de map deelt.
import type { LibraryData, LibraryItem } from '../../shared/api';
import type { ExportPreset } from '../../shared/api';
import { runBatch } from './actions';
import { safeName } from './automation';

export interface GalleryPhoto { file: string; original: string }
export interface GalleryChoice { gallery: string; title: string; client: string; picks: { original: string; file: string; note: string }[] }

const base = (p: string) => p.split(/[\\/]/).pop() ?? p;
const sep = (p: string) => (p.includes('\\') ? '\\' : '/');
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** De zelfstandige galerijpagina (geen externe bestanden of scripts). */
export function galleryHtml(o: { id: string; title: string; message: string; photos: GalleryPhoto[] }): string {
  const data = JSON.stringify(o).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(o.title)}</title>
<style>
*{box-sizing:border-box}body{margin:0;font:15px/1.45 system-ui,sans-serif;background:#1e1e1e;color:#e6e6e6}
header{padding:24px 28px 8px}h1{margin:0 0 6px;font-size:24px;font-weight:600}header p{margin:0 0 12px;color:#b8b8b8;max-width:70ch;white-space:pre-wrap}
.bar{position:sticky;top:0;z-index:2;display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:10px 28px;background:#262626;border-bottom:1px solid #333}
.bar input{background:#1a1a1a;border:1px solid #444;color:#eee;padding:6px 8px;border-radius:4px}
button{background:#3a3a3a;color:#eee;border:1px solid #4a4a4a;border-radius:4px;padding:6px 12px;font:inherit;cursor:pointer}button.primary{background:#2f6fb0;border-color:#2f6fb0}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px;padding:20px 28px}
.cell{background:#262626;border:2px solid transparent;border-radius:6px;overflow:hidden}.cell.on{border-color:#e0b34a}
.cell img{display:block;width:100%;aspect-ratio:3/2;object-fit:contain;background:#151515;cursor:zoom-in}
.row{display:flex;align-items:center;gap:8px;padding:6px 8px}.row span{flex:1;font-size:12px;color:#aaa;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.heart{font-size:18px;padding:2px 10px}.cell.on .heart{background:#e0b34a;color:#222;border-color:#e0b34a}
textarea{width:calc(100% - 16px);margin:0 8px 8px;min-height:34px;background:#1a1a1a;border:1px solid #3a3a3a;color:#ddd;border-radius:4px;font:13px system-ui;resize:vertical}
#big{position:fixed;inset:0;background:rgba(0,0,0,.92);display:none;align-items:center;justify-content:center;z-index:5}#big img{max-width:96vw;max-height:92vh}
#big.on{display:flex}#count{color:#e0b34a}
</style></head><body>
<header><h1 id="t"></h1><p id="m"></p></header>
<div class="bar"><label>Uw naam <input id="client" placeholder="naam"></label><span id="count"></span>
<button id="only">Alleen favorieten</button><button class="primary" id="save">Keuze bewaren</button></div>
<div class="grid" id="g"></div><div id="big"><img alt=""></div>
<script id="data" type="application/json">${data}</script>
<script>
const D=JSON.parse(document.getElementById('data').textContent),K='yelu-galerij-'+D.id;
let S={client:'',picks:{},notes:{}};try{Object.assign(S,JSON.parse(localStorage.getItem(K)||'{}'))}catch(e){}
const save=()=>{try{localStorage.setItem(K,JSON.stringify(S))}catch(e){}count()};
document.getElementById('t').textContent=D.title;document.getElementById('m').textContent=D.message;
const client=document.getElementById('client');client.value=S.client;client.oninput=()=>{S.client=client.value;save()};
const g=document.getElementById('g'),big=document.getElementById('big');let only=false;
function count(){const n=Object.values(S.picks).filter(Boolean).length;document.getElementById('count').textContent=n+' van '+D.photos.length+' gekozen'}
D.photos.forEach((p,i)=>{const c=document.createElement('div');c.className='cell'+(S.picks[p.original]?' on':'');c.dataset.o=p.original;
const im=document.createElement('img');im.loading='lazy';im.src='fotos/'+encodeURIComponent(p.file);im.alt=p.original;im.onclick=()=>{big.querySelector('img').src=im.src;big.classList.add('on')};
const r=document.createElement('div');r.className='row';const s=document.createElement('span');s.textContent=(i+1)+'. '+p.original;
const h=document.createElement('button');h.className='heart';h.title='Favoriet';h.textContent='\\u2665';h.onclick=()=>{S.picks[p.original]=!S.picks[p.original];c.classList.toggle('on',!!S.picks[p.original]);save();filter()};
const t=document.createElement('textarea');t.placeholder='Opmerking (bv. iets wegwerken)';t.value=S.notes[p.original]||'';t.oninput=()=>{S.notes[p.original]=t.value;save()};
r.append(s,h);c.append(im,r,t);g.append(c)});
big.onclick=()=>big.classList.remove('on');
function filter(){g.querySelectorAll('.cell').forEach(c=>c.style.display=!only||S.picks[c.dataset.o]?'':'none')}
document.getElementById('only').onclick=e=>{only=!only;e.target.textContent=only?'Alle foto\\'s':'Alleen favorieten';filter()};
document.getElementById('save').onclick=()=>{const out={gallery:D.id,title:D.title,client:S.client,picks:D.photos.filter(p=>S.picks[p.original]||(S.notes[p.original]||'').trim()).map(p=>({original:p.original,file:p.file,favorite:!!S.picks[p.original],note:(S.notes[p.original]||'').trim()}))};
const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(out,null,1)],{type:'application/json'}));a.download='keuze-'+(S.client||'klant').replace(/[^\\w-]+/g,'_')+'.json';a.click();
alert('Uw keuze is bewaard als '+a.download+' in uw map Downloads. Stuur dat bestand terug naar de fotograaf.')};
count();
</script></body></html>`;
}

/** Maakt de galerij: <map>/<titel>/fotos/*.jpg + index.html. Geeft de map terug. */
export async function makeGallery(o: { files: string[]; title: string; message: string; preset: ExportPreset; outDir: string }) {
  const api = window.yelu;
  const root = `${o.outDir}${o.outDir.endsWith(sep(o.outDir)) ? '' : sep(o.outDir)}${safeName(o.title) || 'Galerij'}`;
  if (await api.pathExists(root)) throw new Error(`De map ${base(root)} bestaat al. Kies een andere titel of map.`);
  const fotos = root + sep(root) + 'fotos';
  await api.makeDir(fotos);
  const preset: ExportPreset = { ...o.preset, format: 'jpeg', suffix: '' };
  const res = await runBatch({ files: o.files, raw: { mode: 'sidecar' }, actionId: null, presets: [preset], outDir: fotos, subfolders: false, saveProject: false });
  const failed = new Set(res.failed.map((f) => f.file));
  const okFiles = o.files.filter((f) => !failed.has(f)).slice(0, res.written.length);
  const photos = okFiles.map((f, i) => ({ original: base(f), file: base(res.written[i]) }));
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  await api.writeText(root + sep(root) + 'index.html', galleryHtml({ id, title: o.title, message: o.message, photos }));
  return { root, photos, res };
}

/** Leest een keuzebestand; gooit een begrijpelijke fout bij iets anders. */
export function parseChoice(text: string): GalleryChoice & { picks: { original: string; file: string; note: string; favorite?: boolean }[] } {
  let j: any;
  try { j = JSON.parse(text); } catch { throw new Error('Dit is geen keuzebestand van een klantgalerij.'); }
  if (!j || !Array.isArray(j.picks) || typeof j.gallery !== 'string') throw new Error('Dit is geen keuzebestand van een klantgalerij.');
  const picks = j.picks.filter((p: any) => p && typeof p.original === 'string').map((p: any) => ({ original: String(p.original), file: String(p.file ?? ''), note: String(p.note ?? '').slice(0, 2000), favorite: p.favorite !== false }));
  return { gallery: j.gallery, title: String(j.title ?? ''), client: String(j.client ?? '').slice(0, 200), picks };
}

/**
 * Zet de keuze in de bibliotheek: favorieten krijgen de vlag Kiezen en het trefwoord "klantkeuze",
 * opmerkingen komen bij de foto. Gezocht wordt op bestandsnaam onder de gegeven paden.
 */
export function applyChoice(d: LibraryData, paths: string[], c: ReturnType<typeof parseChoice>) {
  const byName = new Map<string, string[]>();
  for (const p of paths) byName.set(base(p), [...(byName.get(base(p)) ?? []), p]);
  const items = { ...d.items };
  const missing: string[] = [];
  let picked = 0, notes = 0;
  const blank = (): LibraryItem => ({ rating: 0, flag: null, label: null, keywords: [] });
  for (const pk of c.picks) {
    const hits = byName.get(pk.original);
    if (!hits) { missing.push(pk.original); continue; }
    for (const p of hits) {
      const it = { ...(items[p] ?? blank()) };
      if (pk.favorite) { it.flag = 'pick'; if (!it.keywords.includes('klantkeuze')) it.keywords = [...it.keywords, 'klantkeuze']; picked++; }
      if (pk.note) { const who = c.client ? `${c.client}: ` : 'Klant: '; it.note = it.note && it.note.includes(pk.note) ? it.note : [it.note, who + pk.note].filter(Boolean).join('\n'); notes++; }
      items[p] = it;
    }
  }
  return { data: { ...d, items }, picked, notes, missing };
}
