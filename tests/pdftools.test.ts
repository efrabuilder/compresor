import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { readZip } from '../src/core/zip';
import { loadPdf } from '../src/convert/read-pdf';
import { addPageNumbers, addWatermark, extractPages, mergePdfs, pageCount, parsePages, protectPdf, removePages, rotatePages, signPdf, splitPdf } from '../src/pdftools';

async function sample(pages: number) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([300, 400]).drawText(`Pagina ${i + 1}`, { x: 50, y: 300 });
  return new Uint8Array(await doc.save());
}
async function texts(data: Uint8Array) {
  const doc = await loadPdf(data);
  const out: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) out.push((await (await doc.getPage(n)).getTextContent()).items.map((i) => ('str' in i ? i.str : '')).filter(Boolean).join(' '));
  return out;
}
// PNG 1×1 rojo
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

describe('páginas', () => {
  it('interpreta rangos, orden y extremos', () => {
    expect(parsePages('1-3,5', 6)).toEqual([1, 2, 3, 5]);
    expect(parsePages('3,1,2', 3)).toEqual([3, 1, 2]);
    expect(parsePages('4-', 6)).toEqual([4, 5, 6]);
    expect(parsePages('-2', 6)).toEqual([1, 2]);
    expect(parsePages('n', 6)).toEqual([6]);
    expect(() => parsePages('9', 3)).toThrow(/no existe/);
    expect(() => parsePages('a', 3)).toThrow();
    expect(() => parsePages('', 3)).toThrow();
  });
});

describe('operaciones', () => {
  it('une, extrae, reordena, elimina y rota', async () => {
    const a = await sample(2), b = await sample(3);
    const merged = await mergePdfs([a, b]);
    expect(await pageCount(merged)).toBe(5);
    expect(await texts(await extractPages(merged, [3, 1]))).toEqual(['Pagina 1', 'Pagina 1']);
    expect(await texts(await extractPages(await sample(3), [3, 1, 2]))).toEqual(['Pagina 3', 'Pagina 1', 'Pagina 2']);
    expect(await pageCount(await removePages(merged, [1, 5]))).toBe(3);
    await expect(removePages(a, [1, 2])).rejects.toThrow(/todas/);
    const rotated = await PDFDocument.load(await rotatePages(a, [2], 90));
    expect([rotated.getPage(0).getRotation().angle, rotated.getPage(1).getRotation().angle]).toEqual([0, 90]);
  });
  it('divide por página y por grupos', async () => {
    const pdf = await sample(5);
    expect((await readZip(await splitPdf(pdf, 'doc'))).map((e) => e.name)).toEqual(['doc-1.pdf', 'doc-2.pdf', 'doc-3.pdf', 'doc-4.pdf', 'doc-5.pdf']);
    const groups = await readZip(await splitPdf(pdf, 'doc', '1-2;3-5'));
    expect(await Promise.all(groups.map((g) => pageCount(g.data)))).toEqual([2, 3]);
  });
  it('números de página, marca de agua y firma', async () => {
    const pdf = await sample(3);
    expect(await texts(await addPageNumbers(pdf, { position: 'abajo-centro', start: 1, format: 'n-de-total' }))).toEqual(['Pagina 1 1 de 3', 'Pagina 2 2 de 3', 'Pagina 3 3 de 3']);
    expect((await texts(await addWatermark(pdf, { text: 'BORRADOR', opacity: 0.3, angle: 45 })))[0]).toContain('BORRADOR');
    await expect(addWatermark(pdf, { text: ' ', opacity: 0.3, angle: 45 })).rejects.toThrow();
    const signed = await signPdf(pdf, { bytes: PNG, mime: 'image/png' }, { pages: [3], position: 'abajo-derecha', widthPct: 25 });
    expect(await pageCount(signed)).toBe(3);
    const free = await signPdf(pdf, { bytes: PNG, mime: 'image/png' }, { pages: [2], position: { x: 0.3, y: 0.4 }, widthPct: 25 });
    expect(free.length).toBeGreaterThan(pdf.length);
    expect(signed.length).toBeGreaterThan(pdf.length);
  });
  it('protege con contraseña y rechaza PDF ya protegidos', async () => {
    const locked = await protectPdf(await sample(1), 'secreto');
    expect(new TextDecoder('latin1').decode(locked)).toContain('/Encrypt');
    await expect(mergePdfs([locked, locked])).rejects.toThrow(/contraseña/);
    await expect(protectPdf(await sample(1), 'ab')).rejects.toThrow();
  });
});
