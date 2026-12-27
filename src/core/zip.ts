import { concat, crc32 } from './bytes';
import { deflateMax, inflate } from './deflate';

export interface ZipEntry {
  name: string;
  data: Uint8Array;
  modified?: Date;
}

const MAX_32 = 0xffffffff;

function record(size: number, fields: [offset: number, bytes: 2 | 4, value: number][]) {
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  for (const [offset, bytes, value] of fields) {
    if (bytes === 2) view.setUint16(offset, value, true);
    else view.setUint32(offset, value, true);
  }
  return out;
}

/** Quita rutas y evita nombres repetidos (sin distinguir mayúsculas). */
export function safeNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((raw) => {
    const base = raw.split(/[\\/]/).pop()!.replace(/[\u0000-\u001f]/g, '');
    const clean = base === '' || base === '.' || base === '..' ? 'archivo' : base;
    const dot = clean.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ''];
    let name = clean;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${stem} (${i})${ext}`;
    used.add(name.toLowerCase());
    return name;
  });
}

/** Como safeNames, pero conserva las carpetas: quita «..», rutas absolutas y caracteres de control. */
export function safePaths(paths: string[]): string[] {
  const used = new Set<string>();
  return paths.map((raw) => {
    const parts = raw
      .split(/[\\/]/)
      .map((p) => p.replace(/[\u0000-\u001f]/g, ''))
      .filter((p) => p !== '' && p !== '.' && p !== '..');
    const last = parts.pop() ?? 'archivo';
    const dir = parts.length ? `${parts.join('/')}/` : '';
    const dot = last.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [last.slice(0, dot), last.slice(dot)] : [last, ''];
    let name = dir + last;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${dir}${stem} (${i})${ext}`;
    used.add(name.toLowerCase());
    return name;
  });
}

export async function createZip(entries: ZipEntry[]): Promise<Uint8Array> {
  if (entries.length >= 0xffff) throw new Error('Demasiados archivos para un ZIP');
  const names = safePaths(entries.map((e) => e.name));
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (let i = 0; i < entries.length; i++) {
    const { data, modified = new Date() } = entries[i];
    const name = new TextEncoder().encode(names[i]);
    const packed = await deflateMax(data, 'deflate-raw');
    const method = packed.length < data.length ? 8 : 0;
    const body = method ? packed : data;
    const year = Math.min(2107, Math.max(1980, modified.getFullYear()));
    const time = (modified.getHours() << 11) | (modified.getMinutes() << 5) | (modified.getSeconds() >> 1);
    const date = ((year - 1980) << 9) | ((modified.getMonth() + 1) << 5) | modified.getDate();
    const crc = crc32(data);

    const header = record(30, [
      [0, 4, 0x04034b50], [4, 2, 20], [6, 2, 0x0800], [8, 2, method], [10, 2, time], [12, 2, date],
      [14, 4, crc], [18, 4, body.length], [22, 4, data.length], [26, 2, name.length],
    ]);
    central.push(record(46, [
      [0, 4, 0x02014b50], [4, 2, 20], [6, 2, 20], [8, 2, 0x0800], [10, 2, method], [12, 2, time],
      [14, 2, date], [16, 4, crc], [20, 4, body.length], [24, 4, data.length], [28, 2, name.length],
      [42, 4, offset],
    ]), name);
    local.push(header, name, body);
    offset += header.length + name.length + body.length;
    if (offset > MAX_32) throw new Error('El ZIP superaría los 4 GB');
  }

  const directory = concat(central);
  const end = record(22, [
    [0, 4, 0x06054b50], [8, 2, entries.length], [10, 2, entries.length],
    [12, 4, directory.length], [16, 4, offset],
  ]);
  return concat([...local, directory, end]);
}

/** Lector de los ZIP generados por esta app; se usa para verificarlos. */
export async function readZip(zip: Uint8Array): Promise<ZipEntry[]> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const end = zip.length - 22;
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw new Error('ZIP no válido');
  const count = view.getUint16(end + 10, true);
  let p = view.getUint32(end + 16, true);
  const entries: ZipEntry[] = [];

  for (let i = 0; i < count; i++) {
    const method = view.getUint16(p + 10, true);
    const crc = view.getUint32(p + 16, true);
    const size = view.getUint32(p + 20, true);
    const nameLength = view.getUint16(p + 28, true);
    const at = view.getUint32(p + 42, true);
    const name = new TextDecoder().decode(zip.subarray(p + 46, p + 46 + nameLength));
    const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
    const body = zip.subarray(start, start + size);
    const data = method === 8 ? await inflate(body, 'deflate-raw') : body.slice();
    if (crc32(data) !== crc) throw new Error(`Error de integridad en ${name}`);
    entries.push({ name, data });
    p += 46 + nameLength;
  }
  return entries;
}
