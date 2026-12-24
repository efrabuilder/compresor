import type { Mode, Result } from '../core/compress';
import type { Level } from '../core/levels';
import type { Job } from '../worker';
import { MAX_FILE_SIZE } from '../core/compress';
import { download } from './download';
import { formatSize } from './format';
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
const done: { file: File; result: Result; item: HTMLElement }[] = [];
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

function add(files: File[]) {
  if (!files.length) return;
  // Si la tanda anterior ya terminó, la lista se limpia sola.
  if (!pending) reset();
  const selected = mode.value as Mode;
  const quality = level.value as Level;
  for (const file of files) {
    const item = text(list, 'li', '');
    const info = text(item, 'div', '');
    text(info, 'strong', file.name);
    const detail = text(info, 'span', 'En espera…');
    const actions = text(item, 'div', '');
    actions.className = 'actions';
    text(actions, 'button', 'Quitar').onclick = () => remove(item);
    pending++;
    queue = queue.then(() => handle(file, selected, quality, item, detail, actions)).finally(() => { pending--; });
  }
  clear.hidden = false;
}

async function handle(file: File, selected: Mode, quality: Level, item: HTMLElement, detail: HTMLElement, actions: HTMLElement) {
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
    done.push({ file, result, item });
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
    const entries = await Promise.all(done.map(async ({ file, result }) => ({
      name: file.name,
      data: result.status === 'optimizado' ? result.data : new Uint8Array(await file.arrayBuffer()),
      modified: new Date(file.lastModified),
    })));
    download('comprimidos.zip', await run<Uint8Array>({ type: 'zip', entries }));
  } catch (error) {
    summary.textContent = (error as Error).message;
  } finally {
    all.disabled = false;
  }
};

input.onchange = () => { add([...(input.files ?? [])]); input.value = ''; };
for (const type of ['dragenter', 'dragover']) {
  drop.addEventListener(type, (e) => { e.preventDefault(); drop.classList.add('over'); });
}
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  add([...((e as DragEvent).dataTransfer?.files ?? [])]);
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());
