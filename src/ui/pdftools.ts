import { MAX_FILE_SIZE } from '../core/compress';
import { download } from './download';
import { formatSize } from './format';
import type * as Tools from '../pdftools';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const drop = $('pdrop');
const input = $<HTMLInputElement>('pfiles');
const tool = $<HTMLSelectElement>('ptool');
const opts = $('popts');
const apply = $<HTMLButtonElement>('papply');
const clear = $<HTMLButtonElement>('pclear');
const summary = $('psummary');
const list = $('plist');

let lib: Promise<typeof Tools> | undefined;
const load = () => (lib ??= import('../pdftools'));

interface Item { file: File; item: HTMLElement; detail: HTMLElement }
let items: Item[] = [];
let busy = false;

function text(parent: HTMLElement, tag: string, value: string) {
  const element = document.createElement(tag);
  element.textContent = value; // nunca innerHTML: los nombres vienen del usuario
  parent.append(element);
  return element;
}

// --- Opciones por herramienta ---------------------------------------------
type Field = { id: string; label: string; kind: 'text' | 'number' | 'password' | 'select'; value?: string; placeholder?: string; options?: [string, string][] };
const CORNERS: [string, string][] = [
  ['abajo-derecha', 'Abajo a la derecha'], ['abajo-centro', 'Abajo al centro'], ['abajo-izquierda', 'Abajo a la izquierda'],
  ['arriba-derecha', 'Arriba a la derecha'], ['arriba-centro', 'Arriba al centro'], ['arriba-izquierda', 'Arriba a la izquierda'],
];
const FIELDS: Record<string, Field[]> = {
  unir: [],
  dividir: [{ id: 'groups', label: 'Grupos de páginas (opcional). Vacío = un PDF por página. Ejemplo: 1-3;4-6', kind: 'text' }],
  extraer: [{ id: 'pages', label: 'Páginas a extraer. Ejemplo: 1-3,5', kind: 'text', placeholder: '1-3,5' }],
  eliminar: [{ id: 'pages', label: 'Páginas a eliminar. Ejemplo: 2,4-6', kind: 'text', placeholder: '2,4-6' }],
  ordenar: [{ id: 'pages', label: 'Nuevo orden (las que no escriba quedan al final). Ejemplo: 3,1,2', kind: 'text', placeholder: '3,1,2' }],
  rotar: [
    { id: 'pages', label: 'Páginas (vacío = todas)', kind: 'text' },
    { id: 'angle', label: 'Giro', kind: 'select', options: [['90', '90° a la derecha'], ['180', '180°'], ['270', '90° a la izquierda']] },
  ],
  numerar: [
    { id: 'position', label: 'Posición', kind: 'select', options: CORNERS },
    { id: 'start', label: 'Empezar en', kind: 'number', value: '1' },
    { id: 'format', label: 'Formato', kind: 'select', options: [['n', '1, 2, 3…'], ['n-de-total', '1 de 10, 2 de 10…']] },
  ],
  marca: [
    { id: 'text', label: 'Texto', kind: 'text', value: 'BORRADOR' },
    { id: 'opacity', label: 'Opacidad (10–100 %)', kind: 'number', value: '25' },
    { id: 'angle', label: 'Ángulo (grados)', kind: 'number', value: '45' },
  ],
  firmar: [
    { id: 'pages', label: 'Páginas a firmar. Ejemplo: n (la última), 1, 1-3', kind: 'text', value: 'n' },
    { id: 'position', label: 'Posición', kind: 'select', options: [...CORNERS, ['centro', 'Centro']] },
    { id: 'width', label: 'Ancho de la firma (% de la página)', kind: 'number', value: '25' },
  ],
  proteger: [{ id: 'password', label: 'Contraseña (mínimo 4 caracteres)', kind: 'password' }],
};
const HINTS: Record<string, string> = {
  proteger: 'Usa cifrado RC4 de 128 bits: impide abrir el archivo sin la contraseña, pero no es un cifrado moderno. Guarde la contraseña: no hay forma de recuperarla.',
  firmar: 'Estampa una imagen de su firma. No es una firma digital con certificado.',
  unir: 'Se unen en el orden de la lista; use ↑ ↓ para cambiarlo.',
};

const values: Record<string, string> = {};
let pad: { canvas: HTMLCanvasElement; dirty: () => boolean; upload: HTMLInputElement } | undefined;

function buildSignaturePad() {
  const wrap = document.createElement('div');
  text(wrap, 'span', 'Dibuje su firma o suba una imagen (PNG con fondo transparente funciona mejor):');
  const canvas = document.createElement('canvas');
  canvas.id = 'sigpad';
  canvas.width = 480;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.lineWidth = 2.5;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.strokeStyle = '#111';
  let drawing = false;
  let touched = false;
  const at = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return [((e.clientX - r.left) * canvas.width) / r.width, ((e.clientY - r.top) * canvas.height) / r.height] as const;
  };
  canvas.onpointerdown = (e) => { drawing = true; touched = true; canvas.setPointerCapture(e.pointerId); ctx.beginPath(); ctx.moveTo(...at(e)); };
  canvas.onpointermove = (e) => { if (drawing) { ctx.lineTo(...at(e)); ctx.stroke(); } };
  canvas.onpointerup = canvas.onpointercancel = () => { drawing = false; };
  const buttons = document.createElement('div');
  const wipe = text(buttons, 'button', 'Borrar firma') as HTMLButtonElement;
  wipe.type = 'button';
  wipe.onclick = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); touched = false; upload.value = ''; };
  const upload = document.createElement('input');
  upload.type = 'file';
  upload.accept = 'image/png,image/jpeg';
  buttons.append(' ', upload);
  wrap.append(document.createElement('br'), canvas, buttons);
  pad = { canvas, dirty: () => touched, upload };
  return wrap;
}

function renderOptions() {
  opts.replaceChildren();
  pad = undefined;
  if (HINTS[tool.value]) text(opts, 'p', HINTS[tool.value]);
  for (const f of FIELDS[tool.value]) {
    const label = document.createElement('label');
    text(label, 'span', f.label);
    let control: HTMLInputElement | HTMLSelectElement;
    if (f.kind === 'select') {
      control = document.createElement('select');
      for (const [value, name] of f.options!) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = name;
        control.append(option);
      }
    } else {
      control = document.createElement('input');
      control.type = f.kind;
      if (f.placeholder) control.placeholder = f.placeholder;
    }
    if (f.value !== undefined) control.value = f.value;
    control.id = `p-${f.id}`;
    label.append(control);
    opts.append(label);
  }
  if (tool.value === 'firmar') opts.append(buildSignaturePad());
  for (const li of items) li.detail.textContent = detailOf(li.file);
  drawList();
}
const val = (id: string) => ($<HTMLInputElement>(`p-${id}`)?.value ?? values[id] ?? '').trim();

// --- Lista de archivos -----------------------------------------------------
const detailOf = (file: File) => formatSize(file.size);

function drawList() {
  list.replaceChildren();
  items.forEach((it, i) => {
    list.append(it.item);
    const actions = it.item.querySelector('.actions') as HTMLElement;
    actions.querySelectorAll('.move').forEach((b) => b.remove());
    if (tool.value === 'unir' && items.length > 1) {
      const up = text(actions, 'button', '↑');
      const down = text(actions, 'button', '↓');
      for (const b of [up, down]) { b.className = 'move'; (b as HTMLButtonElement).type = 'button'; actions.prepend(b); }
      (up as HTMLButtonElement).disabled = i === 0;
      (down as HTMLButtonElement).disabled = i === items.length - 1;
      up.onclick = () => { [items[i - 1], items[i]] = [items[i], items[i - 1]]; drawList(); };
      down.onclick = () => { [items[i + 1], items[i]] = [items[i], items[i + 1]]; drawList(); };
    }
  });
  apply.hidden = !items.length;
  clear.hidden = !items.length;
}

function add(files: File[]) {
  const pdfs = files.filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
  if (pdfs.length < files.length) summary.textContent = 'Solo se aceptan archivos PDF';
  else summary.textContent = '';
  for (const file of pdfs) {
    const item = text(list, 'li', '');
    const info = text(item, 'div', '');
    text(info, 'strong', file.name);
    const detail = text(info, 'span', file.size > MAX_FILE_SIZE ? 'Supera los 200 MB' : detailOf(file));
    const actions = text(item, 'div', '');
    actions.className = 'actions';
    const entry: Item = { file, item, detail };
    text(actions, 'button', 'Quitar').onclick = () => { items = items.filter((x) => x !== entry); item.remove(); drawList(); };
    if (file.size <= MAX_FILE_SIZE) items.push(entry); else item.remove();
  }
  drawList();
}

function reset() {
  items = [];
  list.replaceChildren();
  summary.textContent = '';
  drawList();
}

// --- Aplicar ----------------------------------------------------------------
const stem = (name: string) => name.replace(/\.pdf$/i, '');

async function signatureImage(): Promise<{ bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' }> {
  const file = pad?.upload.files?.[0];
  if (file) {
    if (file.type !== 'image/png' && file.type !== 'image/jpeg') throw new Error('La firma debe ser PNG o JPG');
    return { bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type };
  }
  if (!pad?.dirty()) throw new Error('Dibuje su firma o suba una imagen');
  const blob = await new Promise<Blob | null>((ok) => pad!.canvas.toBlob(ok, 'image/png'));
  if (!blob) throw new Error('No se pudo leer la firma');
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/png' };
}

async function run(t: typeof Tools, file: File): Promise<{ name: string; data: Uint8Array }> {
  const data = new Uint8Array(await file.arrayBuffer());
  const base = stem(file.name);
  const total = async () => t.pageCount(data);
  switch (tool.value) {
    case 'dividir': return { name: `${base}-dividido.zip`, data: await t.splitPdf(data, base, val('groups')) };
    case 'extraer': return { name: `${base}-extraido.pdf`, data: await t.extractPages(data, t.parsePages(val('pages'), await total())) };
    case 'eliminar': return { name: `${base}-sin-paginas.pdf`, data: await t.removePages(data, t.parsePages(val('pages'), await total())) };
    case 'ordenar': return { name: `${base}-reordenado.pdf`, data: await t.reorderPages(data, t.parsePages(val('pages'), await total())) };
    case 'rotar': {
      const n = await total();
      const pages = val('pages') ? t.parsePages(val('pages'), n) : Array.from({ length: n }, (_, i) => i + 1);
      return { name: `${base}-rotado.pdf`, data: await t.rotatePages(data, pages, Number(val('angle')) as 90) };
    }
    case 'numerar': {
      const start = Math.trunc(Number(val('start')));
      if (!Number.isFinite(start)) throw new Error('El número inicial no es válido');
      return { name: `${base}-numerado.pdf`, data: await t.addPageNumbers(data, { position: val('position') as Tools.Corner, start, format: val('format') as 'n' }) };
    }
    case 'marca': {
      const opacity = Math.min(100, Math.max(10, Number(val('opacity')) || 25)) / 100;
      return { name: `${base}-marca.pdf`, data: await t.addWatermark(data, { text: val('text'), opacity, angle: Number(val('angle')) || 0 }) };
    }
    case 'firmar': {
      const signature = await signatureImage();
      const widthPct = Math.min(80, Math.max(5, Number(val('width')) || 25));
      return { name: `${base}-firmado.pdf`, data: await t.signPdf(data, signature, { pages: t.parsePages(val('pages') || 'n', await total()), position: val('position') as Tools.Corner, widthPct }) };
    }
    case 'proteger': return { name: `${base}-protegido.pdf`, data: await t.protectPdf(data, $<HTMLInputElement>('p-password').value) };
    default: throw new Error('Herramienta no válida');
  }
}

apply.onclick = async () => {
  if (busy) return;
  busy = true;
  apply.disabled = true;
  summary.textContent = '';
  try {
    const t = await load();
    if (tool.value === 'unir') {
      if (items.length < 2) throw new Error('Elija al menos dos PDF');
      const out = await t.mergePdfs(await Promise.all(items.map(async (i) => new Uint8Array(await i.file.arrayBuffer()))));
      finish(items[0], { name: 'unido.pdf', data: out }, true);
    } else {
      for (const it of [...items]) {
        it.detail.textContent = 'Procesando…';
        try { finish(it, await run(t, it.file)); } catch (error) { it.detail.textContent = (error as Error).message; }
      }
    }
  } catch (error) {
    summary.textContent = (error as Error).message;
  } finally {
    busy = false;
    apply.disabled = false;
  }
};

function finish(it: Item, out: { name: string; data: Uint8Array }, merged = false) {
  const actions = it.item.querySelector('.actions') as HTMLElement;
  actions.querySelector('.result')?.remove();
  const button = document.createElement('button');
  button.className = 'result';
  button.textContent = `Descargar ${out.name}`;
  button.onclick = () => download(out.name, out.data);
  actions.prepend(button);
  it.detail.textContent = `${formatSize(it.file.size)} → ${formatSize(out.data.length)}${merged ? ` · ${items.length} archivos unidos` : ''}`;
  if (merged) summary.textContent = `Listo: ${out.name}`;
}

// --- Entrada de archivos ----------------------------------------------------
tool.onchange = renderOptions;
clear.onclick = reset;
input.onchange = () => { add([...(input.files ?? [])]); input.value = ''; };
for (const type of ['dragenter', 'dragover']) drop.addEventListener(type, (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  add([...((e as DragEvent).dataTransfer?.files ?? [])]);
});
renderOptions();
