import { MAX_FILE_SIZE } from '../core/compress';
import { download } from './download';
import { formatSize } from './format';
import { imageInfo } from '../convert/image-size';
import { cropInk } from './ink';
import type * as Tools from '../pdftools';
import type { BoxInfo, PageGrid, Placer, Placement, Viewer } from './pdfview';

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
const view = () => import('./pdfview');

interface Item {
  file: File;
  item: HTMLElement;
  detail: HTMLElement;
  panel: HTMLElement;
  /** Páginas elegidas (herramientas de páginas) o nuevo orden; vacío = sin elegir. */
  spec: string;
  viewer?: Viewer;
  grid?: PageGrid;
  placer?: Placer;
  place?: Placement;
  build: number;
  refreshPreview?: () => void;
}
let items: Item[] = [];
let busy = false;

function text(parent: HTMLElement, tag: string, value: string) {
  const element = document.createElement(tag);
  element.textContent = value; // nunca innerHTML: los nombres vienen del usuario
  parent.append(element);
  return element;
}

// --- Opciones por herramienta ---------------------------------------------
type Field = { id: string; label: string; kind: 'text' | 'number' | 'password' | 'select' | 'file'; value?: string; placeholder?: string; options?: [string, string][] };
const CORNERS: [string, string][] = [
  ['abajo-derecha', 'Abajo a la derecha'], ['abajo-centro', 'Abajo al centro'], ['abajo-izquierda', 'Abajo a la izquierda'],
  ['arriba-derecha', 'Arriba a la derecha'], ['arriba-centro', 'Arriba al centro'], ['arriba-izquierda', 'Arriba a la izquierda'],
];
const FIELDS: Record<string, Field[]> = {
  unir: [],
  dividir: [{ id: 'groups', label: 'Grupos de páginas (opcional). Vacío = un PDF por página. Ejemplo: 1-3;4-6', kind: 'text' }],
  extraer: [],
  eliminar: [],
  ordenar: [],
  rotar: [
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
    { id: 'scope', label: 'Dónde firmar', kind: 'select', options: [['una', 'Solo en la página elegida'], ['todas', 'En todas las páginas, en la misma posición']] },
    { id: 'width', label: 'Ancho de la firma (% de la página)', kind: 'number', value: '25' },
  ],
  firmadigital: [
    { id: 'cert', label: 'Certificado (.p12 o .pfx)', kind: 'file' },
    { id: 'certpass', label: 'Contraseña del certificado', kind: 'password' },
    { id: 'reason', label: 'Motivo (opcional)', kind: 'text' },
    { id: 'location', label: 'Lugar (opcional)', kind: 'text' },
    { id: 'stamp', label: 'Sello visible en la página', kind: 'select', options: [['no', 'No (solo firma invisible)'], ['si', 'Sí (elija dónde en la vista de abajo)']] },
  ],
  certificado: [
    { id: 'name', label: 'Nombre del firmante', kind: 'text' },
    { id: 'email', label: 'Correo (opcional)', kind: 'text' },
    { id: 'newpass', label: 'Contraseña para proteger el certificado (mínimo 4)', kind: 'password' },
    { id: 'years', label: 'Años de validez', kind: 'number', value: '5' },
  ],
  proteger: [{ id: 'password', label: 'Contraseña (mínimo 4 caracteres)', kind: 'password' }],
};
const HINTS: Record<string, string> = {
  extraer: 'Haga clic en las miniaturas para marcar las páginas (o escriba el rango).',
  eliminar: 'Haga clic en las miniaturas de las páginas que quiere quitar (o escriba el rango).',
  ordenar: 'Arrastre las miniaturas para cambiar el orden.',
  rotar: 'Marque las páginas a girar; si no marca ninguna se giran todas.',
  firmadigital: 'Firma criptográfica que Adobe y otros lectores validan: detecta cualquier cambio posterior al documento. Con un certificado propio (autofirmado), Adobe mostrará «identidad desconocida» hasta que el destinatario confíe en él; con un certificado emitido por una entidad reconocida se muestra como válida. Solo claves RSA. El certificado y su contraseña no salen de su equipo.',
  certificado: 'Crea un certificado propio (autofirmado). Descargue el .p12 para firmar y guárdelo con su contraseña (no se puede recuperar). El .cer es el certificado público: quien lo importe como confiable verá su firma como válida.',
  proteger: 'Usa cifrado RC4 de 128 bits: impide abrir el archivo sin la contraseña, pero no es un cifrado moderno. Guarde la contraseña: no hay forma de recuperarla.',
  firmar: 'Estampa una imagen de su firma. No es una firma digital con certificado.',
  unir: 'Se unen en el orden de la lista; use ↑ ↓ para cambiarlo.',
};

const values: Record<string, string> = {};
let remote: Uint8Array | undefined; // firma recibida desde el celular
let stopPolling: (() => void) | undefined;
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
  canvas.onpointerup = canvas.onpointercancel = () => { drawing = false; refreshPlacers(); };
  const buttons = document.createElement('div');
  const wipe = text(buttons, 'button', 'Borrar firma') as HTMLButtonElement;
  wipe.type = 'button';
  const phone = text(buttons, 'button', 'Firmar con el celular (QR)') as HTMLButtonElement;
  phone.type = 'button';
  phone.onclick = () => void startPhoneSession(wrap);
  buttons.append(' ');
  wipe.onclick = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); touched = false; upload.value = ''; remote = undefined; wrap.querySelector('.remote')?.remove(); refreshPlacers(); };
  const upload = document.createElement('input');
  upload.type = 'file';
  upload.accept = 'image/png,image/jpeg';
  upload.onchange = () => refreshPlacers();
  buttons.append(' ', upload);
  wrap.append(document.createElement('br'), canvas, buttons);
  pad = { canvas, dirty: () => touched, upload };
  return wrap;
}

function renderOptions() {
  stopPolling?.();
  remote = undefined;
  opts.replaceChildren();
  pad = undefined;
  if (HINTS[tool.value]) text(opts, 'p', HINTS[tool.value]);
  for (const f of FIELDS[tool.value]) {
    const label = document.createElement('label');
    text(label, 'span', f.label);
    let control: HTMLInputElement | HTMLSelectElement;
    if (f.kind === 'file') {
      control = document.createElement('input');
      control.type = 'file';
      control.accept = '.p12,.pfx,application/x-pkcs12';
    } else if (f.kind === 'select') {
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
  drop.hidden = tool.value === 'certificado';
  document.getElementById('p-width')?.addEventListener('input', refreshPlacers);
  document.getElementById('p-angle')?.addEventListener('change', refreshPreviews);
  document.getElementById('p-stamp')?.addEventListener('change', () => void refreshPanels());
  for (const e of items) { e.spec = ''; e.detail.textContent = detailOf(e); }
  drawList();
  void refreshPanels();
}
const val = (id: string) => ($<HTMLInputElement>(`p-${id}`)?.value ?? values[id] ?? '').trim();

// --- Lista de archivos -----------------------------------------------------
const detailOf = (e: Item) => `${formatSize(e.file.size)}${e.viewer ? ` · ${e.viewer.count} página${e.viewer.count === 1 ? '' : 's'}` : ''}`;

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
  apply.hidden = !items.length && tool.value !== 'certificado';
  clear.hidden = !items.length;
}

async function openEntry(entry: Item) {
  try {
    entry.viewer = await (await view()).openViewer(entry.file);
  } catch (error) {
    entry.detail.textContent = (error as Error).message;
    return;
  }
  entry.detail.textContent = detailOf(entry);
  await buildPanel(entry);
}

function add(files: File[]) {
  const pdfs = files.filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
  if (pdfs.length < files.length) summary.textContent = 'Solo se aceptan archivos PDF';
  else summary.textContent = '';
  for (const file of pdfs) {
    const item = text(list, 'li', '');
    const info = text(item, 'div', '');
    text(info, 'strong', file.name);
    const detail = text(info, 'span', file.size > MAX_FILE_SIZE ? 'Supera los 200 MB' : formatSize(file.size));
    const actions = text(item, 'div', '');
    actions.className = 'actions';
    const panel = text(item, 'div', '');
    panel.className = 'panel';
    const entry: Item = { file, item, detail, panel, spec: '', build: 0 };
    text(actions, 'button', 'Quitar').onclick = () => { dispose(entry); items = items.filter((x) => x !== entry); item.remove(); drawList(); };
    if (file.size <= MAX_FILE_SIZE) { items.push(entry); void openEntry(entry); } else item.remove();
  }
  drawList();
}

function dispose(entry: Item) {
  entry.build++;
  entry.grid?.destroy();
  entry.viewer?.destroy();
}

function reset() {
  items.forEach(dispose);
  items = [];
  list.replaceChildren();
  summary.textContent = '';
  drawList();
}

// --- Vista de páginas por archivo -------------------------------------------------
const PAGE_TOOLS: Record<string, { label: string; mode: 'select' | 'order' }> = {
  extraer: { label: 'Páginas a extraer', mode: 'select' },
  eliminar: { label: 'Páginas a eliminar', mode: 'select' },
  rotar: { label: 'Páginas a rotar (vacío = todas)', mode: 'select' },
  ordenar: { label: 'Nuevo orden', mode: 'order' },
};
const wantsPlacement = () => tool.value === 'firmar' || (tool.value === 'firmadigital' && val('stamp') === 'si');
const widthPct = () => Math.min(80, Math.max(5, Number(val('width')) || 25));

const compress = (pages: Set<number>) => {
  const a = [...pages].sort((x, y) => x - y);
  const out: string[] = [];
  for (let i = 0; i < a.length;) {
    let j = i;
    while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++;
    out.push(j > i ? `${a[i]}-${a[j]}` : `${a[i]}`);
    i = j + 1;
  }
  return out.join(',');
};

let previewUrl: string | undefined;
async function signaturePreview(): Promise<{ url: string; aspect: number } | null> {
  try {
    const s = await signatureImage();
    const info = imageInfo(s.bytes);
    if (!info) return null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(new Blob([s.bytes as BlobPart], { type: s.mime }));
    return { url: previewUrl, aspect: info.width / info.height };
  } catch {
    return null;
  }
}

async function boxInfo(entry: Item): Promise<BoxInfo> {
  if (tool.value === 'firmadigital') return { w: 170, h: 30 }; // tamaño aproximado del sello
  const w = (entry.viewer!.sizes[entry.place!.page - 1].w * widthPct()) / 100;
  const sig = await signaturePreview();
  return { w, h: w / (sig?.aspect ?? 3), url: sig?.url };
}

function refreshPlacers() { for (const e of items) void e.placer?.refresh(); }
function refreshPreviews() { for (const e of items) e.refreshPreview?.(); }

async function refreshPanels() { await Promise.all(items.map(buildPanel)); }

async function buildPanel(entry: Item) {
  const mine = ++entry.build;
  entry.grid?.destroy();
  entry.grid = entry.placer = entry.refreshPreview = undefined;
  entry.panel.replaceChildren();
  if (!entry.viewer || tool.value === 'certificado') return;
  const [t, v] = await Promise.all([load(), view()]);
  if (mine !== entry.build) return;
  const viewer = entry.viewer;
  const grid = new v.PageGrid(viewer);
  entry.grid = grid;
  const pageTool = PAGE_TOOLS[tool.value];

  if (pageTool) {
    const row = document.createElement('div');
    row.className = 'page-row';
    text(row, 'span', `${pageTool.label}:`);
    const field = document.createElement('input');
    field.type = 'text';
    field.value = entry.spec;
    field.placeholder = pageTool.mode === 'order' ? '3,1,2' : '1-3,5';
    row.append(field);
    let selected = new Set<number>();
    const all = () => new Set(Array.from({ length: viewer.count }, (_, i) => i + 1));
    entry.refreshPreview = () => { if (tool.value === 'rotar') grid.previewRotation(selected.size ? selected : all(), Number(val('angle'))); };
    const sync = () => {
      try {
        const pages = entry.spec.trim() ? t.parsePages(entry.spec, viewer.count) : [];
        field.classList.remove('bad');
        if (pageTool.mode === 'order') {
          grid.setOrder([...pages, ...Array.from({ length: viewer.count }, (_, i) => i + 1).filter((n) => !pages.includes(n))]);
        } else {
          selected = new Set(pages);
          grid.setSelected(selected);
          entry.refreshPreview?.();
        }
      } catch {
        field.classList.add('bad');
      }
    };
    field.oninput = () => { entry.spec = field.value; sync(); };
    grid.el.dataset.danger = tool.value === 'eliminar' ? '1' : '';
    if (pageTool.mode === 'select') {
      grid.setMode('select');
      grid.onToggle = (n) => { if (!selected.delete(n)) selected.add(n); entry.spec = compress(selected); field.value = entry.spec; grid.setSelected(selected); entry.refreshPreview?.(); };
      const every = text(row, 'button', 'Todas') as HTMLButtonElement;
      every.type = 'button';
      every.onclick = () => { selected = all(); entry.spec = compress(selected); field.value = entry.spec; grid.setSelected(selected); entry.refreshPreview?.(); };
      const none = text(row, 'button', 'Ninguna') as HTMLButtonElement;
      none.type = 'button';
      none.onclick = () => { selected = new Set(); entry.spec = ''; field.value = ''; grid.setSelected(selected); entry.refreshPreview?.(); };
    } else {
      grid.setMode('order');
      grid.onReorder = (order) => { entry.spec = order.join(','); field.value = entry.spec; field.classList.remove('bad'); };
      const back = text(row, 'button', 'Restablecer') as HTMLButtonElement;
      back.type = 'button';
      back.onclick = () => { entry.spec = ''; field.value = ''; grid.setOrder(Array.from({ length: viewer.count }, (_, i) => i + 1)); };
    }
    entry.panel.append(row, grid.el);
    sync();
  } else if (wantsPlacement()) {
    entry.place ??= { page: viewer.count, x: 0.78, y: 0.9 };
    const placer = new v.Placer(viewer, entry.place, () => boxInfo(entry), (p) => { entry.place = p; grid.setCurrent(p.page); });
    entry.placer = placer;
    grid.setMode('pick');
    grid.setCurrent(entry.place.page);
    grid.onPick = (n) => void placer.show(n);
    entry.panel.append(grid.el, placer.el);
  } else {
    grid.setMode('view');
    entry.panel.append(grid.el);
  }
}

// --- Aplicar ----------------------------------------------------------------
const stem = (name: string) => name.replace(/\.pdf$/i, '');

async function startPhoneSession(wrap: HTMLElement) {
  stopPolling?.();
  wrap.querySelector('.remote')?.remove();
  const box = document.createElement('div');
  box.className = 'remote';
  wrap.append(box);
  const status = text(box, 'p', 'Creando código…');
  try {
    const created = await fetch(new URL('api/session', location.href), { method: 'POST' });
    const isJson = (created.headers.get('content-type') ?? '').includes('json');
    if (!isJson) throw new Error('No existe el servicio /api: esta función solo funciona con la app publicada en Vercel (no en GitHub Pages ni en local).');
    if (!created.ok) throw new Error(((await created.json().catch(() => ({}))) as { error?: string }).error ?? 'Error del servidor');
    const { id, expiresIn } = (await created.json()) as { id: string; expiresIn: number };
    const link = new URL(`firma.html?s=${id}`, location.href).href;
    const QR = await import('qrcode');
    const qr = document.createElement('canvas');
    await QR.toCanvas(qr, link, { width: 220, margin: 2 });
    status.textContent = 'Escanee el código con la cámara del celular y firme allí. Debe estar conectado a internet.';
    box.append(qr);
    const cancel = text(box, 'button', 'Cancelar') as HTMLButtonElement;
    cancel.type = 'button';
    let active = true;
    const stop = () => { active = false; box.remove(); };
    stopPolling = stop;
    cancel.onclick = stop;
    const until = Date.now() + expiresIn * 1000;
    while (active && Date.now() < until) {
      await new Promise((ok) => setTimeout(ok, 2000));
      if (!active) return;
      const r = await fetch(new URL(`api/session?id=${id}`, location.href)).catch(() => null);
      if (!r) continue;
      if (r.status === 404) break;
      const body = (await r.json()) as { status: string; image?: string };
      if (body.status === 'done' && body.image) {
        remote = Uint8Array.from(atob(body.image), (c) => c.charCodeAt(0));
        box.replaceChildren();
        const img = document.createElement('img');
        img.src = URL.createObjectURL(new Blob([remote as BlobPart], { type: 'image/png' }));
        img.alt = 'Firma recibida del celular';
        img.style.cssText = 'max-width:240px;background:#fff;border:1px solid #888;border-radius:8px';
        text(box, 'p', 'Firma recibida del celular. Se usará al aplicar (borre la firma para descartarla).');
        box.append(img);
        stopPolling = undefined;
        refreshPlacers();
        return;
      }
    }
    if (active) { box.replaceChildren(); text(box, 'p', 'El código expiró. Genere uno nuevo.'); }
  } catch (error) {
    status.textContent = (error as Error).message;
  }
}

async function signatureImage(): Promise<{ bytes: Uint8Array; mime: 'image/png' | 'image/jpeg' }> {
  const file = pad?.upload.files?.[0];
  if (file) {
    if (file.type !== 'image/png' && file.type !== 'image/jpeg') throw new Error('La firma debe ser PNG o JPG');
    return { bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type };
  }
  if (remote) return { bytes: remote, mime: 'image/png' };
  if (!pad?.dirty()) throw new Error('Dibuje su firma o suba una imagen');
  const ink = cropInk(pad.canvas);
  if (!ink) throw new Error('Dibuje su firma o suba una imagen');
  const blob = await new Promise<Blob | null>((ok) => ink.toBlob(ok, 'image/png'));
  if (!blob) throw new Error('No se pudo leer la firma');
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/png' };
}

async function run(t: typeof Tools, entry: Item): Promise<{ name: string; data: Uint8Array }> {
  const file = entry.file;
  const data = new Uint8Array(await file.arrayBuffer());
  const base = stem(file.name);
  const total = async () => t.pageCount(data);
  switch (tool.value) {
    case 'dividir': return { name: `${base}-dividido.zip`, data: await t.splitPdf(data, base, val('groups')) };
    case 'extraer': return { name: `${base}-extraido.pdf`, data: await t.extractPages(data, t.parsePages(entry.spec, await total())) };
    case 'eliminar': return { name: `${base}-sin-paginas.pdf`, data: await t.removePages(data, t.parsePages(entry.spec, await total())) };
    case 'ordenar': {
      if (!entry.spec.trim()) throw new Error('Arrastre las miniaturas para cambiar el orden');
      return { name: `${base}-reordenado.pdf`, data: await t.reorderPages(data, t.parsePages(entry.spec, await total())) };
    }
    case 'rotar': {
      const n = await total();
      const pages = entry.spec.trim() ? t.parsePages(entry.spec, n) : Array.from({ length: n }, (_, i) => i + 1);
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
      const n = await total();
      const place = entry.place ?? { page: n, x: 0.78, y: 0.9 };
      const pages = val('scope') === 'todas' ? Array.from({ length: n }, (_, i) => i + 1) : [place.page];
      return { name: `${base}-firmado.pdf`, data: await t.signPdf(data, signature, { pages, position: { x: place.x, y: place.y }, widthPct: widthPct() }) };
    }
    case 'firmadigital': {
      const d = await import('../pdftools/sign-digital');
      const cert = $<HTMLInputElement>('p-cert').files?.[0];
      if (!cert) throw new Error('Elija su certificado (.p12 o .pfx)');
      const id = d.readP12(new Uint8Array(await cert.arrayBuffer()), $<HTMLInputElement>('p-certpass').value);
      if (d.describeIdentity(id).expired) throw new Error('El certificado está vencido o aún no es válido');
      const place = entry.place ?? { page: await total(), x: 0.78, y: 0.9 };
      const stamp = val('stamp') === 'si' ? { page: place.page, position: { x: place.x, y: place.y } } : undefined;
      return { name: `${base}-firmado-digital.pdf`, data: await d.signDigitally(data, id, { reason: val('reason') || undefined, location: val('location') || undefined, stamp }) };
    }
    case 'proteger': return { name: `${base}-protegido.pdf`, data: await t.protectPdf(data, $<HTMLInputElement>('p-password').value) };
    default: throw new Error('Herramienta no válida');
  }
}

async function makeCertificate() {
  const d = await import('../pdftools/sign-digital');
  summary.textContent = 'Creando certificado…';
  const made = await d.createIdentity({ name: val('name'), email: val('email'), password: $<HTMLInputElement>('p-newpass').value, years: Number(val('years')) });
  const base = val('name').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().replace(/\s+/g, '-') || 'certificado';
  const item = text(list, 'li', '');
  const info = text(item, 'div', '');
  text(info, 'strong', `Certificado de ${val('name')}`);
  text(info, 'span', 'Guarde el .p12 en un lugar seguro. Para usarlo: Firma digital → elija el .p12.');
  const actions = text(item, 'div', '');
  actions.className = 'actions';
  text(actions, 'button', 'Descargar .p12 (para firmar)').onclick = () => download(`${base}.p12`, made.p12);
  text(actions, 'button', 'Descargar .cer (público)').onclick = () => download(`${base}.cer`, made.cert);
  summary.textContent = 'Certificado creado';
}

apply.onclick = async () => {
  if (busy) return;
  busy = true;
  apply.disabled = true;
  summary.textContent = '';
  try {
    if (tool.value === 'certificado') { await makeCertificate(); return; }
    const t = await load();
    if (tool.value === 'unir') {
      if (items.length < 2) throw new Error('Elija al menos dos PDF');
      const out = await t.mergePdfs(await Promise.all(items.map(async (i) => new Uint8Array(await i.file.arrayBuffer()))));
      finish(items[0], { name: 'unido.pdf', data: out }, true);
    } else {
      for (const it of [...items]) {
        it.detail.textContent = 'Procesando…';
        try { finish(it, await run(t, it)); } catch (error) { it.detail.textContent = (error as Error).message; }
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
