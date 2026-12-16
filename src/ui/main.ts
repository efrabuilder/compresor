import type { Result } from '../core/compress';
import { MAX_FILE_SIZE } from '../core/compress';
import { createZip } from '../core/zip';
import { download } from './download';
import { formatSize } from './format';
import './style.css';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const drop = $('drop');
const input = $<HTMLInputElement>('files');
const list = $('list');
const summary = $('summary');
const all = $<HTMLButtonElement>('all');
const done: { file: File; result: Result }[] = [];

function process(file: File): Promise<Result> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<Result>) => { worker.terminate(); resolve(e.data); };
    worker.onerror = (e) => { worker.terminate(); reject(new Error(e.message || 'No se pudo procesar')); };
    worker.postMessage(file);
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
  all.hidden = done.length < 2;
}

// Una sola cola: evita saturar la memoria al soltar varias tandas.
let queue = Promise.resolve();

function add(files: File[]) {
  for (const file of files) {
    const item = text(list, 'li', '');
    const info = text(item, 'div', '');
    text(info, 'strong', file.name);
    const detail = text(info, 'span', 'En espera…');
    queue = queue.then(() => handle(file, item, detail));
  }
}

async function handle(file: File, item: HTMLElement, detail: HTMLElement) {
  if (file.size > MAX_FILE_SIZE) { detail.textContent = 'Supera los 200 MB'; return; }
  detail.textContent = 'Procesando…';
  try {
    const result = await process(file);
    const saved = result.originalSize ? (1 - result.data.length / result.originalSize) * 100 : 0;
    if (result.status === 'sin-cambios') {
      detail.textContent = `${formatSize(file.size)} · ${result.note}`;
    } else {
      detail.textContent = `${formatSize(file.size)} → ${formatSize(result.data.length)} (−${saved.toFixed(1)} %)`;
      const button = text(item, 'button', result.status === 'zip' ? 'Descargar ZIP' : 'Descargar');
      button.onclick = () => download(result.name, result.data);
    }
    done.push({ file, result });
    updateSummary();
  } catch (error) {
    detail.textContent = (error as Error).message;
  }
}

all.onclick = async () => {
  all.disabled = true;
  try {
    // Dentro del ZIP general van las imágenes optimizadas y el resto sin doble compresión.
    const entries = await Promise.all(done.map(async ({ file, result }) => ({
      name: file.name,
      data: result.status === 'optimizado' ? result.data : new Uint8Array(await file.arrayBuffer()),
      modified: new Date(file.lastModified),
    })));
    download('comprimidos.zip', await createZip(entries));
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
