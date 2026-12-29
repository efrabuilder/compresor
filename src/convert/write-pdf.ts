import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from 'pdf-lib';
import { Block, DocModel, Run } from './model';

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 56;
const WIDTH = PAGE_W - 2 * MARGIN;
const BODY = 11;
const SIZES = [22, 18, 15, 13, 12, 11.5];

interface Fonts { regular: PDFFont; bold: PDFFont; italic: PDFFont; boldItalic: PDFFont; mono: PDFFont }
interface Word { text: string; font: PDFFont; width: number; space: number }

export async function writePdf(model: DocModel, title = ''): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const fonts: Fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
    italic: await pdf.embedFont(StandardFonts.HelveticaOblique),
    boldItalic: await pdf.embedFont(StandardFonts.HelveticaBoldOblique),
    mono: await pdf.embedFont(StandardFonts.Courier),
  };
  pdf.setTitle(model.title ?? title);
  pdf.setProducer('Compresor sin pérdida');
  pdf.setCreator('Compresor sin pérdida');

  // Las fuentes estándar solo cubren Latin-1 (Windows-1252): lo demás se sustituye por «?».
  const encodable = new Map<PDFFont, Map<string, boolean>>();
  const safe = (font: PDFFont, text: string) => {
    let cache = encodable.get(font);
    if (!cache) encodable.set(font, (cache = new Map()));
    return [...text.replace(/\t/g, '    ')].map((ch) => {
      let ok = cache!.get(ch);
      if (ok === undefined) {
        try { font.encodeText(ch); ok = true; } catch { ok = false; }
        cache!.set(ch, ok);
      }
      return ok ? ch : '?';
    }).join('');
  };

  let page!: PDFPage;
  let y = 0;
  const newPage = () => { page = pdf.addPage([PAGE_W, PAGE_H]); y = PAGE_H - MARGIN; };
  const ensure = (height: number) => { if (!page || y - height < MARGIN) newPage(); };
  newPage();

  const pick = (r: Run, bold: boolean) => (r.bold || bold ? (r.italic ? fonts.boldItalic : fonts.bold) : r.italic ? fonts.italic : fonts.regular);

  /** Divide los tramos en líneas que caben en el ancho disponible. */
  function wrap(runs: Run[], size: number, width: number, bold = false): Word[][] {
    const lines: Word[][] = [[]];
    let used = 0;
    const current = () => lines[lines.length - 1];
    let endsOpen = false; // el tramo anterior terminó sin espacio: el siguiente se pega (p. ej. «estilo» + «.»)
    for (const run of runs) {
      const glueFirst = endsOpen && !/^\s/.test(run.text) && !run.text.startsWith('\n');
      endsOpen = !!run.text && !/\s$/.test(run.text);
      let firstWord = true;
      const font = pick(run, bold);
      const space = font.widthOfTextAtSize(' ', size);
      const parts = run.text.split('\n');
      parts.forEach((part, p) => {
        if (p > 0) { lines.push([]); used = 0; }
        for (const raw of part.split(/\s+/)) {
          if (!raw) continue;
          let text = safe(font, raw);
          // Palabras más largas que la línea se parten por caracteres.
          while (font.widthOfTextAtSize(text, size) > width) {
            let cut = text.length - 1;
            while (cut > 1 && font.widthOfTextAtSize(text.slice(0, cut), size) > width) cut--;
            if (current().length) { lines.push([]); used = 0; }
            const head = text.slice(0, cut);
            current().push({ text: head, font, width: font.widthOfTextAtSize(head, size), space });
            lines.push([]);
            used = 0;
            text = text.slice(cut);
          }
          const w = font.widthOfTextAtSize(text, size);
          const glue = glueFirst && firstWord && current().length > 0;
          firstWord = false;
          const lead = glue ? 0 : space;
          if (current().length && used + lead + w > width) { lines.push([]); used = 0; }
          const before = current().length ? lead : 0;
          used += before + w;
          current().push({ text, font, width: w, space: before });
        }
      });
    }
    return lines;
  }

  function drawLine(words: Word[], x: number, baseline: number, size: number) {
    let cursor = x;
    words.forEach((w, i) => {
      if (i) cursor += w.space;
      page.drawText(w.text, { x: cursor, y: baseline, size, font: w.font, color: rgb(0, 0, 0) });
      cursor += w.width;
    });
  }

  function paragraph(runs: Run[], size: number, opts: { x?: number; width?: number; bold?: boolean; after?: number; marker?: string } = {}) {
    const x = opts.x ?? MARGIN;
    const width = opts.width ?? WIDTH;
    const lead = size * 1.35;
    const lines = wrap(runs, size, width, opts.bold);
    lines.forEach((words, i) => {
      ensure(lead);
      y -= lead;
      if (i === 0 && opts.marker) {
        const font = fonts.regular;
        const marker = safe(font, opts.marker);
        page.drawText(marker, { x: x - 6 - font.widthOfTextAtSize(marker, size), y, size, font });
      }
      drawLine(words, x, y + size * 0.25, size);
    });
    y -= opts.after ?? 6;
  }

  async function block(b: Block) {
    switch (b.type) {
      case 'heading': {
        const size = SIZES[b.level - 1];
        y -= size * 0.6;
        paragraph(b.runs, size, { bold: true, after: 6 });
        break;
      }
      case 'paragraph': paragraph(b.runs, BODY); break;
      case 'list':
        b.items.forEach((item, i) => paragraph(item, BODY, { x: MARGIN + 24, width: WIDTH - 24, after: 3, marker: b.ordered ? `${i + 1}.` : '•' }));
        y -= 4;
        break;
      case 'code': {
        const size = 9;
        const charW = fonts.mono.widthOfTextAtSize('M', size);
        const perLine = Math.max(10, Math.floor(WIDTH / charW));
        for (const line of b.text.split('\n')) {
          const text = safe(fonts.mono, line);
          for (let i = 0; i === 0 || i < text.length; i += perLine) {
            ensure(size * 1.4);
            y -= size * 1.4;
            page.drawText(text.slice(i, i + perLine), { x: MARGIN, y: y + 2, size, font: fonts.mono });
          }
        }
        y -= 6;
        break;
      }
      case 'rule':
        ensure(14);
        y -= 8;
        page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.7, color: rgb(0.5, 0.5, 0.5) });
        y -= 6;
        break;
      case 'image': {
        const image = b.mime === 'image/png' ? await pdf.embedPng(b.data) : await pdf.embedJpg(b.data);
        const scale = Math.min(1, WIDTH / image.width, (PAGE_H - 2 * MARGIN) / image.height);
        const w = image.width * scale;
        const h = image.height * scale;
        ensure(h);
        y -= h;
        page.drawImage(image, { x: MARGIN, y, width: w, height: h });
        y -= 8;
        break;
      }
      case 'table': {
        const cols = Math.max(1, ...b.rows.map((r) => r.length));
        const colW = WIDTH / cols;
        const size = 9.5;
        const pad = 4;
        const lead = size * 1.35;
        b.rows.forEach((row, ri) => {
          const head = !!b.header && ri === 0;
          const cells = Array.from({ length: cols }, (_, c) => wrap([{ text: row[c] ?? '' }], size, colW - 2 * pad, head));
          const height = Math.max(...cells.map((l) => l.length)) * lead + 2 * pad;
          ensure(height);
          const top = y;
          cells.forEach((lines, c) => {
            const x = MARGIN + c * colW;
            page.drawRectangle({ x, y: top - height, width: colW, height, borderColor: rgb(0.5, 0.5, 0.5), borderWidth: 0.5, color: head ? rgb(0.92, 0.92, 0.92) : undefined });
            lines.forEach((words, li) => drawLine(words, x + pad, top - pad - (li + 1) * lead + size * 0.3, size));
          });
          y -= height;
        });
        y -= 10;
        break;
      }
    }
  }

  for (const b of model.blocks) await block(b);
  return pdf.save();
}
