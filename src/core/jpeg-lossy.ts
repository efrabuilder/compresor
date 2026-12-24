// Reducción JPEG con pérdida: se reescalan las tablas de cuantización y los coeficientes.
// No hace falta decodificar la imagen a píxeles: se trabaja sobre los coeficientes DCT.
import { concat } from './bytes';
import { encodeScan, isScan, parse, Scan, Segment } from './jpeg';
import { JPEG_FACTOR, Level } from './levels';

const RESTART = -1;

const token = (key: number, symbol: number, extra: number) => (key << 24) | (symbol << 16) | extra;
const category = (v: number) => 32 - Math.clz32(Math.abs(v));
const extraBits = (v: number, size: number) => (v >= 0 ? v : v + (1 << size) - 1);
const extend = (extra: number, size: number) => (size && extra < 1 << (size - 1) ? extra - (1 << size) + 1 : extra);
const rescale = (v: number, from: number, to: number) => Math.sign(v) * Math.floor((Math.abs(v) * from) / to + 0.5);

type Tables = Map<number, number[]>;

/**
 * La DCT de JPEG conserva la energía, así que el error de los coeficientes es el error de los píxeles.
 * Al pasar de YCbCr a RGB los errores de los tres canales se suman con estos pesos.
 */
const RGB_WEIGHT = [1, 1.087, 0.827];

function estimatePsnr(error: number[], samples: number[]) {
  const mse = error.map((e, i) => (samples[i] ? e / samples[i] : 0));
  const used = samples.filter(Boolean).length;
  const total = used === 3 ? mse.reduce((sum, m, i) => sum + m * (RGB_WEIGHT[i] ?? 0), 0) : mse.reduce((a, b) => a + b, 0) / (used || 1);
  return total === 0 ? Infinity : 10 * Math.log10((255 * 255) / total);
}

function scaleTables(segment: Segment, factor: number, before: Tables, after: Tables): Uint8Array | null {
  const d = segment.data;
  const body: number[] = [];
  for (let i = 0; i < d.length; i += 65) {
    if (d[i] >> 4 !== 0 || i + 65 > d.length) return null; // solo tablas de 8 bits
    const old = Array.from(d.subarray(i + 1, i + 65));
    const scaled = old.map((q) => Math.min(255, Math.max(1, Math.round(q * factor))));
    before.set(d[i] & 15, old);
    after.set(d[i] & 15, scaled);
    body.push(d[i], ...scaled);
  }
  const length = body.length + 2;
  return Uint8Array.from([0xff, 0xdb, length >> 8, length & 255, ...body]);
}

function requantize(scan: Scan, before: Tables, after: Tables) {
  const { tokens, layout } = scan;
  const out: number[] = [];
  const oldDc = [0, 0, 0, 0];
  const newDc = [0, 0, 0, 0];
  const coef = new Int32Array(64);
  const error = [0, 0, 0, 0]; // por componente
  const blocks = [0, 0, 0, 0];
  let count = 0;

  for (let p = 0; p < tokens.length; ) {
    if (tokens[p] === RESTART) {
      out.push(RESTART);
      oldDc.fill(0);
      newDc.fill(0);
      p++;
      continue;
    }
    const { comp, tq } = layout[count++ % layout.length];
    blocks[comp]++;
    const qOld = before.get(tq);
    const qNew = after.get(tq);
    if (!qOld || !qNew) throw new Error('Falta una tabla de cuantización');

    const dcToken = tokens[p++];
    const size = (dcToken >>> 16) & 255;
    oldDc[comp] += extend(dcToken & 0xffff, size);
    const dc = rescale(oldDc[comp], qOld[0], qNew[0]);
    error[comp] += (oldDc[comp] * qOld[0] - dc * qNew[0]) ** 2;
    const diff = dc - newDc[comp];
    newDc[comp] = dc;
    const dcSize = category(diff);
    out.push(token(dcToken >>> 24, dcSize, extraBits(diff, dcSize)));

    if (p >= tokens.length) throw new Error('JPEG dañado');
    const acKey = tokens[p] >>> 24;
    coef.fill(0);
    for (let k = 1; k < 64; ) {
      const t = tokens[p++];
      const symbol = (t >>> 16) & 255;
      const s = symbol & 15;
      if (s === 0) {
        if (symbol >> 4 === 15) { k += 16; continue; }
        break;
      }
      k += symbol >> 4;
      if (k > 63) throw new Error('JPEG dañado');
      coef[k++] = extend(t & 0xffff, s);
    }

    const next = new Int32Array(64);
    let last = 0;
    for (let k = 1; k < 64; k++) {
      next[k] = rescale(coef[k], qOld[k], qNew[k]);
      error[comp] += (coef[k] * qOld[k] - next[k] * qNew[k]) ** 2;
      if (next[k]) last = k;
    }
    let run = 0;
    for (let k = 1; k <= last; k++) {
      if (!next[k]) { run++; continue; }
      for (; run > 15; run -= 16) out.push(token(acKey, 0xf0, 0));
      const s = category(next[k]);
      out.push(token(acKey, (run << 4) | s, extraBits(next[k], s)));
      run = 0;
    }
    if (last < 63) out.push(token(acKey, 0, 0));
  }
  return { scan: { ...scan, tokens: out }, error, samples: blocks.map((b) => b * 64) };
}

/** Devuelve el JPEG reducido y su calidad estimada, o null si no aplica. */
export function lossyJpeg(input: Uint8Array, level: Level): { data: Uint8Array; psnr: number } | null {
  const image = parse(input);
  if (!image) return null;
  const before: Tables = new Map();
  const after: Tables = new Map();
  const pieces: Uint8Array[] = [Uint8Array.of(0xff, 0xd8)];
  const expected: number[][] = [];
  const error = [0, 0, 0, 0];
  const samples = [0, 0, 0, 0];

  for (const part of image.parts) {
    if (isScan(part)) {
      const result = requantize(part, before, after);
      for (let c = 0; c < 4; c++) {
        error[c] += result.error[c];
        samples[c] += result.samples[c];
      }
      expected.push(result.scan.tokens);
      pieces.push(...encodeScan(result.scan));
    } else if (part.marker === 0xdb) {
      const table = scaleTables(part, JPEG_FACTOR[level], before, after);
      if (!table) return null;
      pieces.push(table);
    } else {
      pieces.push(part.raw);
    }
  }
  pieces.push(Uint8Array.of(0xff, 0xd9), image.tail);
  const data = concat(pieces);
  if (data.length >= input.length) return null;

  // Se vuelve a leer el resultado y se comprueba que los coeficientes sean los calculados.
  const check = parse(data);
  const scans = check?.parts.filter(isScan) ?? [];
  if (!check || check.parts.length !== image.parts.length || scans.length !== expected.length
    || !scans.every((s, i) => s.tokens.length === expected[i].length && s.tokens.every((t, j) => t === expected[i][j]))) {
    throw new Error('La verificación del JPEG falló');
  }
  return { data, psnr: estimatePsnr(error, samples) };
}
