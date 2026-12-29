import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { MAX_FILE_SIZE } from '../core/compress';
import { createZip } from '../core/zip';
import { download } from './download';
import { formatSize } from './format';
import { Picked, walk } from './folders';
import type { Converted, Format } from '../convert';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// --- Pestañas -------------------------------------------------------------
const tabs = { comprimir: $('tab-comprimir'), convertir: $('tab-convertir'), herramientas: $('tab-herramientas') };
for (const name of Object.keys(tabs) as (keyof typeof tabs)[]) {
  $(`tab-btn-${name}`).onclick = () => {
    for (const other of Object.keys(tabs) as (keyof typeof tabs)[]) {
      tabs[other].hidden = other !== name;
      $(`tab-btn-${other}`).classList.toggle('active', other === name);
    }
  };
}

// --- Conversión -----------------------------------------------------------
const drop = $('cdrop');
const input = $<HTMLInputElement>('cfiles');
const folder = $<HTMLInputElement>('cfolder');
const list = $('clist');
const summary = $('csummary');
const target = $<HTMLSelectElement>('target');
const convert = $<HTMLButtonElement>('convert');
const all = $<HTMLButtonElement>('call');
const clear = $<HTMLButtonElement>('cclear');

interface Entry {
  file: File;
  path: string;
  source: Format;
  item: HTMLElement;
  detail: HTMLElement;
  actions: HTMLElement;
  select: HTMLSelectElement;
  output?: Converted;
}
const entries: Entry[] = [];
let busy = false;
let lib: Promise<typeof import('../convert')> | undefined;
const load = () => (lib ??= import('../convert').then((m) => { m.configurePdfWorker(pdfWorkerUrl); return m; }));

function text(parent: HTMLElement, tag: string, value: string) {
  const element = document.createElement(tag);
  element.textContent = value; // nunca innerHTML: los nombres vienen del usuario
  parent.append(element);
  return element;
}

async function refreshTargets() {
  const { targetsFor, LABELS } = await load();
  const pending = entries.filter((e) => !e.output);
  const common = new Set<Format>();
  for (const e of pending) for (const f of targetsFor(e.source)) common.add(f);
  const previous = target.value;
  target.replaceChildren();
  for (const f of common) {
    const option = document.createElement('option');
    option.value = f;
    option.textContent = LABELS[f];
    target.append(option);
  }
  if (common.has(previous as Format)) target.value = previous;
  target.disabled = !common.size;
  convert.hidden = !pending.length;
  clear.hidden = !entries.length;
  const done = entries.filter((e) => e.output);
  all.hidden = done.length < 2;
  summary.textContent = done.length ? `${done.length} archivo(s) convertido(s)` : '';
}

function reset() {
  list.replaceChildren();
  entries.length = 0;
  void refreshTargets();
}

async function add(files: Picked[]) {
  if (!files.length) return;
  if (!busy && entries.length && entries.every((e) => e.output)) reset();
  const { detectFormat, targetsFor, LABELS } = await load();
  for (const { file, path } of files) {
    const item = text(list, 'li', '');
    const info = text(item, 'div', '');
    text(info, 'strong', path);
    const detail = text(info, 'span', '');
    const actions = text(item, 'div', '');
    actions.className = 'actions';
    const source = detectFormat(file.name);
    if (!source) { detail.textContent = 'Formato no admitido'; text(actions, 'button', 'Quitar').onclick = () => item.remove(); continue; }
    if (file.size > MAX_FILE_SIZE) { detail.textContent = 'Supera los 200 MB'; text(actions, 'button', 'Quitar').onclick = () => item.remove(); continue; }
    detail.textContent = `${LABELS[source]} · ${formatSize(file.size)}`;
    const select = document.createElement('select');
    for (const f of targetsFor(source)) {
      const option = document.createElement('option');
      option.value = f;
      option.textContent = `→ ${LABELS[f]}`;
      select.append(option);
    }
    actions.append(select);
    const entry: Entry = { file, path, source, item, detail, actions, select };
    const remove = text(actions, 'button', 'Quitar');
    remove.onclick = () => { item.remove(); entries.splice(entries.indexOf(entry), 1); void refreshTargets(); };
    entries.push(entry);
  }
  await refreshTargets();
}

target.onchange = () => {
  for (const e of entries) {
    if (e.output) continue;
    if ([...e.select.options].some((o) => o.value === target.value)) e.select.value = target.value;
  }
};

convert.onclick = async () => {
  busy = true;
  convert.disabled = true;
  const { convertFile } = await load();
  for (const e of entries.filter((x) => !x.output && x.item.isConnected)) {
    e.detail.textContent = 'Convirtiendo…';
    e.select.disabled = true;
    try {
      const out = await convertFile(e.file, e.path, e.select.value as Format);
      e.output = out;
      e.detail.textContent = `${formatSize(e.file.size)} → ${formatSize(out.data.length)} · ${out.name.split('/').pop()}${out.note ? ` · ${out.note}` : ''}`;
      e.select.remove();
      const button = document.createElement('button');
      button.textContent = 'Descargar';
      button.onclick = () => download(out.name.split('/').pop()!, out.data);
      e.actions.prepend(button);
    } catch (error) {
      e.detail.textContent = (error as Error).message;
      e.select.disabled = false;
    }
  }
  busy = false;
  convert.disabled = false;
  await refreshTargets();
};

clear.onclick = reset;

all.onclick = async () => {
  all.disabled = true;
  try {
    const done = entries.filter((e) => e.output).map((e) => ({ name: e.output!.name, data: e.output!.data }));
    const root = done[0].name.split('/')[0];
    const same = done[0].name.includes('/') && done.every((d) => d.name.startsWith(`${root}/`));
    download(`${same ? root : 'convertidos'}.zip`, await createZip(done));
  } catch (error) {
    summary.textContent = (error as Error).message;
  } finally {
    all.disabled = false;
  }
};

const loose = (files: Iterable<File>): Picked[] => [...files].map((file) => ({ file, path: file.name }));
input.onchange = () => { void add(loose(input.files ?? [])); input.value = ''; };
$('cpick-folder').onclick = () => folder.click();
folder.onchange = () => {
  void add([...(folder.files ?? [])].map((file) => ({ file, path: file.webkitRelativePath || file.name })));
  folder.value = '';
};
for (const type of ['dragenter', 'dragover']) {
  drop.addEventListener(type, (e) => { e.preventDefault(); drop.classList.add('over'); });
}
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', async (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  const transfer = (e as DragEvent).dataTransfer;
  if (!transfer) return;
  const dropped = [...transfer.items].map((i) => i.webkitGetAsEntry?.()).filter((x): x is FileSystemEntry => !!x);
  if (!dropped.length) { void add(loose(transfer.files)); return; }
  const picked: Picked[] = [];
  try {
    for (const entry of dropped) await walk(entry, picked);
  } catch {
    summary.textContent = 'No se pudo leer la carpeta';
    return;
  }
  void add(picked);
});
