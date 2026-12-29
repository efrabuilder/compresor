import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readPdf } from '../src/convert/read-pdf';
import { plain } from '../src/convert/model';

describe('PDF → modelo', () => {
  it('detecta títulos, listas y párrafos', async () => {
    const model = await readPdf(new Uint8Array(readFileSync('tests/fixtures/informe.pdf')));
    const heads = model.blocks.filter((b) => b.type === 'heading').map((b) => plain((b as { runs: [] }).runs));
    expect(heads).toEqual(['Informe anual de pruebas', '1. Introducción', '2. Lista de elementos', '3. Contenido largo']);
    const lists = model.blocks.filter((b) => b.type === 'list') as { ordered: boolean; items: { text: string }[][] }[];
    expect(lists.map((l) => l.ordered)).toEqual([false, true]);
    expect(lists[0].items.map((i) => i[0].text)).toEqual(['Primer elemento de la lista', 'Segundo elemento, también con más texto para ver cómo se comporta', 'Tercer elemento']);
    expect(lists[1].items.map((i) => i[0].text)).toEqual(['Paso uno', 'Paso dos']);
    const text = JSON.stringify(model);
    expect(text).not.toContain('Compresor S.A.'); // encabezado repetido
    expect(text).not.toContain('Informe de prueba');
  });
});
