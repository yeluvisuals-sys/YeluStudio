import { describe, expect, it } from 'vitest';
import { cleanInfo, fitQuality, withInfo, xmpPacket } from './fileInfo';

const info = { author: 'Jan & Piet', copyright: '© Voorbeeld <1>', keywords: 'auto, huis' };
const has = (b: Uint8Array | null, s: string) => new TextDecoder('latin1').decode(b!).includes(s);

describe('bestandsinfo', () => {
  it('maakt geldige XMP', () => {
    const s = new TextDecoder().decode(xmpPacket(info));
    expect(s).toContain('<rdf:li>Jan &amp; Piet</rdf:li>');
    expect(s).toContain('© Voorbeeld &lt;1&gt;');
    expect(s).toContain('<rdf:Bag><rdf:li>auto</rdf:li><rdf:li>huis</rdf:li></rdf:Bag>');
    expect(cleanInfo({ author: '  ' })).toBeUndefined();
  });
  it('zet JPEG-gegevens na de cameragegevens', () => {
    const b = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 3, 7, 0xff, 0xdb, 0, 2, 0xff, 0xd9);
    const o = withInfo(b, 'jpeg', info, 1, 1)!;
    expect([...o.slice(0, 9)]).toEqual([0xff, 0xd8, 0xff, 0xe0, 0, 3, 7, 0xff, 0xe1]);
    const n = o[9] * 256 + o[10];
    expect([...o.slice(9 + n)]).toEqual([0xff, 0xdb, 0, 2, 0xff, 0xd9]);
    expect(has(o, 'ns.adobe.com/xap/1.0/\0<?xpacket')).toBe(true);
  });
  it('voegt een XMP-tag toe aan TIFF en laat de rest staan', () => {
    const b = new Uint8Array(8 + 2 + 12 * 2 + 4), v = new DataView(b.buffer);
    b.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
    v.setUint16(8, 2, true);
    v.setUint16(10, 256, true); v.setUint16(22, 34675, true); v.setUint32(34 - 0, 0, true);
    const o = withInfo(b, 'tiff', info, 1, 1)!, d = new DataView(o.buffer), at = d.getUint32(4, true);
    expect([0, 1, 2].map((i) => d.getUint16(at + 2 + i * 12, true))).toEqual([256, 700, 34675]);
    expect(o.length).toBe(at + 6 + 36);
  });
  it('zoekt de hoogste passende kwaliteit', async () => {
    let n = 0;
    const r = await fitQuality(90, 500, async (q) => (n++, q * 10));
    expect(r!.quality).toBe(50);
    expect(n).toBeLessThan(9);
    expect(await fitQuality(90, 5, async (q) => q * 10)).toBeNull();
    expect(await fitQuality(90, 5000, async (q) => q * 10)).toEqual({ quality: 90, last: 90 });
  });
});
