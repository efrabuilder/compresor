import { PDFDocument, PDFPage, StandardFonts, degrees, rgb } from 'pdf-lib';
import { encryptPDF } from '@pdfsmaller/pdf-encrypt-lite';
import { createZip } from '../core/zip';

const load = async (data: Uint8Array) => {
  try {
    return await PDFDocument.load(data);
  } catch (error) {
    if (/encrypt/i.test((error as Error).message)) throw new Error('El PDF tiene contraseña: quítela antes de usarlo aquí');
    throw new Error('No se pudo leer el PDF (¿está dañado?)');
  }
};

const save = async (doc: PDFDocument) => {
  doc.setProducer('Compresor sin pérdida');
  return doc.save();
};

/**
 * Páginas en formato «1-3,5,8-» (1 = primera). El orden escrito se respeta, así que
 * «3,1,2» sirve para reordenar. «ultima» o «n» equivale a la última página.
 */
export function parsePages(spec: string, total: number): number[] {
  const out: number[] = [];
  const num = (s: string) => {
    s = s.trim().toLowerCase();
    if (s === 'n' || s === 'ultima' || s === 'última') return total;
    if (!/^\d+$/.test(s)) throw new Error(`Páginas no válidas: «${spec}»`);
    return Number(s);
  };
  for (const part of spec.split(',').map((p) => p.trim()).filter(Boolean)) {
    const dash = part.indexOf('-');
    const from = dash < 0 ? num(part) : part.slice(0, dash).trim() ? num(part.slice(0, dash)) : 1;
    const to = dash < 0 ? from : part.slice(dash + 1).trim() ? num(part.slice(dash + 1)) : total;
    if (from < 1 || to < 1 || from > total || to > total) throw new Error(`La página ${from > total || to > total ? Math.max(from, to) : 0} no existe (el PDF tiene ${total})`);
    if (from <= to) for (let i = from; i <= to; i++) out.push(i);
    else for (let i = from; i >= to; i--) out.push(i);
  }
  if (!out.length) throw new Error('Indique las páginas, por ejemplo 1-3,5');
  return out;
}

export async function pageCount(data: Uint8Array) {
  return (await load(data)).getPageCount();
}

export async function mergePdfs(files: Uint8Array[]): Promise<Uint8Array> {
  if (files.length < 2) throw new Error('Elija al menos dos PDF');
  const out = await PDFDocument.create();
  for (const file of files) {
    const doc = await load(file);
    for (const page of await out.copyPages(doc, doc.getPageIndices())) out.addPage(page);
  }
  return save(out);
}

/** Extrae (o reordena, si el orden cambia) las páginas indicadas en un PDF nuevo. */
export async function extractPages(data: Uint8Array, pages: number[]): Promise<Uint8Array> {
  const doc = await load(data);
  const out = await PDFDocument.create();
  for (const page of await out.copyPages(doc, pages.map((p) => p - 1))) out.addPage(page);
  return save(out);
}

export async function removePages(data: Uint8Array, pages: number[]): Promise<Uint8Array> {
  const doc = await load(data);
  const drop = new Set(pages);
  if (drop.size >= doc.getPageCount()) throw new Error('No se pueden eliminar todas las páginas');
  const keep = doc.getPageIndices().filter((i) => !drop.has(i + 1)).map((i) => i + 1);
  return extractPages(data, keep);
}

export async function rotatePages(data: Uint8Array, pages: number[], angle: 90 | 180 | 270): Promise<Uint8Array> {
  const doc = await load(data);
  for (const n of new Set(pages)) {
    const page = doc.getPage(n - 1);
    page.setRotation(degrees((page.getRotation().angle + angle) % 360));
  }
  return save(doc);
}

/** Divide en un PDF por página, o en un PDF por cada grupo de rangos («1-3;4-6»). Devuelve un ZIP. */
export async function splitPdf(data: Uint8Array, baseName: string, groups?: string): Promise<Uint8Array> {
  const total = await pageCount(data);
  const sets = groups?.trim()
    ? groups.split(';').map((g) => parsePages(g, total))
    : Array.from({ length: total }, (_, i) => [i + 1]);
  const digits = String(sets.length).length;
  const entries = [];
  for (const [i, pages] of sets.entries()) {
    entries.push({ name: `${baseName}-${String(i + 1).padStart(digits, '0')}.pdf`, data: await extractPages(data, pages) });
  }
  return createZip(entries);
}

export type Corner = 'abajo-derecha' | 'abajo-centro' | 'abajo-izquierda' | 'arriba-derecha' | 'arriba-centro' | 'arriba-izquierda';

export async function addPageNumbers(
  data: Uint8Array,
  opts: { position: Corner; start: number; format: 'n' | 'n-de-total' },
): Promise<Uint8Array> {
  const doc = await load(data);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const total = doc.getPageCount();
  const size = 10;
  doc.getPages().forEach((page, i) => {
    const { width, height } = page.getSize();
    const n = opts.start + i;
    const text = opts.format === 'n' ? `${n}` : `${n} de ${opts.start + total - 1}`;
    const w = font.widthOfTextAtSize(text, size);
    const margin = 28;
    const x = opts.position.endsWith('derecha') ? width - margin - w : opts.position.endsWith('izquierda') ? margin : (width - w) / 2;
    const y = opts.position.startsWith('arriba') ? height - margin : margin - size / 2;
    page.drawText(text, { x, y, size, font, color: rgb(0.2, 0.2, 0.2) });
  });
  return save(doc);
}

export async function addWatermark(
  data: Uint8Array,
  opts: { text: string; opacity: number; angle: number },
): Promise<Uint8Array> {
  const text = opts.text.trim();
  if (!text) throw new Error('Escriba el texto de la marca de agua');
  const doc = await load(data);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  let safeText = '';
  for (const ch of text) { try { font.encodeText(ch); safeText += ch; } catch { safeText += '?'; } }
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    // Tamaño: que el texto ocupe ~70 % del largo de la diagonal.
    const diagonal = Math.hypot(width, height);
    const size = Math.max(12, Math.min(120, (diagonal * 0.7) / font.widthOfTextAtSize(safeText, 1)));
    const w = font.widthOfTextAtSize(safeText, size);
    const rad = (opts.angle * Math.PI) / 180;
    // Se coloca para que el centro del texto quede en el centro de la página.
    const x = width / 2 - (w / 2) * Math.cos(rad) + (size * 0.35) * Math.sin(rad);
    const y = height / 2 - (w / 2) * Math.sin(rad) - (size * 0.35) * Math.cos(rad);
    page.drawText(safeText, { x, y, size, font, rotate: degrees(opts.angle), color: rgb(0.5, 0.5, 0.5), opacity: opts.opacity });
  }
  return save(doc);
}

/** Esquina predefinida, centro, o un punto libre (centro de la caja; x e y entre 0 y 1 desde arriba a la izquierda, como se ve en pantalla). */
export type Place = Corner | 'centro' | { x: number; y: number };

export interface Box {
  /** Esquina inferior izquierda de la caja en el espacio de la página (antes de girar). */
  x: number;
  y: number;
  /** Giro de la página: la caja se dibuja girada en sentido contrario para que se vea derecha. */
  rotate: number;
  /** Convierte un punto de la caja (desde su esquina inferior izquierda) al espacio de la página. */
  at(px: number, py: number): { x: number; y: number };
}

/** Coloca una caja w×h tal como se ve la página en pantalla, incluso si la página está girada. */
export function boxFor(page: PDFPage, w: number, h: number, place: Place, margin = 36): Box {
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  const { width: W, height: H } = page.getSize();
  const [Wd, Hd] = rot % 180 ? [H, W] : [W, H];
  let u: number, v: number;
  if (typeof place === 'object') {
    u = place.x;
    v = place.y;
  } else {
    u = place.endsWith('derecha') ? (Wd - margin - w / 2) / Wd : place.endsWith('izquierda') ? (margin + w / 2) / Wd : 0.5;
    v = place === 'centro' ? 0.5 : place.startsWith('arriba') ? (margin + h / 2) / Hd : (Hd - margin - h / 2) / Hd;
  }
  const clamp = (n: number, half: number, total: number) => Math.min(total - half, Math.max(half, n * total)) / total;
  u = clamp(u, w / 2, Wd);
  v = clamp(v, h / 2, Hd);
  const [cx, cy] = rot === 90 ? [v * W, u * H] : rot === 180 ? [(1 - u) * W, v * H] : rot === 270 ? [(1 - v) * W, (1 - u) * H] : [u * W, (1 - v) * H];
  const t = (rot * Math.PI) / 180;
  const cos = Math.cos(t), sin = Math.sin(t);
  const x = cx - ((w / 2) * cos - (h / 2) * sin);
  const y = cy - ((w / 2) * sin + (h / 2) * cos);
  return { x, y, rotate: rot, at: (px, py) => ({ x: x + px * cos - py * sin, y: y + px * sin + py * cos }) };
}

/** Estampa una imagen de firma (PNG o JPG) en las páginas elegidas. */
export async function signPdf(
  data: Uint8Array,
  signature: { bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' },
  opts: { pages: number[]; position: Place; widthPct: number },
): Promise<Uint8Array> {
  const doc = await load(data);
  const image = signature.mime === 'image/png' ? await doc.embedPng(signature.bytes) : await doc.embedJpg(signature.bytes);
  for (const n of new Set(opts.pages)) {
    const page = doc.getPage(n - 1);
    const rot = ((page.getRotation().angle % 360) + 360) % 360;
    const shown = rot % 180 ? page.getSize().height : page.getSize().width; // ancho tal como se ve
    const w = (shown * opts.widthPct) / 100;
    const h = (w * image.height) / image.width;
    const box = boxFor(page, w, h, opts.position);
    page.drawImage(image, { x: box.x, y: box.y, width: w, height: h, rotate: degrees(box.rotate) });
  }
  return save(doc);
}

/** Cifrado RC4 de 128 bits: evita abrirlo sin la contraseña, pero no es un cifrado moderno. */
export async function protectPdf(data: Uint8Array, password: string): Promise<Uint8Array> {
  if (password.length < 4) throw new Error('La contraseña debe tener al menos 4 caracteres');
  await load(data); // valida que sea un PDF legible y sin contraseña previa
  return encryptPDF(data, password, { ownerPassword: password });
}

/** Reordena: las páginas indicadas van primero y las demás se conservan al final, en su orden. */
export async function reorderPages(data: Uint8Array, pages: number[]): Promise<Uint8Array> {
  const total = await pageCount(data);
  const seen = new Set(pages);
  const rest = Array.from({ length: total }, (_, i) => i + 1).filter((p) => !seen.has(p));
  return extractPages(data, [...pages, ...rest]);
}
