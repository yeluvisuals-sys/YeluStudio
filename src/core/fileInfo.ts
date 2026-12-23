// Auteur, copyright en omschrijving als XMP in een uitvoerbestand zetten, zonder de pixels aan te raken.
export interface FileInfo {
  title?: string;
  author?: string;
  copyright?: string;
  description?: string;
  /** trefwoorden, met komma's ertussen */
  keywords?: string;
}
export const INFO_FIELDS: { key: keyof FileInfo; nl: string; en: string; long?: boolean }[] = [
  { key: 'title', nl: 'Titel', en: 'Document Title' },
  { key: 'author', nl: 'Maker', en: 'Author' },
  { key: 'copyright', nl: 'Copyright', en: 'Copyright Notice' },
  { key: 'description', nl: 'Omschrijving', en: 'Description', long: true },
  { key: 'keywords', nl: 'Trefwoorden (met komma’s ertussen)', en: 'Keywords' },
];
/** Bestandssoorten waar de gegevens in kunnen. */
export const INFO_FORMATS = ['jpeg', 'png', 'webp', 'tiff'];

export const cleanInfo = (i: FileInfo | null | undefined): FileInfo | undefined => {
  const o = Object.fromEntries(INFO_FIELDS.map(({ key }) => [key, i?.[key]?.trim()]).filter(([, v]) => v)) as FileInfo;
  return Object.keys(o).length ? o : undefined;
};

const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function xmpPacket(i: FileInfo): Uint8Array {
  const alt = (k: string, v?: string) => (v ? `<dc:${k}><rdf:Alt><rdf:li xml:lang="x-default">${esc(v)}</rdf:li></rdf:Alt></dc:${k}>` : '');
  const list = (k: string, tag: string, v: string[]) => (v.length ? `<dc:${k}><rdf:${tag}>${v.map((x) => `<rdf:li>${esc(x)}</rdf:li>`).join('')}</rdf:${tag}></dc:${k}>` : '');
  const body = alt('title', i.title) + list('creator', 'Seq', i.author ? [i.author] : []) + alt('rights', i.copyright) + alt('description', i.description)
    + list('subject', 'Bag', (i.keywords ?? '').split(/[,;]/).map((s) => s.trim()).filter(Boolean)) + (i.copyright ? '<xmpRights:Marked>True</xmpRights:Marked>' : '');
  return new TextEncoder().encode(`<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmpRights="http://ns.adobe.com/xap/1.0/rights/">${body}</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`);
}

const join = (...p: Uint8Array[]) => {
  const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of p) { o.set(x, at); at += x.length; }
  return o;
};
const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const tag4 = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4));

function crc32(b: Uint8Array): number {
  let c = ~0;
  for (const v of b) {
    c ^= v;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function jpeg(b: Uint8Array, xmp: Uint8Array): Uint8Array | null {
  const head = ascii('http://ns.adobe.com/xap/1.0/\0');
  if (b[0] !== 0xff || b[1] !== 0xd8 || xmp.length + head.length + 2 > 65535) return null;
  // na de kop en de cameragegevens, dat verwachten andere programma's
  let at = 2;
  while (b[at] === 0xff && (b[at + 1] === 0xe0 || b[at + 1] === 0xe1)) at += 2 + b[at + 2] * 256 + b[at + 3];
  const n = xmp.length + head.length + 2;
  return join(b.subarray(0, at), Uint8Array.of(0xff, 0xe1, n >> 8, n & 255), head, xmp, b.subarray(at));
}

function png(b: Uint8Array, xmp: Uint8Array): Uint8Array | null {
  if (tag4(b, 12) !== 'IHDR') return null;
  const data = join(ascii('iTXtXML:com.adobe.xmp\0\0\0\0\0'), xmp);
  const n = new DataView(new ArrayBuffer(8));
  n.setUint32(0, data.length - 4);
  n.setUint32(4, crc32(data));
  const v = new Uint8Array(n.buffer);
  return join(b.subarray(0, 33), v.subarray(0, 4), data, v.subarray(4), b.subarray(33));
}

function webp(b: Uint8Array, xmp: Uint8Array, w: number, h: number): Uint8Array | null {
  if (tag4(b, 0) !== 'RIFF' || tag4(b, 8) !== 'WEBP') return null;
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, xmp.length, true);
  const chunk = join(ascii('XMP '), size, xmp, new Uint8Array(xmp.length % 2));
  let body = b.slice(12);
  if (tag4(b, 12) !== 'VP8X') {
    // eenvoudig bestand: de uitgebreide kop ervoor zetten (doorzichtigheid staat bij VP8L in de kop)
    const alpha = tag4(b, 12) === 'VP8L' && (b[24] & 0x10) !== 0;
    const x = w - 1, y = h - 1;
    body = join(ascii('VP8X'), Uint8Array.of(10, 0, 0, 0, alpha ? 0x10 : 0, 0, 0, 0, x & 255, (x >> 8) & 255, x >> 16, y & 255, (y >> 8) & 255, y >> 16), body);
  }
  body[8] |= 4;
  const out = join(b.subarray(0, 12), body, chunk);
  new DataView(out.buffer).setUint32(4, out.length - 8, true);
  return out;
}

function tiff(b: Uint8Array, xmp: Uint8Array): Uint8Array | null {
  const le = b[0] === 0x49, v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (v.getUint16(2, le) !== 42) return null; // BigTIFF
  const ifd = v.getUint32(4, le), n = v.getUint16(ifd, le);
  const items: { tag: number; raw: Uint8Array }[] = [];
  for (let i = 0; i < n; i++) {
    const at = ifd + 2 + i * 12, tag = v.getUint16(at, le);
    if (tag !== 700) items.push({ tag, raw: b.slice(at, at + 12) });
  }
  const next = v.getUint32(ifd + 2 + n * 12, le);
  const start = b.length + (b.length % 2);
  const table = start + xmp.length + (xmp.length % 2);
  if (table + 6 + 12 * (items.length + 1) > 0xffffffff) return null;
  const mine = new DataView(new ArrayBuffer(12));
  mine.setUint16(0, 700, le);
  mine.setUint16(2, 1, le);
  mine.setUint32(4, xmp.length, le);
  mine.setUint32(8, start, le);
  items.push({ tag: 700, raw: new Uint8Array(mine.buffer) });
  items.sort((x, y) => x.tag - y.tag);
  const out = new Uint8Array(table + 6 + 12 * items.length), o = new DataView(out.buffer);
  out.set(b);
  out.set(xmp, start);
  o.setUint32(4, table, le);
  o.setUint16(table, items.length, le);
  items.forEach((x, i) => out.set(x.raw, table + 2 + i * 12));
  o.setUint32(table + 2 + items.length * 12, next, le);
  return out;
}

/** Het bestand met de gegevens erin, of null als dat bij dit bestand niet kan. */
export function withInfo(b: Uint8Array, format: string, info: FileInfo, w: number, h: number): Uint8Array | null {
  const xmp = xmpPacket(info);
  return format === 'jpeg' ? jpeg(b, xmp) : format === 'png' ? png(b, xmp) : format === 'webp' ? webp(b, xmp, w, h) : format === 'tiff' ? tiff(b, xmp) : null;
}

/** Zoekt de hoogste kwaliteit (tot `max`) waarbij het bestand binnen de grens past; null = zelfs 1 is te groot. */
export async function fitQuality(max: number, limit: number, sizeAt: (q: number) => Promise<number>): Promise<{ quality: number; last: number } | null> {
  if ((await sizeAt(max)) <= limit) return { quality: max, last: max };
  let lo = 0, hi = max, last = max;
  while (hi - lo > 1) {
    const q = (lo + hi) >> 1;
    last = q;
    if ((await sizeAt(q)) <= limit) lo = q;
    else hi = q;
  }
  return lo ? { quality: lo, last } : null;
}
