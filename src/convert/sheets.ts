import readXlsx from 'read-excel-file/universal';
import writeXlsx from 'write-excel-file/universal';
import { DocModel } from './model';

export type Cell = string | number | boolean | Date | null;
export interface Sheet { name: string; rows: Cell[][] }

const pad = (n: number) => String(n).padStart(2, '0');
const dateText = (d: Date) =>
  `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}${d.getUTCHours() || d.getUTCMinutes() || d.getUTCSeconds() ? `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` : ''}`;
export const cellText = (c: Cell): string => (c === null || c === undefined ? '' : c instanceof Date ? dateText(c) : String(c));

/* ---------- CSV / TSV ---------- */

export function parseDelimited(text: string, delimiter?: string): Cell[][] {
  const src = text.replace(/^\uFEFF/, '');
  if (!delimiter) {
    const head = src.split(/\r?\n/, 1)[0];
    const count = (d: string) => head.split(d).length;
    delimiter = [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0];
  }
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch;
    } else if (ch === '"' && !cell) quoted = true;
    else if (ch === delimiter) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.length > 1 || r[0] !== '');
}

/** Los valores se escriben tal cual; solo se entrecomillan los que lo necesitan. */
export function writeDelimited(rows: Cell[][], delimiter: string): string {
  const quote = (s: string) => (/["\r\n]/.test(s) || s.includes(delimiter) ? `"${s.replace(/"/g, '""')}"` : s);
  return `${rows.map((r) => r.map((c) => quote(cellText(c))).join(delimiter)).join('\r\n')}\r\n`;
}

/* ---------- JSON ---------- */

/** Convierte a número las celdas que lo son sin ambigüedad (para JSON y Excel; el CSV se deja tal cual). */
export function inferNumbers(rows: Cell[][]): Cell[][] {
  return rows.map((r, i) => (i === 0 ? r : r.map((c) => (typeof c === 'string' && /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(c) ? Number(c) : c))));
}

export function parseJson(text: string): Cell[][] {
  const data = JSON.parse(text.replace(/^\uFEFF/, ''));
  const scalar = (v: unknown): Cell => (v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : (v as Cell));
  const list = Array.isArray(data) ? data : [data];
  if (list.every((x) => x && typeof x === 'object' && !Array.isArray(x))) {
    const keys: string[] = [];
    for (const item of list) for (const k of Object.keys(item)) if (!keys.includes(k)) keys.push(k);
    return [keys, ...list.map((item) => keys.map((k) => scalar(item[k])))];
  }
  if (list.every(Array.isArray)) return list.map((r) => (r as unknown[]).map(scalar));
  return list.map((v) => [scalar(v)]);
}

export function writeJson(rows: Cell[][]): string {
  const [head = [], ...body] = rows;
  const keys = head.map((h, i) => cellText(h) || `columna${i + 1}`);
  const unique = keys.map((k, i) => (keys.indexOf(k) === i ? k : `${k}_${i + 1}`));
  const value = (c: Cell) => (c instanceof Date ? dateText(c) : c);
  return `${JSON.stringify(body.map((r) => Object.fromEntries(unique.map((k, i) => [k, value(r[i] ?? null)]))), null, 2)}\n`;
}

/* ---------- XLSX ---------- */

export async function readSheets(data: Uint8Array): Promise<Sheet[]> {
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  const result = await readXlsx(buffer);
  return (result as { sheet: string; data: Cell[][] }[]).map((s) => ({ name: s.sheet, rows: s.data }));
}

export async function writeSheets(sheets: Sheet[]): Promise<Uint8Array> {
  const used = new Set<string>();
  const clean = (name: string, i: number) => {
    let base = (name.replace(/[\\/?*[\]:]/g, ' ').trim() || `Hoja${i + 1}`).slice(0, 31);
    let n = 2;
    while (used.has(base.toLowerCase())) base = `${base.slice(0, 28)} ${n++}`;
    used.add(base.toLowerCase());
    return base;
  };
  const pages = sheets.map((s, i) => ({
    sheet: clean(s.name, i),
    data: (s.rows.length ? s.rows : [[null]]).map((row, r) => row.map((c) => {
      if (c === null || c === undefined || c === '') return null;
      const bold = r === 0 ? { fontWeight: 'bold' as const } : {};
      if (typeof c === 'number') return { value: c, type: Number, ...bold };
      if (typeof c === 'boolean') return { value: c, type: Boolean, ...bold };
      if (c instanceof Date) return { value: c, type: Date, format: 'yyyy-mm-dd', ...bold };
      return { value: String(c), ...bold };
    })),
  }));
  const file = await writeXlsx(pages as never);
  return new Uint8Array(await (file as { toArrayBuffer(): Promise<ArrayBuffer> }).toArrayBuffer());
}

/* ---------- Hojas como documento ---------- */

export function sheetsToModel(sheets: Sheet[]): DocModel {
  const blocks: DocModel['blocks'] = [];
  for (const s of sheets) {
    if (sheets.length > 1) blocks.push({ type: 'heading', level: 2, runs: [{ text: s.name }] });
    blocks.push({ type: 'table', header: true, rows: s.rows.map((r) => r.map(cellText)) });
  }
  return { blocks };
}

/** Primera tabla de un documento como hoja (para HTML/Word/Markdown → Excel/CSV/JSON). */
export function modelToSheets(model: DocModel): Sheet[] {
  const tables = model.blocks.filter((b): b is Extract<DocModel['blocks'][number], { type: 'table' }> => b.type === 'table');
  if (!tables.length) throw new Error('El documento no contiene ninguna tabla que convertir');
  return tables.map((t, i) => ({ name: `Tabla ${i + 1}`, rows: t.rows.map((r) => r.map((c): Cell => (c !== '' && /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(c) ? Number(c) : c))) }));
}
