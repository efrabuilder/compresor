// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readHtml } from '../src/convert/read-html';
import { readMarkdown } from '../src/convert/read-markdown';
import { readText } from '../src/convert/read-text';
import { readDocx } from '../src/convert/read-docx';
import { writeDocx } from '../src/convert/write-docx';
import { writeHtml } from '../src/convert/write-html';
import { writeMarkdown } from '../src/convert/write-markdown';
import { writePdf } from '../src/convert/write-pdf';
import { writeText } from '../src/convert/write-text';
import { parseDelimited, parseJson, writeDelimited, writeJson, inferNumbers, readSheets, writeSheets } from '../src/convert/sheets';
import { loadPdf } from '../src/convert/read-pdf';

const html = '<h1>Hola ñandú</h1><p>Un <b>párrafo</b> con <i>estilo</i>.</p><ul><li>a</li><li>b</li></ul><table><tr><th>x</th><th>y</th></tr><tr><td>1</td><td>2</td></tr></table><script>alert(1)</script>';

describe('lectores', () => {
  it('HTML: títulos, estilos, listas, tablas y sin scripts', () => {
    const m = readHtml(html);
    expect(m.blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'list', 'table']);
    expect(writeMarkdown(m)).toContain('Un **párrafo** con *estilo*.');
    expect(writeText(m)).not.toContain('alert');
  });
  it('Markdown y texto', () => {
    expect(readMarkdown('# T\n\n1. a\n2. b\n').blocks.map((b) => b.type)).toEqual(['heading', 'list']);
    expect(readText('uno\ndos\n\ntres').blocks).toHaveLength(2);
  });
});

describe('escritores', () => {
  it('HTML escapa el contenido', () => {
    const out = writeHtml({ blocks: [{ type: 'paragraph', runs: [{ text: '<b>&</b>' }] }] });
    expect(out).toContain('&lt;b&gt;&amp;&lt;/b&gt;');
  });
  it('DOCX → modelo conserva títulos, negrita y tablas', async () => {
    const docx = await writeDocx(readHtml(html));
    const back = await readDocx(docx);
    expect(writeMarkdown(back)).toContain('# Hola ñandú');
    expect(writeMarkdown(back)).toContain('**párrafo**');
    expect(back.blocks.some((b) => b.type === 'table')).toBe(true);
  });
  it('PDF generado tiene las páginas esperadas y soporta caracteres fuera de Latin-1', async () => {
    const long = Array.from({ length: 120 }, (_, i) => ({ type: 'paragraph' as const, runs: [{ text: `Párrafo ${i} ✓ 日本` }] }));
    const pdf = await writePdf({ blocks: long });
    const doc = await loadPdf(pdf);
    expect(doc.numPages).toBeGreaterThan(1);
  });
});

describe('hojas', () => {
  it('CSV con comillas, saltos y punto y coma', () => {
    expect(parseDelimited('a;b\n"x;y";"l1\nl2"\n')).toEqual([['a', 'b'], ['x;y', 'l1\nl2']]);
    const rows = [['a', 'b,c'], ['"q"', 'z']];
    expect(parseDelimited(writeDelimited(rows, ','), ',')).toEqual(rows);
  });
  it('JSON ↔ filas y números', () => {
    const rows = parseJson('[{"id":1,"n":"Ana"},{"id":2,"x":true}]');
    expect(rows[0]).toEqual(['id', 'n', 'x']);
    expect(JSON.parse(writeJson(inferNumbers([['id'], ['7'], ['007']])))).toEqual([{ id: 7 }, { id: '007' }]);
  });
  it('XLSX ida y vuelta', async () => {
    const data = await writeSheets([{ name: 'Datos', rows: [['a', 'b'], [1, 2.5], ['x', null]] }]);
    const back = await readSheets(data);
    expect(back[0].name).toBe('Datos');
    expect(back[0].rows[1]).toEqual([1, 2.5]);
  });
});
