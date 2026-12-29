import { DocModel } from './model';
import { Format, categoryOf, detectFormat, targetsFor } from './formats';
import { RasterFormat, decodeImage, encodeImage, imageToPdf, pdfToImages, MIME } from './images';
import { readDocx } from './read-docx';
import { readHtml } from './read-html';
import { readMarkdown } from './read-markdown';
import { readPdf } from './read-pdf';
import { readText } from './read-text';
import { Cell, Sheet, inferNumbers, modelToSheets, parseDelimited, parseJson, readSheets, sheetsToModel, writeDelimited, writeJson, writeSheets } from './sheets';
import { decodeText, encodeText, splitName } from './util';
import { writeDocx } from './write-docx';
import { writeHtml } from './write-html';
import { writeMarkdown } from './write-markdown';
import { writePdf } from './write-pdf';
import { writeText } from './write-text';

export { configurePdfWorker } from './read-pdf';
export { detectFormat, targetsFor, categoryOf, LABELS } from './formats';
export type { Format } from './formats';

export interface Converted { name: string; data: Uint8Array; note?: string }

async function readSheetsOf(format: Format, data: Uint8Array): Promise<Sheet[]> {
  if (format === 'xlsx') return readSheets(data);
  const text = decodeText(data);
  const rows: Cell[][] = format === 'json' ? parseJson(text) : parseDelimited(text, format === 'tsv' ? '\t' : ',');
  return [{ name: 'Hoja1', rows }];
}

async function readModel(format: Format, data: Uint8Array): Promise<DocModel> {
  switch (format) {
    case 'pdf': return readPdf(data);
    case 'docx': return readDocx(data);
    case 'html': return readHtml(decodeText(data));
    case 'md': return readMarkdown(decodeText(data));
    case 'txt': return readText(decodeText(data));
    default: return sheetsToModel(await readSheetsOf(format, data));
  }
}

async function writeModel(model: DocModel, target: Format, title: string): Promise<Uint8Array> {
  switch (target) {
    case 'docx': return writeDocx(model);
    case 'pdf': return writePdf(model, title);
    case 'html': return encodeText(writeHtml(model, title));
    case 'md': return encodeText(writeMarkdown(model));
    case 'txt': return encodeText(writeText(model));
    default: throw new Error(`No se puede crear ${target}`);
  }
}

export async function convertFile(file: File, path: string, target: Format): Promise<Converted> {
  const source = detectFormat(file.name);
  if (!source) throw new Error('Formato de entrada no admitido');
  if (!targetsFor(source).includes(target)) throw new Error(`No se puede convertir ${source.toUpperCase()} a ${target.toUpperCase()}`);
  const { dir, stem } = splitName(path);
  const name = (ext: string) => `${dir}${stem}.${ext}`;
  const data = new Uint8Array(await file.arrayBuffer());
  const category = categoryOf(source);

  if (category === 'image') {
    if (target === 'pdf') return { name: name('pdf'), data: await imageToPdf(data, source === 'jpg' ? 'image/jpeg' : source === 'svg' ? 'image/svg+xml' : MIME[source as RasterFormat]) };
    const canvas = await decodeImage(data, source === 'svg' ? 'image/svg+xml' : source === 'jpg' ? 'image/jpeg' : MIME[source as RasterFormat]);
    return { name: name(target), data: await encodeImage(canvas, target as RasterFormat) };
  }

  if (source === 'pdf' && ['png', 'jpg', 'webp'].includes(target)) {
    return { name: name('zip'), data: await pdfToImages(data, target as RasterFormat, stem), note: 'ZIP con una imagen por página' };
  }

  if (target === 'xlsx' || target === 'csv' || target === 'tsv' || target === 'json') {
    let sheets = category === 'sheet' ? await readSheetsOf(source, data) : modelToSheets(await readModel(source, data));
    if ((target === 'xlsx' || target === 'json') && (source === 'csv' || source === 'tsv')) sheets = sheets.map((s) => ({ ...s, rows: inferNumbers(s.rows) }));
    let note: string | undefined;
    if (target === 'xlsx') return { name: name('xlsx'), data: await writeSheets(sheets) };
    if (sheets.length > 1) note = `Solo se convirtió la primera de ${sheets.length} hojas`;
    const rows = sheets[0].rows;
    const text = target === 'json' ? writeJson(rows) : writeDelimited(rows, target === 'tsv' ? '\t' : ',');
    return { name: name(target), data: encodeText(target === 'json' ? text : `\uFEFF${text}`), note };
  }

  const model = await readModel(source, data);
  if (!model.blocks.length) throw new Error('El archivo no tiene contenido que convertir');
  return { name: name(target), data: await writeModel(model, target, stem) };
}
