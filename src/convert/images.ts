import { createZip } from '../core/zip';
import { PDFDocument } from 'pdf-lib';
import { loadPdf } from './read-pdf';
import { imageInfo } from './image-size';

export type RasterFormat = 'png' | 'jpg' | 'webp' | 'avif' | 'bmp' | 'gif';

export const MIME: Record<RasterFormat, string> = {
  png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', gif: 'image/gif',
};

function canvasOf(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

/** Decodifica cualquier imagen que el navegador entienda (PNG, JPG, WebP, GIF, BMP, AVIF, SVG). */
export async function decodeImage(data: Uint8Array, mime: string): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => { throw new Error('No se pudo leer la imagen'); });
    const width = img.naturalWidth || 300;
    const height = img.naturalHeight || 150;
    const canvas = canvasOf(width, height);
    canvas.getContext('2d')!.drawImage(img, 0, 0, width, height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const toBlob = (canvas: HTMLCanvasElement, mime: string, quality?: number) =>
  new Promise<Blob | null>((ok) => canvas.toBlob(ok, mime, quality));

/** El JPG no tiene transparencia: se rellena con blanco para que no quede negro. */
function flatten(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const flat = canvasOf(canvas.width, canvas.height);
  const ctx = flat.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, flat.width, flat.height);
  ctx.drawImage(canvas, 0, 0);
  return flat;
}

function encodeBmp(canvas: HTMLCanvasElement): Uint8Array {
  const { width, height } = canvas;
  const px = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
  const row = width * 4;
  const out = new Uint8Array(54 + row * height);
  const v = new DataView(out.buffer);
  out.set([0x42, 0x4d]);
  v.setUint32(2, out.length, true);
  v.setUint32(10, 54, true);
  v.setUint32(14, 40, true);
  v.setInt32(18, width, true);
  v.setInt32(22, height, true);
  v.setUint16(26, 1, true);
  v.setUint16(28, 32, true);
  v.setUint32(34, row * height, true);
  for (let y = 0; y < height; y++) {
    const src = (height - 1 - y) * row;
    for (let x = 0; x < width; x++) {
      const s = src + x * 4;
      const d = 54 + y * row + x * 4;
      out[d] = px[s + 2];
      out[d + 1] = px[s + 1];
      out[d + 2] = px[s];
      out[d + 3] = px[s + 3];
    }
  }
  return out;
}

/** GIF con paleta fija 6×6×6 (216 colores) + transparencia; suficiente para uso personal. */
function encodeGif(canvas: HTMLCanvasElement): Uint8Array {
  const { width, height } = canvas;
  const px = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
  const TRANSPARENT = 216;
  const indices = new Uint8Array(width * height);
  const level = (c: number) => Math.round(c / 51);
  for (let i = 0; i < indices.length; i++) {
    const p = i * 4;
    indices[i] = px[p + 3] < 128 ? TRANSPARENT : level(px[p]) * 36 + level(px[p + 1]) * 6 + level(px[p + 2]);
  }
  const bytes: number[] = [];
  const word = (n: number) => bytes.push(n & 255, n >> 8);
  bytes.push(...[...'GIF89a'].map((c) => c.charCodeAt(0)));
  word(width); word(height);
  bytes.push(0xf7, 0, 0); // paleta global de 256 entradas
  for (let i = 0; i < 256; i++) {
    if (i < 216) bytes.push(Math.floor(i / 36) * 51, Math.floor((i % 36) / 6) * 51, (i % 6) * 51);
    else bytes.push(0, 0, 0);
  }
  bytes.push(0x21, 0xf9, 4, 1, 0, 0, TRANSPARENT, 0); // transparencia
  bytes.push(0x2c); word(0); word(0); word(width); word(height); bytes.push(0);
  bytes.push(8); // tamaño mínimo de código LZW
  // LZW
  const blocks: number[] = [];
  let acc = 0, bits = 0;
  const out = (code: number, size: number) => {
    acc |= code << bits;
    bits += size;
    while (bits >= 8) { blocks.push(acc & 255); acc >>>= 8; bits -= 8; }
  };
  const CLEAR = 256, END = 257;
  let dict = new Map<number, number>();
  let next = 258, size = 9;
  out(CLEAR, size);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    const hit = dict.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    out(prefix, size);
    dict.set(key, next++);
    if (next > (1 << size) && size < 12) size++;
    if (next >= 4096) { out(CLEAR, size); dict = new Map(); next = 258; size = 9; }
    prefix = k;
  }
  out(prefix, size);
  out(END, size);
  if (bits) blocks.push(acc & 255);
  for (let i = 0; i < blocks.length; i += 255) {
    const chunk = blocks.slice(i, i + 255);
    bytes.push(chunk.length, ...chunk);
  }
  bytes.push(0, 0x3b);
  return Uint8Array.from(bytes);
}

export async function encodeImage(canvas: HTMLCanvasElement, format: RasterFormat, quality = 0.92): Promise<Uint8Array> {
  if (format === 'bmp') return encodeBmp(canvas);
  if (format === 'gif') return encodeGif(canvas);
  const source = format === 'jpg' ? flatten(canvas) : canvas;
  const blob = await toBlob(source, MIME[format], format === 'png' ? undefined : quality);
  // Si el navegador no sabe codificar el formato, devuelve PNG: se detecta y se avisa.
  if (!blob || blob.type !== MIME[format]) throw new Error(`Este navegador no puede crear archivos ${format.toUpperCase()}`);
  return new Uint8Array(await blob.arrayBuffer());
}

export async function imageToPdf(data: Uint8Array, mime: string): Promise<Uint8Array> {
  let bytes = data;
  let info = imageInfo(data);
  if (!info) {
    bytes = await encodeImage(await decodeImage(data, mime), 'png');
    info = imageInfo(bytes)!;
  }
  const pdf = await PDFDocument.create();
  pdf.setProducer('Compresor sin pérdida');
  const image = info.mime === 'image/png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
  const page = pdf.addPage([image.width, image.height]);
  page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
  return pdf.save();
}

/** Cada página del PDF como imagen; devuelve un ZIP con una imagen por página. */
export async function pdfToImages(data: Uint8Array, format: RasterFormat, baseName: string): Promise<Uint8Array> {
  const doc = await loadPdf(data);
  const entries = [];
  const digits = String(doc.numPages).length;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = canvasOf(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, canvas, viewport }).promise;
    page.cleanup();
    entries.push({ name: `${baseName}-${String(n).padStart(digits, '0')}.${format}`, data: await encodeImage(canvas, format) });
  }
  return createZip(entries);
}
