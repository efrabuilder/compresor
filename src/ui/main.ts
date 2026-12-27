import type { Mode, Result } from '../core/compress';
import type { Level } from '../core/levels';
import type { Job } from '../worker';
import { MAX_FILE_SIZE } from '../core/compress';
import { download } from './download';
import { formatSize } from './format';
import { Picked, walk } from './folders';
import './style.css';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const drop = $('drop');
const input = $<HTMLInputElement>('files');
const list = $('list');
const summary = $('summary');
const all = $<HTMLButtonElement>('all');
const clear = $<HTMLButtonElement>('clear');
const mode = $<HTMLSelectElement>('mode');
const level = $<HTMLSelectElement>('level');
const levelLabel = $('level-label');
mode.onchange = () => { level.hidden = levelLabel.hidden = mode.value !== 'maxima'; };
const folder = $<HTMLInputElement>('folder');
const done: { file: File; path: string; result: Result; item: HTMLElement }[] = [];
let pending = 0;

function run<T>(job: Job): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<T>) => { worker.terminate(); resolve(e.data); };
    worker.onerror = (e) => { worker.terminate(); reject(new Error(e.message || 'No se pudo procesar')); };
    worker.postMessage(job);
  });
}

function text(parent: HTMLElement, tag: string, value: string) {
  const element = document.createElement(tag);
  element.textContent = value; // nunca innerHTML: los nombres vienen del usuario
  parent.append(element);
  return element;
}

function updateSummary() {
  const before = done.reduce((n, d) => n + d.result.originalSize, 0);
  const after = done.reduce((n, d) => n + d.result.data.length, 0);
  summary.textContent = `${done.length} archivo(s): ${formatSize(before)} → ${formatSize(after)}`;
  if (!done.length) summary.textContent = '';
  all.hidden = done.length < 2;
  clear.hidden = !list.childElementCount;
}

function remove(item: HTMLElement) {
  item.remove();
  const index = done.findIndex((d) => d.item === item);
  if (index >= 0) done.splice(index, 1);
  updateSummary();
}

function reset() {
  list.replaceChildren();
  done.length = 0;
  updateSummary();
}

// Una sola cola: evita saturar la memoria al soltar varias tandas.
let queue = Promise.resolve();

function add(files: Picked[]) {
  if (!files.length) return;
  // Si la tanda anterior ya terminó, la lista se limpia sola.
  if (!pending) reset();
  const selected = mode.value as Mode;
  const quality = level.value as Level;
  for (const { file, path } of files) {
    const item = text(list, 'li', '');
    const info = text(item, 'div', '');
    text(info, 'strong', path);
    const detail = text(info, 'span', 'En espera…');
    const actions = text(item, 'div', '');
    actions.className = 'actions';
    text(actions, 'button', 'Quitar').onclick = () => remove(item);
    pending++;
    queue = queue.then(() => handle(file, path, selected, quality, item, detail, actions)).finally(() => { pending--; });
  }
  clear.hidden = false;
}

async function handle(file: File, path: string, selected: Mode, quality: Level, item: HTMLElement, detail: HTMLElement, actions: HTMLElement) {
  if (!item.isConnected) return; // se quitó antes de procesarse
  if (file.size > MAX_FILE_SIZE) { detail.textContent = 'Supera los 200 MB'; return; }
  detail.textContent = 'Procesando…';
  try {
    const result = await run<Result>({ type: 'file', file, mode: selected, level: quality });
    if (!item.isConnected) return;
    const saved = result.originalSize ? (1 - result.data.length / result.originalSize) * 100 : 0;
    if (result.status === 'sin-cambios') {
      detail.textContent = `${formatSize(file.size)} · ${result.note}`;
    } else {
      detail.textContent = `${formatSize(file.size)} → ${formatSize(result.data.length)} (−${saved.toFixed(1)} %)${result.note ? ` · ${result.note}` : ''}`;
      const button = document.createElement('button');
      button.textContent = result.status === 'zip' ? 'Descargar ZIP' : 'Descargar';
      button.onclick = () => download(result.name, result.data);
      actions.prepend(button);
    }
    const hash = text(detail.parentElement!, 'code', `SHA-256 original: ${result.sha256}`);
    hash.title = result.status === 'optimizado'
      ? 'Los píxeles son iguales, pero el archivo optimizado tiene otro hash'
      : 'El archivo extraído o sin cambios conserva este hash';
    done.push({ file, path, result, item });
    updateSummary();
  } catch (error) {
    detail.textContent = (error as Error).message;
  }
}

clear.onclick = reset;

all.onclick = async () => {
  all.disabled = true;
  try {
    // Dentro del ZIP general van las imágenes optimizadas y el resto sin doble compresión.
    const entries = await Promise.all(done.map(async ({ file, path, result }) => ({
      name: path,
      data: result.status === 'optimizado' ? result.data : new Uint8Array(await file.arrayBuffer()),
      modified: new Date(file.lastModified),
    })));
    // Si todo viene de una misma carpeta, el ZIP lleva su nombre.
    const root = done[0].path.split('/')[0];
    const same = done[0].path.includes('/') && done.every((d) => d.path.startsWith(`${root}/`));
    download(`${same ? root : 'comprimidos'}.zip`, await run<Uint8Array>({ type: 'zip', entries }));
  } catch (error) {
    summary.textContent = (error as Error).message;
  } finally {
    all.disabled = false;
  }
};

const loose = (files: Iterable<File>): Picked[] => [...files].map((file) => ({ file, path: file.name }));
input.onchange = () => { add(loose(input.files ?? [])); input.value = ''; };
$('pick-folder').onclick = () => folder.click();
folder.onchange = () => {
  add([...(folder.files ?? [])].map((file) => ({ file, path: file.webkitRelativePath || file.name })));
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
  // Las entradas hay que leerlas ya: después del primer await el navegador las descarta.
  const entries = [...transfer.items].map((i) => i.webkitGetAsEntry?.()).filter((x): x is FileSystemEntry => !!x);
  if (!entries.length) { add(loose(transfer.files)); return; }
  const picked: Picked[] = [];
  try {
    for (const entry of entries) await walk(entry, picked);
  } catch {
    summary.textContent = 'No se pudo leer la carpeta';
    return;
  }
  add(picked);
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());
