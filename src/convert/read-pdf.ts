import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { Block, DocModel, Run, tidy } from './model';

export function configurePdfWorker(url: string) {
  pdfjs.GlobalWorkerOptions.workerSrc = url;
}

interface Piece { text: string; x: number; y: number; size: number; width: number; bold: boolean; italic: boolean }
interface Line { y: number; x: number; size: number; pieces: Piece[]; page: number }

export function openPdf(data: Uint8Array) {
  return pdfjs.getDocument({ data: data.slice(), useSystemFonts: true });
}

export async function loadPdf(data: Uint8Array) {
  return openPdf(data).promise;
}

async function pageLines(doc: Awaited<ReturnType<typeof loadPdf>>, n: number): Promise<{ lines: Line[]; height: number }> {
  const page = await doc.getPage(n);
  const view = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  try { await page.getOperatorList(); } catch { /* sin información de fuentes: se sigue */ }

  const styles = new Map<string, { bold: boolean; italic: boolean }>();
  const styleOf = (fontName: string) => {
    let s = styles.get(fontName);
    if (!s) {
      let font: { bold?: boolean; italic?: boolean; name?: string } | undefined;
      try { font = page.commonObjs.has(fontName) ? page.commonObjs.get(fontName) : undefined; } catch { /* aún no cargada */ }
      const info = (content.styles as Record<string, { fontFamily?: string }>)[fontName];
      const family = `${font?.name ?? ''} ${info?.fontFamily ?? ''}`;
      s = { bold: !!font?.bold || /bold|black|heavy/i.test(family), italic: !!font?.italic || /italic|oblique/i.test(family) };
      styles.set(fontName, s);
    }
    return s;
  };

  const pieces: Piece[] = [];
  for (const item of content.items) {
    if (!('str' in item) || !item.str.trim()) continue; // los espacios sueltos se reponen por la separación entre piezas
    const [a, b, , , e, f] = item.transform;
    const size = Math.hypot(a, b) || item.height || 10;
    pieces.push({ text: item.str, x: e, y: f, size, width: item.width, ...styleOf(item.fontName) });
  }
  page.cleanup();

  // Agrupa piezas por línea (misma y) y las ordena de izquierda a derecha.
  const lines: Line[] = [];
  for (const p of pieces) {
    const line = lines.find((l) => Math.abs(l.y - p.y) < Math.max(2, p.size * 0.35));
    if (line) line.pieces.push(p);
    else lines.push({ y: p.y, x: p.x, size: p.size, pieces: [p], page: n });
  }
  for (const l of lines) {
    l.pieces.sort((a, b) => a.x - b.x);
    l.x = l.pieces[0].x;
    // El tamaño de la línea es el del texto que más pesa: una viñeta grande no la convierte en título.
    const bySize = new Map<number, number>();
    for (const p of l.pieces) bySize.set(p.size, (bySize.get(p.size) ?? 0) + p.text.trim().length);
    l.size = [...bySize.entries()].sort((a, b) => b[1] - a[1])[0][0];
  }
  lines.sort((a, b) => b.y - a.y);
  return { lines, height: view.height };
}

function lineRuns(line: Line): Run[] {
  const runs: Run[] = [];
  let prevEnd: number | null = null;
  for (const p of line.pieces) {
    let text = p.text;
    if (prevEnd !== null && p.x - prevEnd > p.size * 0.15 && !/^\s/.test(text) && !/\s$/.test(runs[runs.length - 1]?.text ?? '')) text = ` ${text}`;
    runs.push({ text, bold: p.bold, italic: p.italic });
    prevEnd = p.x + p.width;
  }
  return runs;
}

const lineText = (l: Line) => l.pieces.map((p) => p.text).join('').trim();
const BULLET = /^([•◦▪●○■\-–—*·])\s+/;
const NUMBERED = /^(\d{1,3})[.)]\s+/;

function stripMarker(runs: Run[], re: RegExp): Run[] {
  const out = runs.map((r) => ({ ...r }));
  if (out.length) out[0].text = out[0].text.replace(/^\s+/, '').replace(re, '');
  return out;
}

export async function readPdf(data: Uint8Array): Promise<DocModel> {
  const doc = await loadPdf(data);
  const pages: { lines: Line[]; height: number }[] = [];
  for (let n = 1; n <= doc.numPages; n++) pages.push(await pageLines(doc, n));
  const title = await doc.getMetadata().then((m) => (m.info as { Title?: string } | undefined)?.Title?.trim()).catch(() => undefined);

  const all = pages.flatMap((p) => p.lines);
  if (!all.some((l) => lineText(l))) {
    throw new Error('El PDF no tiene texto seleccionable (parece escaneado). Este convertidor no incluye OCR.');
  }

  // Quita encabezados y pies repetidos en varias páginas, y números de página sueltos.
  const norm = (l: Line) => lineText(l).replace(/\d+/g, '#');
  const margins = new Map<string, Set<number>>();
  pages.forEach((p, i) => {
    for (const l of p.lines) {
      const edge = l.y > p.height * 0.9 || l.y < p.height * 0.1;
      if (!edge) continue;
      const key = norm(l);
      if (!margins.has(key)) margins.set(key, new Set());
      margins.get(key)!.add(i);
    }
  });
  const repeated = (l: Line, p: { height: number }) =>
    (l.y > p.height * 0.9 || l.y < p.height * 0.1) &&
    ((pages.length > 1 && (margins.get(norm(l))?.size ?? 0) >= Math.min(2, pages.length)) || /^(página|page|pág\.?)?\s*\d+(\s*(de|of|\/)\s*\d+)?$/i.test(lineText(l)));

  // Tamaño de cuerpo = el más frecuente (ponderado por cantidad de caracteres).
  const weight = new Map<number, number>();
  for (const l of all) {
    const key = Math.round(l.size * 2) / 2;
    weight.set(key, (weight.get(key) ?? 0) + lineText(l).length);
  }
  const body = [...weight.entries()].sort((a, b) => b[1] - a[1])[0][0];

  const blocks: Block[] = [];
  let para: { runs: Run[]; lastY: number; lastPage: number; lastX: number } | null = null;
  let list: { ordered: boolean; items: Run[][] } | null = null;

  const flushPara = () => {
    if (para) {
      const runs = tidy(para.runs);
      if (runs.length) blocks.push({ type: 'paragraph', runs });
    }
    para = null;
  };
  const flushList = () => { if (list) blocks.push({ type: 'list', ordered: list.ordered, items: list.items.map(tidy) }); list = null; };
  const flush = () => { flushPara(); flushList(); };

  const join = (target: Run[], next: Run[]) => {
    const last = target[target.length - 1];
    if (last && /[a-záéíóúüñ]-$/i.test(last.text) && /^[a-záéíóúüñ]/.test(next[0]?.text ?? '')) last.text = last.text.slice(0, -1);
    else if (last && !/\s$/.test(last.text)) target.push({ text: ' ' });
    target.push(...next);
  };

  pages.forEach((p) => {
    let prev: Line | null = null;
    for (const l of p.lines) {
      const text = lineText(l);
      if (!text || repeated(l, p)) continue;
      const runs = lineRuns(l);
      const ratio = l.size / body;
      const allBold = l.pieces.every((x) => x.bold || !x.text.trim());
      const gap = prev ? prev.y - l.y : 0;

      if (ratio >= 1.12 || (allBold && text.length < 90 && !BULLET.test(text) && !NUMBERED.test(text) && (!prev || gap > body * 1.6))) {
        flush();
        const level = ratio >= 1.8 ? 1 : ratio >= 1.4 ? 2 : ratio >= 1.2 ? 3 : 4;
        const last = blocks[blocks.length - 1];
        if (last && last.type === 'heading' && last.level === level && prev && Math.abs(prev.size - l.size) < 0.5 && gap < l.size * 1.4) {
          last.runs.push({ text: ' ' }, ...runs.map((r) => ({ ...r, bold: undefined, italic: undefined })));
        } else blocks.push({ type: 'heading', level: level as 1, runs: tidy(runs.map((r) => ({ ...r, bold: undefined, italic: undefined }))) });
        prev = l;
        continue;
      }

      // El marcador puede venir como pieza propia («•», «1», «2.») o pegado al texto.
      const first = l.pieces[0];
      const firstText = first.text.trim();
      const apart = l.pieces.length > 1 && l.pieces[1].x - (first.x + first.width) > l.size * 0.3;
      const pieceBullet = apart && /^[•◦▪●○■·]$/.test(firstText);
      const pieceNumber = apart && /^\d{1,2}[.)]?$/.test(firstText);
      const bullet = pieceBullet || BULLET.test(text);
      const numbered = pieceNumber || NUMBERED.test(text);
      if (bullet || numbered) {
        flushPara();
        const ordered = !bullet;
        if (list && list.ordered !== ordered) flushList();
        if (!list) list = { ordered, items: [] };
        list.items.push(pieceBullet || pieceNumber ? runs.slice(1) : stripMarker(runs, bullet ? BULLET : NUMBERED));
        prev = l;
        continue;
      }

      // Continuación de un elemento de lista (sangrada respecto al marcador, sin hueco grande).
      if (list && gap < body * 1.8 && l.x > p.lines[0].x) {
        join(list.items[list.items.length - 1], runs);
        prev = l;
        continue;
      }
      flushList();

      const newPage = !!para && para.lastPage !== l.page;
      const bigGap = !!para && !newPage && gap > body * 1.55;
      const indented = !!para && !newPage && l.x > para.lastX + body * 1.2 && gap > body * 1.2;
      if (para && (bigGap || indented)) flushPara();
      if (!para) para = { runs: [], lastY: l.y, lastPage: l.page, lastX: l.x };
      if (para.runs.length) join(para.runs, runs);
      else para.runs.push(...runs);
      para.lastY = l.y;
      para.lastPage = l.page;
      para.lastX = l.x;
      prev = l;
    }
  });
  flush();
  return { title: title || undefined, blocks };
}
