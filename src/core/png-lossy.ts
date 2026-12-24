// Reducción PNG con pérdida: se convierte la imagen a una paleta de pocos colores (corte por mediana).
import { equal } from './bytes';
import { Chunk, compressPixels, decode, serialize } from './png';
import { Level, PNG_COLORS, psnrFrom } from './levels';

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };
const DROP = new Set(['IHDR', 'IDAT', 'iDOT', 'PLTE', 'tRNS', 'bKGD', 'hIST', 'sBIT', 'IEND']);
const WEIGHT = [1, 1.2, 0.8, 1]; // sensibilidad aproximada por canal al dividir cajas
const DISTANCE = [2, 4, 3, 3];

interface Palette {
  colors: Uint8Array; // RGBA por entrada
  indices: Uint8Array;
  size: number;
}

function exactPalette(rgba: Uint8Array, n: number, max: number): Palette | null {
  const ids = new Map<number, number>();
  const indices = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const key = ((rgba[4 * i] << 24) | (rgba[4 * i + 1] << 16) | (rgba[4 * i + 2] << 8) | rgba[4 * i + 3]) >>> 0;
    let id = ids.get(key);
    if (id === undefined) {
      if (ids.size >= max) return null;
      id = ids.size;
      ids.set(key, id);
    }
    indices[i] = id;
  }
  const colors = new Uint8Array(ids.size * 4);
  for (const [key, id] of ids) colors.set([key >>> 24, (key >>> 16) & 255, (key >>> 8) & 255, key & 255], id * 4);
  return { colors, indices, size: ids.size };
}

function medianCut(rgba: Uint8Array, n: number, max: number): Palette {
  const buckets = new Map<number, number>();
  const bucketOf = new Uint32Array(n);
  const sum: number[][] = [[], [], [], []];
  const count: number[] = [];
  for (let i = 0; i < n; i++) {
    const key = ((rgba[4 * i] >> 2) << 18) | ((rgba[4 * i + 1] >> 2) << 12) | ((rgba[4 * i + 2] >> 2) << 6) | (rgba[4 * i + 3] >> 2);
    let id = buckets.get(key);
    if (id === undefined) {
      id = count.length;
      buckets.set(key, id);
      count.push(0);
      for (const s of sum) s.push(0);
    }
    bucketOf[i] = id;
    count[id]++;
    for (let c = 0; c < 4; c++) sum[c][id] += rgba[4 * i + c];
  }

  const total = count.length;
  const mean = sum.map((s) => Float64Array.from(s, (v, i) => v / count[i]));
  const order = Uint32Array.from({ length: total }, (_, i) => i);

  const measure = (lo: number, hi: number) => {
    const min = [255, 255, 255, 255];
    const top = [0, 0, 0, 0];
    let population = 0;
    for (let j = lo; j < hi; j++) {
      population += count[order[j]];
      for (let c = 0; c < 4; c++) {
        const v = mean[c][order[j]];
        if (v < min[c]) min[c] = v;
        if (v > top[c]) top[c] = v;
      }
    }
    let channel = 0;
    let range = 0;
    for (let c = 0; c < 4; c++) {
      const r = (top[c] - min[c]) * WEIGHT[c];
      if (r > range) { range = r; channel = c; }
    }
    return { lo, hi, population, channel, range };
  };

  const boxes = [measure(0, total)];
  while (boxes.length < max) {
    let pick = -1;
    let best = 0;
    boxes.forEach((b, i) => {
      const score = b.population * b.range;
      if (b.hi - b.lo > 1 && score > best) { best = score; pick = i; }
    });
    if (pick < 0) break;
    const box = boxes[pick];
    const channel = mean[box.channel];
    order.subarray(box.lo, box.hi).sort((x, y) => channel[x] - channel[y]);
    let accumulated = 0;
    let middle = box.lo + 1;
    for (let j = box.lo; j < box.hi - 1; j++) {
      accumulated += count[order[j]];
      middle = j + 1;
      if (accumulated * 2 >= box.population) break;
    }
    boxes.splice(pick, 1, measure(box.lo, middle), measure(middle, box.hi));
  }

  const colors = new Uint8Array(boxes.length * 4);
  boxes.forEach((box, k) => {
    let population = 0;
    const totals = [0, 0, 0, 0];
    for (let j = box.lo; j < box.hi; j++) {
      const b = order[j];
      population += count[b];
      for (let c = 0; c < 4; c++) totals[c] += sum[c][b];
    }
    for (let c = 0; c < 4; c++) colors[k * 4 + c] = Math.round(totals[c] / population);
  });

  // Cada grupo de colores parecidos se asigna a la entrada de paleta más cercana.
  const nearest = new Uint8Array(total);
  for (let b = 0; b < total; b++) {
    let bestDistance = Infinity;
    for (let k = 0; k < boxes.length; k++) {
      let d = 0;
      for (let c = 0; c < 4; c++) d += DISTANCE[c] * (mean[c][b] - colors[k * 4 + c]) ** 2;
      if (d < bestDistance) { bestDistance = d; nearest[b] = k; }
    }
  }
  const indices = new Uint8Array(n);
  for (let i = 0; i < n; i++) indices[i] = nearest[bucketOf[i]];
  return { colors, indices, size: boxes.length };
}

/** Deja primero las entradas con transparencia, para que tRNS sea lo más corto posible. */
function sortByAlpha(p: Palette): Palette {
  const order = Array.from({ length: p.size }, (_, i) => i).sort((a, b) => p.colors[a * 4 + 3] - p.colors[b * 4 + 3] || a - b);
  const remap = new Uint8Array(p.size);
  const colors = new Uint8Array(p.size * 4);
  order.forEach((old, i) => {
    remap[old] = i;
    colors.set(p.colors.subarray(old * 4, old * 4 + 4), i * 4);
  });
  return { colors, size: p.size, indices: p.indices.map((v) => remap[v]) };
}

function pack(indices: Uint8Array, width: number, height: number, depth: number) {
  const row = Math.ceil((width * depth) / 8);
  const raw = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      raw[y * row + ((x * depth) >> 3)] |= indices[y * width + x] << (8 - depth - ((x * depth) & 7));
    }
  }
  return { raw, row };
}

/** Devuelve el PNG reducido y su calidad estimada, o null si no aplica. */
export async function quantizePng(input: Uint8Array, level: Level): Promise<{ data: Uint8Array; psnr: number } | null> {
  const image = await decode(input);
  if (!image || image.depth !== 8 || !CHANNELS[image.colorType]) return null;
  // La transparencia por color clave no se traduce bien a la paleta.
  if (image.chunks.some((c) => c.type === 'tRNS')) return null;

  const { width, height, row, pixels, colorType } = image;
  const channels = CHANNELS[colorType];
  const n = width * height;
  const rgba = new Uint8Array(n * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const s = y * row + x * channels;
      const d = (y * width + x) * 4;
      if (channels < 3) {
        rgba[d] = rgba[d + 1] = rgba[d + 2] = pixels[s];
        rgba[d + 3] = channels === 2 ? pixels[s + 1] : 255;
      } else {
        rgba[d] = pixels[s];
        rgba[d + 1] = pixels[s + 1];
        rgba[d + 2] = pixels[s + 2];
        rgba[d + 3] = channels === 4 ? pixels[s + 3] : 255;
      }
      if (rgba[d + 3] === 0) rgba[d] = rgba[d + 1] = rgba[d + 2] = 0; // el color de un píxel invisible no importa
    }
  }

  const max = PNG_COLORS[level];
  const palette = sortByAlpha(exactPalette(rgba, n, max) ?? medianCut(rgba, n, max));

  let error = 0;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 4; c++) error += (rgba[4 * i + c] - palette.colors[palette.indices[i] * 4 + c]) ** 2;
  }

  const depth = palette.size <= 2 ? 1 : palette.size <= 4 ? 2 : palette.size <= 16 ? 4 : 8;
  const { raw, row: packedRow } = pack(palette.indices, width, height, depth);
  const idat = await compressPixels(raw, packedRow, height, 1);

  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = depth;
  ihdr[9] = 3;
  const plte = new Uint8Array(palette.size * 3);
  let transparent = 0;
  for (let i = 0; i < palette.size; i++) {
    plte.set(palette.colors.subarray(i * 4, i * 4 + 3), i * 3);
    if (palette.colors[i * 4 + 3] < 255) transparent = i + 1;
  }
  const trns = Uint8Array.from({ length: transparent }, (_, i) => palette.colors[i * 4 + 3]);

  const kept: Chunk[] = image.chunks.filter((c) => !DROP.has(c.type));
  const data = serialize([
    { type: 'IHDR', data: ihdr },
    ...kept,
    { type: 'PLTE', data: plte },
    ...(transparent ? [{ type: 'tRNS', data: trns }] : []),
    { type: 'IDAT', data: idat },
    { type: 'IEND', data: new Uint8Array() },
  ], new Uint8Array());
  if (data.length >= input.length) return null;

  const check = await decode(data);
  if (!check || check.colorType !== 3 || check.depth !== depth || check.width !== width
    || check.height !== height || !equal(check.pixels, raw)) {
    throw new Error('La verificación del PNG falló');
  }
  return { data, psnr: psnrFrom(error, n * 4) };
}
