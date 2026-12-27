import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { crc32 } from '../src/core/bytes';
import { compressFile, sha256 } from '../src/core/compress';
import { deflate, deflateMax, inflate } from '../src/core/deflate';
import { deflateRawMax } from '../src/core/deflate-max';
import { createZip, readZip, safeNames } from '../src/core/zip';

function chunk(type: string, data: Uint8Array) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4);
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

describe('compresor', () => {
  it('el ZIP devuelve exactamente los mismos bytes', async () => {
    const data = new TextEncoder().encode('hola '.repeat(500));
    const zip = await createZip([{ name: 'a.txt', data }]);
    expect((await readZip(zip))[0].data).toEqual(data);
  });

  it('el ZIP conserva las carpetas y limpia rutas peligrosas', async () => {
    const data = new TextEncoder().encode('x'.repeat(100));
    const zip = await createZip(['c/sub/a.txt', '../../etc/passwd', 'c\\b.txt', 'C/SUB/A.txt'].map((name) => ({ name, data })));
    expect((await readZip(zip)).map((e) => e.name)).toEqual(['c/sub/a.txt', 'etc/passwd', 'c/b.txt', 'C/SUB/A (2).txt']);
  });

  it('limpia rutas y nombres repetidos', () => {
    expect(safeNames(['../a.txt', 'A.txt', '..'])).toEqual(['a.txt', 'A (2).txt', 'archivo']);
  });

  it('reduce un PNG mal comprimido', async () => {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(64, 0);
    header.writeUInt32BE(64, 4);
    header.set([8, 2, 0, 0, 0], 8);
    const raw = new Uint8Array((64 * 3 + 1) * 64);
    for (let i = 0; i < raw.length; i++) if (i % 193) raw[i] = i % 193;
    const png = Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', header),
      // IDAT partido en muchos trozos: desperdicia espacio
      ...Array.from(await deflate(raw, 'deflate')).map((b) => chunk('IDAT', Uint8Array.of(b))),
      chunk('IEND', new Uint8Array()),
    ]);
    const result = await compressFile('x.png', new Uint8Array(png), undefined, 'imagen');
    expect(result.status).toBe('optimizado');
    expect(result.data.length).toBeLessThan(png.length);
  });

  it('el compresor propio genera DEFLATE válido', async () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647);
    const cases = [
      new Uint8Array(),
      Uint8Array.of(1),
      new Uint8Array(200000),
      Uint8Array.from({ length: 150000 }, () => random() & 255),
      Uint8Array.from({ length: 150000 }, (_, i) => (i % 700 < 300 ? random() % 5 : i % 251)),
    ];
    for (const data of cases) {
      expect(await inflate(deflateRawMax(data), 'deflate-raw')).toEqual(data);
      expect(await inflate(await deflateMax(data, 'deflate'), 'deflate')).toEqual(data);
    }
  }, 60000);

  it('en modo exacto el hash se conserva al extraer', async () => {
    const data = new TextEncoder().encode('id;nombre\n'.repeat(300));
    const result = await compressFile('d.csv', data);
    const [entry] = await readZip(result.data);
    expect(await sha256(entry.data)).toBe(result.sha256);
  });

  it('máxima reducción: el PNG pasa a paleta y es mucho más pequeño', async () => {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(64, 0);
    header.writeUInt32BE(64, 4);
    header.set([8, 2, 0, 0, 0], 8);
    // Ruido: miles de colores distintos que no se comprimen bien sin pérdida.
    let seed = 11;
    const raw = Uint8Array.from({ length: (64 * 3 + 1) * 64 }, (_, i) => (i % 193 ? (seed = (seed * 48271) % 2147483647) & 255 : 0));
    const png = Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', header),
      chunk('IDAT', await deflate(raw, 'deflate')),
      chunk('IEND', new Uint8Array()),
    ]);
    const result = await compressFile('g.png', new Uint8Array(png), undefined, 'maxima', 'baja');
    expect(result.status).toBe('optimizado');
    expect(result.data[25]).toBe(3); // tipo de color: paleta
    expect(result.data.length).toBeLessThan(png.length / 2);
    expect(result.note).toContain('dB');
  });

  it('máxima reducción: el JPEG baja de tamaño y se puede volver a leer', async () => {
    const jpeg = new Uint8Array(readFileSync(new URL('./fixtures/foto.jpg', import.meta.url)));
    const lossless = await compressFile('foto.jpg', jpeg, undefined, 'imagen');
    const result = await compressFile('foto.jpg', jpeg, undefined, 'maxima', 'media');
    expect(result.status).toBe('optimizado');
    expect(result.note).toContain('dB');
    expect(result.data.length).toBeLessThan(lossless.data.length);
    expect(result.data[0]).toBe(0xff);
    expect(result.data[1]).toBe(0xd8);
  });

  it('devuelve intacto un archivo dañado', async () => {
    const data = Uint8Array.of(0xff, 0xd8, 0xff, 0x00, 1, 2, 3);
    const result = await compressFile('roto.jpg', data, undefined, 'imagen');
    expect(result.status).toBe('sin-cambios');
    expect(result.data).toBe(data);
  });
});
