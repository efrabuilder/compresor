// DEFLATE nativo del navegador (y de Node 18+): sin librerías ni servicios externos.
import { concat } from './bytes';
import { deflateRawMax } from './deflate-max';

// Por encima de este tamaño la búsqueda intensiva tardaría demasiado.
const MAX_INTENSIVE = 16 * 1024 * 1024;

type Format = 'deflate' | 'deflate-raw';

async function run(data: Uint8Array, transform: CompressionStream | DecompressionStream) {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export const deflate = (data: Uint8Array, format: Format) => run(data, new CompressionStream(format));
export const inflate = (data: Uint8Array, format: Format) => run(data, new DecompressionStream(format));

function adler32(data: Uint8Array) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < data.length; i++) {
    a = (a + data[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** Máxima compresión: el menor resultado entre el compresor propio y el nativo. */
export async function deflateMax(data: Uint8Array, format: Format) {
  const native = await deflate(data, format);
  if (data.length > MAX_INTENSIVE) return native;
  let own = deflateRawMax(data);
  if (format === 'deflate') {
    const check = new Uint8Array(4);
    new DataView(check.buffer).setUint32(0, adler32(data));
    own = concat([Uint8Array.of(0x78, 0xda), own, check]);
  }
  return own.length < native.length ? own : native;
}
