// Optimización PNG sin pérdida: se vuelven a filtrar y comprimir los mismos píxeles.
import { concat, crc32, equal } from './bytes';
import { deflate, deflateMax, inflate } from './deflate';

const SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const MAX_RAW = 512 * 1024 * 1024;

export interface Chunk {
  type: string;
  data: Uint8Array;
}

function parse(png: Uint8Array): { chunks: Chunk[]; tail: Uint8Array } {
  if (!equal(png.subarray(0, 8), SIGNATURE)) throw new Error('No es un PNG');
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const chunks: Chunk[] = [];
  let p = 8;
  while (p + 12 <= png.length) {
    const length = view.getUint32(p);
    if (p + 12 + length > png.length) break;
    if (crc32(png.subarray(p + 4, p + 8 + length)) !== view.getUint32(p + 8 + length)) {
      throw new Error('PNG dañado (CRC incorrecto)');
    }
    const type = String.fromCharCode(...png.subarray(p + 4, p + 8));
    chunks.push({ type, data: png.subarray(p + 8, p + 8 + length) });
    p += 12 + length;
    if (type === 'IEND') return { chunks, tail: png.subarray(p) };
  }
  throw new Error('PNG incompleto');
}

export function serialize(chunks: Chunk[], tail: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [SIGNATURE];
  for (const { type, data } of chunks) {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    parts.push(out);
  }
  parts.push(tail);
  return concat(parts);
}

function paeth(a: number, b: number, c: number) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function predict(filter: number, a: number, b: number, c: number) {
  if (filter === 1) return a;
  if (filter === 2) return b;
  if (filter === 3) return (a + b) >> 1;
  if (filter === 4) return paeth(a, b, c);
  return 0;
}

function unfilter(data: Uint8Array, row: number, height: number, bpp: number) {
  const out = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    const filter = data[y * (row + 1)];
    if (filter > 4) throw new Error('PNG dañado (filtro desconocido)');
    for (let x = 0; x < row; x++) {
      const i = y * row + x;
      const a = x >= bpp ? out[i - bpp] : 0;
      const b = y > 0 ? out[i - row] : 0;
      const c = x >= bpp && y > 0 ? out[i - row - bpp] : 0;
      out[i] = data[y * (row + 1) + 1 + x] + predict(filter, a, b, c);
    }
  }
  return out;
}

/** strategy 0-4: filtro fijo; 5: el mejor filtro por fila. */
function refilter(raw: Uint8Array, row: number, height: number, bpp: number, strategy: number) {
  const out = new Uint8Array((row + 1) * height);
  const candidate = new Uint8Array(row);
  for (let y = 0; y < height; y++) {
    let best = Infinity;
    for (const filter of strategy === 5 ? [0, 1, 2, 3, 4] : [strategy]) {
      let score = 0;
      for (let x = 0; x < row; x++) {
        const i = y * row + x;
        const a = x >= bpp ? raw[i - bpp] : 0;
        const b = y > 0 ? raw[i - row] : 0;
        const c = x >= bpp && y > 0 ? raw[i - row - bpp] : 0;
        const v = (raw[i] - predict(filter, a, b, c)) & 0xff;
        candidate[x] = v;
        score += v < 128 ? v : 256 - v;
      }
      if (score < best) {
        best = score;
        out[y * (row + 1)] = filter;
        out.set(candidate, y * (row + 1) + 1);
      }
    }
  }
  return out;
}

export async function decode(png: Uint8Array) {
  const { chunks, tail } = parse(png);
  const header = chunks[0];
  if (header?.type !== 'IHDR') throw new Error('PNG sin cabecera');
  const view = new DataView(header.data.buffer, header.data.byteOffset);
  const width = view.getUint32(0);
  const height = view.getUint32(4);
  const depth = header.data[8];
  const channels = CHANNELS[header.data[9]];
  if (!channels) throw new Error('Tipo de color PNG no válido');
  // Entrelazados y animados se dejan intactos.
  if (header.data[12] !== 0 || chunks.some((c) => c.type === 'acTL')) return null;

  const row = Math.ceil((width * channels * depth) / 8);
  const bpp = Math.ceil((channels * depth) / 8);
  if ((row + 1) * height > MAX_RAW) throw new Error('Imagen demasiado grande');
  const filtered = await inflate(concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data)), 'deflate');
  if (filtered.length !== (row + 1) * height) throw new Error('PNG dañado (tamaño de píxeles)');
  return { chunks, tail, width, depth, colorType: header.data[9], row, height, bpp, pixels: unfilter(filtered, row, height, bpp) };
}

/** Elige el mejor filtro y compresión para unos píxeles ya descomprimidos. */
export async function compressPixels(pixels: Uint8Array, row: number, height: number, bpp: number, intensiveLimit = Infinity) {
  // Primero se prueban los filtros con el compresor rápido; los dos mejores pasan al intensivo.
  const trials: { filtered: Uint8Array; packed: Uint8Array }[] = [];
  for (let strategy = 0; strategy <= 5; strategy++) {
    const filtered = refilter(pixels, row, height, bpp, strategy);
    trials.push({ filtered, packed: await deflate(filtered, 'deflate') });
  }
  trials.sort((a, b) => a.packed.length - b.packed.length);
  let best = trials[0].packed;
  // En imágenes grandes solo el mejor filtro pasa al compresor intensivo.
  for (const { filtered } of pixels.length <= intensiveLimit ? trials.slice(0, pixels.length > 262144 ? 1 : 2) : []) {
    const packed = await deflateMax(filtered, 'deflate');
    if (packed.length < best.length) best = packed;
  }
  return best;
}

const others = (chunks: Chunk[]) => chunks.filter((c) => c.type !== 'IDAT' && c.type !== 'iDOT');

/** Devuelve una versión más pequeña y verificada, o null si no se puede mejorar. */
export async function optimizePng(input: Uint8Array, intensiveLimit = Infinity): Promise<Uint8Array | null> {
  const image = await decode(input);
  if (!image) return null;
  const { chunks, tail, row, height, bpp, pixels } = image;

  const best = await compressPixels(pixels, row, height, bpp, intensiveLimit);

  const first = chunks.findIndex((c) => c.type === 'IDAT');
  // iDOT (Apple) guarda posiciones internas de IDAT y dejaría de ser válido.
  const output = serialize([
    ...others(chunks.slice(0, first)),
    { type: 'IDAT', data: best },
    ...others(chunks.slice(first)),
  ], tail);
  if (output.length >= input.length) return null;

  const check = await decode(output);
  const before = serialize(others(chunks), tail);
  if (!check || !equal(check.pixels, pixels) || !equal(serialize(others(check.chunks), check.tail), before)) {
    throw new Error('La verificación del PNG falló');
  }
  return output;
}
