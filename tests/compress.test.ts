import { describe, expect, it } from 'vitest';
import { crc32 } from '../src/core/bytes';
import { compressFile } from '../src/core/compress';
import { deflate } from '../src/core/deflate';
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
    const result = await compressFile('x.png', new Uint8Array(png));
    expect(result.status).toBe('optimizado');
    expect(result.data.length).toBeLessThan(png.length);
  });

  it('devuelve intacto un archivo dañado', async () => {
    const data = Uint8Array.of(0xff, 0xd8, 0xff, 0x00, 1, 2, 3);
    const result = await compressFile('roto.jpg', data);
    expect(result.status).toBe('sin-cambios');
    expect(result.data).toBe(data);
  });
});
