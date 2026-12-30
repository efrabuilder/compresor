import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { configurePdfWorker, openPdf } from '../convert/read-pdf';

configurePdfWorker(pdfWorkerUrl);

export interface Viewer {
  count: number;
  /** Tamaño de cada página en puntos, tal como se ve (con el giro aplicado). */
  sizes: { w: number; h: number }[];
  render(page: number, canvas: HTMLCanvasElement, width: number): Promise<void>;
  destroy(): void;
}

export async function openViewer(file: File): Promise<Viewer> {
  const task = openPdf(new Uint8Array(await file.arrayBuffer()));
  let doc;
  try {
    doc = await task.promise;
  } catch (error) {
    void task.destroy();
    throw new Error((error as Error).name === 'PasswordException' ? 'El PDF tiene contraseña: quítela antes de usarlo aquí' : 'No se pudo leer el PDF');
  }
  const sizes: Viewer['sizes'] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const view = (await doc.getPage(n)).getViewport({ scale: 1 });
    sizes.push({ w: view.width, h: view.height });
  }
  // Una sola cola: dibuja de a una página para no saturar la memoria.
  let queue: Promise<unknown> = Promise.resolve();
  return {
    count: doc.numPages,
    sizes,
    render(n, canvas, width) {
      const job = queue.then(async () => {
        const page = await doc.getPage(n);
        const viewport = page.getViewport({ scale: width / sizes[n - 1].w });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, canvas, viewport }).promise;
        page.cleanup();
      });
      queue = job.catch(() => undefined);
      return job;
    },
    destroy() { void task.destroy(); },
  };
}

export type GridMode = 'view' | 'select' | 'order' | 'pick';

/** Miniaturas de las páginas: solo ver, marcar varias, reordenar arrastrando o elegir una. */
export class PageGrid {
  readonly el = document.createElement('div');
  onToggle?: (page: number) => void;
  onPick?: (page: number) => void;
  onReorder?: (order: number[]) => void;
  private thumbs: HTMLElement[] = [];
  private canvases: HTMLCanvasElement[] = [];
  private drawn = new Set<number>();
  private observer: IntersectionObserver;
  private mode: GridMode = 'view';
  private dragging: HTMLElement | null = null;

  constructor(private viewer: Viewer) {
    this.el.className = 'grid';
    this.observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const n = Number((e.target as HTMLElement).dataset.page);
        if (this.drawn.has(n)) continue;
        this.drawn.add(n);
        void viewer.render(n, this.canvases[n - 1], 220).catch(() => this.drawn.delete(n));
      }
    }, { rootMargin: '200px' });
    for (let n = 1; n <= viewer.count; n++) {
      const thumb = document.createElement('div');
      thumb.className = 'thumb';
      thumb.dataset.page = String(n);
      const canvas = document.createElement('canvas');
      const { w, h } = viewer.sizes[n - 1];
      canvas.width = 220;
      canvas.height = Math.round((220 * h) / w);
      const label = document.createElement('span');
      label.textContent = String(n);
      thumb.append(canvas, label);
      thumb.onclick = () => {
        if (this.mode === 'select') this.onToggle?.(n);
        else if (this.mode === 'pick') this.onPick?.(n);
      };
      thumb.ondragstart = (e) => { this.dragging = thumb; e.dataTransfer?.setData('text/plain', String(n)); thumb.classList.add('dragging'); };
      thumb.ondragend = () => { this.dragging?.classList.remove('dragging'); this.dragging = null; };
      thumb.ondragover = (e) => { if (this.mode === 'order') e.preventDefault(); };
      thumb.ondrop = (e) => {
        e.preventDefault();
        const from = this.dragging;
        if (this.mode !== 'order' || !from || from === thumb) return;
        const after = this.order().indexOf(Number(from.dataset.page)) < this.order().indexOf(n);
        thumb.after(...(after ? [from] : []));
        if (!after) thumb.before(from);
        this.onReorder?.(this.order());
      };
      this.thumbs.push(thumb);
      this.canvases.push(canvas);
      this.el.append(thumb);
      this.observer.observe(thumb);
    }
  }

  order(): number[] { return [...this.el.children].map((c) => Number((c as HTMLElement).dataset.page)); }

  setMode(mode: GridMode) {
    this.mode = mode;
    this.el.dataset.mode = mode;
    for (const t of this.thumbs) t.draggable = mode === 'order';
  }
  setSelected(selected: Set<number>) { this.thumbs.forEach((t, i) => t.classList.toggle('selected', selected.has(i + 1))); }
  setCurrent(page: number) { this.thumbs.forEach((t, i) => t.classList.toggle('current', i + 1 === page)); }
  setOrder(order: number[]) { for (const n of order) this.el.append(this.thumbs[n - 1]); }
  /** Muestra cómo quedarían giradas las páginas indicadas (solo vista previa). */
  previewRotation(pages: Set<number>, angle: number) {
    this.canvases.forEach((c, i) => {
      const { w, h } = this.viewer.sizes[i];
      const fit = angle % 180 ? Math.min(w / h, h / w) : 1; // al girar 90° la miniatura se reduce para caber
      c.style.transform = pages.has(i + 1) && angle ? `rotate(${angle}deg) scale(${fit})` : '';
    });
  }
  destroy() { this.observer.disconnect(); }
}

export interface Placement { page: number; x: number; y: number }
export interface BoxInfo { w: number; h: number; url?: string }

/** Página grande donde se hace clic para ubicar la firma o el sello. */
export class Placer {
  readonly el = document.createElement('div');
  private wrap = document.createElement('div');
  private canvas = document.createElement('canvas');
  private box = document.createElement('div');
  private shownPage = 0;
  private token = 0;
  private lastInfo: BoxInfo = { w: 120, h: 40 };

  constructor(
    private viewer: Viewer,
    public place: Placement,
    private info: () => Promise<BoxInfo>,
    private onChange?: (p: Placement) => void,
  ) {
    this.el.className = 'placer';
    this.wrap.className = 'placer-page';
    this.box.className = 'placer-box';
    this.wrap.append(this.canvas, this.box);
    const hint = document.createElement('p');
    hint.textContent = 'Arrastre el recuadro, o haga clic en la página, para ubicarlo. Elija la página en las miniaturas.';
    this.el.append(hint, this.wrap);
    const at = (e: PointerEvent | MouseEvent) => {
      const r = this.canvas.getBoundingClientRect();
      return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
    };
    const clamp = (n: number) => Math.min(1, Math.max(0, n));
    this.wrap.onclick = (e) => {
      const p = at(e);
      this.place = { ...this.place, x: clamp(p.x), y: clamp(p.y) };
      void this.refresh().then(() => this.onChange?.(this.place));
    };
    // Arrastrar el recuadro para moverlo: el desplazamiento respecto al puntero se conserva.
    let grab: { dx: number; dy: number } | null = null;
    this.box.onclick = (e) => e.stopPropagation();
    this.box.onpointerdown = (e) => {
      e.preventDefault();
      const p = at(e);
      grab = { dx: this.place.x - p.x, dy: this.place.y - p.y };
      this.box.setPointerCapture(e.pointerId);
      this.box.classList.add('dragging');
    };
    this.box.onpointermove = (e) => {
      if (!grab) return;
      const p = at(e);
      this.place = { ...this.place, x: clamp(p.x + grab.dx), y: clamp(p.y + grab.dy) };
      this.layout();
    };
    this.box.onpointerup = this.box.onpointercancel = () => {
      if (!grab) return;
      grab = null;
      this.box.classList.remove('dragging');
      this.onChange?.(this.place);
    };
    void this.show(place.page);
  }

  async show(page: number) {
    this.place = { ...this.place, page };
    const mine = ++this.token;
    if (this.shownPage !== page) {
      this.shownPage = page;
      const { w, h } = this.viewer.sizes[page - 1];
      const width = 560;
      this.canvas.style.aspectRatio = `${w} / ${h}`;
      await this.viewer.render(page, this.canvas, width).catch(() => undefined);
    }
    if (mine === this.token) await this.refresh();
    this.onChange?.(this.place);
  }

  /** Vuelve a pedir el tamaño o la imagen del recuadro y lo redibuja. */
  async refresh() {
    this.lastInfo = await this.info();
    this.layout();
  }

  /** Coloca el recuadro según la posición actual (rápido: sin consultar nada). */
  private layout() {
    const { w: pw, h: ph } = this.viewer.sizes[this.place.page - 1];
    const box = this.lastInfo;
    const rect = this.canvas.getBoundingClientRect();
    const cw = rect.width || 560;
    const ch = rect.height || (560 * ph) / pw;
    const scale = cw / pw;
    const bw = box.w * scale;
    const bh = box.h * scale;
    const s = this.box.style;
    s.width = `${bw}px`;
    s.height = `${bh}px`;
    const left = Math.min(Math.max(this.place.x * cw - bw / 2, 0), cw - bw);
    const top = Math.min(Math.max(this.place.y * ch - bh / 2, 0), ch - bh);
    s.left = `${left}px`;
    s.top = `${top}px`;
    // La posición guardada es la que se ve: así el arrastre y el PDF final coinciden.
    this.place = { ...this.place, x: (left + bw / 2) / cw, y: (top + bh / 2) / ch };
    s.backgroundImage = box.url ? `url(${box.url})` : '';
    this.box.classList.toggle('has-image', !!box.url);
  }
}
