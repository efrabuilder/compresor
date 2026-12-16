// DEFLATE nativo del navegador (y de Node 18+): sin librerías ni servicios externos.
type Format = 'deflate' | 'deflate-raw';

async function run(data: Uint8Array, transform: CompressionStream | DecompressionStream) {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export const deflate = (data: Uint8Array, format: Format) => run(data, new CompressionStream(format));
export const inflate = (data: Uint8Array, format: Format) => run(data, new DecompressionStream(format));
