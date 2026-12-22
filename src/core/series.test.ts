import { describe, expect, it } from 'vitest';
import type { TextInfo } from './document';
import { coverCrop, fillIn, fillText, isYes, parseTable, replaceText, rowData } from './series';
import { fitCell, sheetLayout } from './sheet';

describe('reeksen', () => {
  it('leest cellen uit Excel en csv met aanhalingstekens', () => {
    expect(parseTable('Naam\tFunctie\r\nAn\tKok\r\n\r\nBo\t\r\n')).toEqual({ cols: ['Naam', 'Functie'], rows: [['An', 'Kok'], ['Bo', '']] });
    const t = parseTable('\uFEFFNaam;Tekst;Naam\n"Jan; ""de"" man";"regel 1\nregel 2";x');
    expect(t.cols).toEqual(['Naam', 'Tekst', 'Naam 2']);
    expect(t.rows).toEqual([['Jan; "de" man', 'regel 1\nregel 2', 'x']]);
    expect(parseTable('a,b\n1,2').rows).toEqual([['1', '2']]);
  });
  it('vult tekst in met behoud van opmaak', () => {
    const t = parseTable('Naam\tJaar\nWillem\t7'), d = rowData(t, 0);
    expect(fillIn('{nr} {naam}, {JAAR} jaar {onbekend}', d)).toBe('1 Willem, 7 jaar {onbekend}');
    const bold = { bold: true };
    const info = { content: 'Dag {naam}!', runs: [{ n: 4 }, { n: 6, s: bold }, { n: 1 }] } as unknown as TextInfo;
    const r = fillText(info, d);
    expect(r.content).toBe('Dag Willem!');
    expect(r.runs).toEqual([{ n: 4 }, { n: 6, s: bold }, { n: 1 }]);
    expect(fillText(info, { naam: 'An' }).runs).toEqual([{ n: 4 }, { n: 2, s: bold }, { n: 1 }]);
    expect(replaceText({ content: 'ab', runs: [{ n: 1, s: bold }, { n: 1 }] } as unknown as TextInfo, 'xyz').runs).toEqual([{ n: 3, s: bold }]);
  });
  it('ja, nee en uitsnede', () => {
    expect(['ja', 'x', '1'].every(isYes)).toBe(true);
    expect(['', 'Nee', '0', ' - '].some(isYes)).toBe(false);
    expect(coverCrop(300, 200, 100, 100)).toEqual({ x: 50, y: 0, w: 200, h: 200 });
  });
});

describe('contactblad', () => {
  it('verdeelt het blad en blijft binnen de marges', () => {
    const l = sheetLayout({ wMm: 210, hMm: 297, dpi: 300, cols: 4, rows: 5, marginMm: 10, gapMm: 4, captionPt: 8, titlePt: 14 })!;
    expect([l.w, l.h, l.cells.length]).toEqual([2480, 3508, 20]);
    const z = l.cells[19];
    expect(z.x + z.w).toBeLessThanOrEqual(2480 - 117);
    expect(z.y + z.h + l.caption.size * 1.6).toBeLessThanOrEqual(3508 - 116);
    expect(sheetLayout({ wMm: 50, hMm: 50, dpi: 72, cols: 20, rows: 20, marginMm: 10, gapMm: 4, captionPt: 0, titlePt: 0 })).toBeNull();
  });
  it('past of vult een vak', () => {
    const c = { x: 10, y: 10, w: 100, h: 100 };
    expect(fitCell(300, 200, c, false).at).toEqual({ x: 10, y: 26, w: 100, h: 67 });
    expect(fitCell(300, 200, c, true)).toEqual({ crop: { x: 50, y: 0, w: 200, h: 200 }, at: c });
  });
});
