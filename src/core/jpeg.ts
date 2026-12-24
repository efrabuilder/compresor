// Optimización JPEG sin pérdida: solo se reconstruyen las tablas Huffman.
// Los coeficientes de la imagen se copian tal cual; no se vuelve a codificar la foto.
import { concat, equal } from './bytes';
import { codesFor, HuffmanTable, optimalTable } from './huffman';

const RESTART = -1;

export interface Segment { marker: number; raw: Uint8Array; data: Uint8Array }
export interface Component { id: number; h: number; v: number; tq: number }
interface Frame { width: number; height: number; components: Component[] }
export interface Scan { header: Segment; tokens: number[]; restarts: number[]; layout: { comp: number; tq: number }[] }
export type Part = Segment | Scan;

export const isScan = (part: Part): part is Scan => 'tokens' in part;

function decoder(table: HuffmanTable) {
  const map = new Map<number, number>();
  for (const [symbol, { code, length }] of codesFor(table)) map.set((length << 16) | code, symbol);
  return map;
}

class BitReader {
  private position = 0;
  constructor(private bytes: Uint8Array) {}

  bit() {
    const byte = this.bytes[this.position >> 3];
    if (byte === undefined) throw new Error('JPEG truncado');
    return (byte >> (7 - (this.position++ & 7))) & 1;
  }

  bits(n: number) {
    let value = 0;
    for (let i = 0; i < n; i++) value = (value << 1) | this.bit();
    return value;
  }

  symbol(map: Map<number, number>) {
    let code = 0;
    for (let length = 1; length <= 16; length++) {
      code = (code << 1) | this.bit();
      const found = map.get((length << 16) | code);
      if (found !== undefined) return found;
    }
    throw new Error('Código Huffman no válido');
  }
}

/** Separa los datos comprimidos en intervalos de reinicio y quita los bytes de relleno. */
function readEntropy(jpeg: Uint8Array, start: number) {
  const intervals: Uint8Array[] = [];
  const restarts: number[] = [];
  let current: number[] = [];
  let p = start;
  while (p < jpeg.length) {
    if (jpeg[p] !== 0xff) current.push(jpeg[p++]);
    else if (jpeg[p + 1] === 0x00) { current.push(0xff); p += 2; }
    else if (jpeg[p + 1] >= 0xd0 && jpeg[p + 1] <= 0xd7) {
      intervals.push(Uint8Array.from(current));
      restarts.push(jpeg[p + 1]);
      current = [];
      p += 2;
    } else break;
  }
  intervals.push(Uint8Array.from(current));
  return { intervals, restarts, end: p };
}

function decodeScan(
  header: Segment, frame: Frame, tables: Map<number, Map<number, number>>,
  restartInterval: number, intervals: Uint8Array[], restarts: number[],
): Scan {
  const d = header.data;
  const hMax = Math.max(...frame.components.map((c) => c.h));
  const vMax = Math.max(...frame.components.map((c) => c.v));
  const scanned = Array.from({ length: d[0] }, (_, i) => {
    const component = frame.components.find((c) => c.id === d[1 + i * 2]);
    if (!component) throw new Error('Componente JPEG desconocido');
    return { ...component, index: frame.components.indexOf(component), dc: d[2 + i * 2] >> 4, ac: 4 + (d[2 + i * 2] & 15) };
  });

  const single = scanned.length === 1;
  const c0 = scanned[0];
  const mcus = single
    ? Math.ceil(Math.ceil((frame.width * c0.h) / hMax) / 8) * Math.ceil(Math.ceil((frame.height * c0.v) / vMax) / 8)
    : Math.ceil(frame.width / (8 * hMax)) * Math.ceil(frame.height / (8 * vMax));

  const tokens: number[] = [];
  let interval = 0;
  let reader = new BitReader(intervals[0]);

  const read = (key: number) => {
    const table = tables.get(key);
    if (!table) throw new Error('Falta una tabla Huffman');
    const symbol = reader.symbol(table);
    const extra = reader.bits(key < 4 ? symbol : symbol & 15);
    tokens.push((key << 24) | (symbol << 16) | extra);
    return symbol;
  };

  for (let m = 0; m < mcus; m++) {
    if (restartInterval && m && m % restartInterval === 0) {
      if (++interval >= intervals.length) throw new Error('Faltan marcadores de reinicio');
      reader = new BitReader(intervals[interval]);
      tokens.push(RESTART);
    }
    for (const c of scanned) {
      for (let block = 0; block < (single ? 1 : c.h * c.v); block++) {
        if (read(c.dc) > 15) throw new Error('Coeficiente JPEG no válido');
        for (let k = 1; k < 64; k++) {
          const symbol = read(c.ac);
          if ((symbol & 15) === 0 && symbol >> 4 !== 15) break;
          k += symbol >> 4;
        }
      }
    }
  }
  if (interval !== intervals.length - 1) throw new Error('Marcadores de reinicio inesperados');
  const layout = scanned.flatMap((c) => Array.from({ length: single ? 1 : c.h * c.v }, () => ({ comp: c.index, tq: c.tq })));
  return { header, tokens, restarts, layout };
}

/** Devuelve null cuando el formato no se puede optimizar con seguridad. */
export function parse(jpeg: Uint8Array): { parts: Part[]; tail: Uint8Array } | null {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('No es un JPEG');
  const parts: Part[] = [];
  const tables = new Map<number, Map<number, number>>();
  let frame: Frame | undefined;
  let restartInterval = 0;
  let p = 2;

  while (p + 1 < jpeg.length) {
    if (jpeg[p] !== 0xff) throw new Error('JPEG dañado');
    const marker = jpeg[p + 1];
    if (marker === 0xff) { p++; continue; }
    if (marker === 0xd9) return { parts, tail: jpeg.subarray(p + 2) };
    const length = (jpeg[p + 2] << 8) | jpeg[p + 3];
    if (length < 2 || p + 2 + length > jpeg.length) throw new Error('JPEG truncado');
    const segment = { marker, raw: jpeg.subarray(p, p + 2 + length), data: jpeg.subarray(p + 4, p + 2 + length) };
    const d = segment.data;
    p += 2 + length;

    // Progresivo, aritmético o sin pérdida: se conserva el original.
    if (marker >= 0xc2 && marker <= 0xcf && marker !== 0xc4) return null;
    // Las fotos multi-imagen (MPF) guardan posiciones absolutas.
    if (marker === 0xe2 && String.fromCharCode(...d.subarray(0, 3)) === 'MPF') return null;

    if (marker === 0xc4) {
      for (let i = 0; i < d.length; ) {
        const key = (d[i] >> 4) * 4 + (d[i] & 15);
        const counts = Array.from(d.subarray(i + 1, i + 17));
        const total = counts.reduce((a, b) => a + b, 0);
        tables.set(key, decoder({ counts, symbols: Array.from(d.subarray(i + 17, i + 17 + total)) }));
        i += 17 + total;
      }
      continue; // se sustituyen por tablas nuevas
    }
    if (marker === 0xc0 || marker === 0xc1) {
      frame = {
        height: (d[1] << 8) | d[2],
        width: (d[3] << 8) | d[4],
        components: Array.from({ length: d[5] }, (_, i) => ({ id: d[6 + i * 3], h: d[7 + i * 3] >> 4, v: d[7 + i * 3] & 15, tq: d[8 + i * 3] })),
      };
      if (!frame.height || !frame.width) return null;
    }
    if (marker === 0xdd) restartInterval = (d[0] << 8) | d[1];
    if (marker === 0xda) {
      if (!frame) throw new Error('JPEG sin cabecera de imagen');
      const { intervals, restarts, end } = readEntropy(jpeg, p);
      parts.push(decodeScan(segment, frame, tables, restartInterval, intervals, restarts));
      p = end;
    } else {
      parts.push(segment);
    }
  }
  throw new Error('JPEG sin marcador de fin');
}

export function encodeScan({ header, tokens, restarts }: Scan): Uint8Array[] {
  const frequencies = new Map<number, number[]>();
  for (const token of tokens) {
    if (token === RESTART) continue;
    const key = token >>> 24;
    if (!frequencies.has(key)) frequencies.set(key, new Array(256).fill(0));
    frequencies.get(key)![(token >>> 16) & 255]++;
  }

  const output: Uint8Array[] = [];
  const codes = new Map<number, ReturnType<typeof codesFor>>();
  for (const [key, freq] of frequencies) {
    const table = optimalTable(freq);
    codes.set(key, codesFor(table));
    const length = 19 + table.symbols.length;
    output.push(Uint8Array.from([
      0xff, 0xc4, length >> 8, length & 255,
      ((key >> 2) << 4) | (key & 3), ...table.counts, ...table.symbols,
    ]));
  }
  output.push(header.raw);

  const bytes: number[] = [];
  let buffer = 0;
  let filled = 0;
  let restart = 0;
  const write = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) {
      buffer = (buffer << 1) | ((value >>> i) & 1);
      if (++filled === 8) {
        bytes.push(buffer);
        if (buffer === 0xff) bytes.push(0);
        buffer = 0;
        filled = 0;
      }
    }
  };
  const flush = () => { if (filled) write(0xff, 8 - filled); };

  for (const token of tokens) {
    if (token === RESTART) {
      flush();
      bytes.push(0xff, restarts[restart++]);
      continue;
    }
    const key = token >>> 24;
    const symbol = (token >>> 16) & 255;
    const { code, length } = codes.get(key)!.get(symbol)!;
    write(code, length);
    write(token & 0xffff, key < 4 ? symbol : symbol & 15);
  }
  flush();
  output.push(Uint8Array.from(bytes));
  return output;
}

function same(a: Part, b: Part) {
  if (isScan(a) && isScan(b)) {
    return equal(a.header.raw, b.header.raw) && a.tokens.length === b.tokens.length
      && a.tokens.every((t, i) => t === b.tokens[i]);
  }
  return !isScan(a) && !isScan(b) && equal(a.raw, b.raw);
}

/** Devuelve una versión más pequeña y verificada, o null si no se puede mejorar. */
export function optimizeJpeg(input: Uint8Array): Uint8Array | null {
  const image = parse(input);
  if (!image) return null;
  const output = concat([
    Uint8Array.of(0xff, 0xd8),
    ...image.parts.flatMap((part) => (isScan(part) ? encodeScan(part) : [part.raw])),
    Uint8Array.of(0xff, 0xd9),
    image.tail,
  ]);
  if (output.length >= input.length) return null;

  const check = parse(output);
  if (!check || check.parts.length !== image.parts.length
    || !image.parts.every((part, i) => same(part, check.parts[i])) || !equal(check.tail, image.tail)) {
    throw new Error('La verificación del JPEG falló');
  }
  return output;
}
