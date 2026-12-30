import './style.css';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('pad');
const msg = $('msg');
const send = $<HTMLButtonElement>('send');
const wipe = $<HTMLButtonElement>('wipe');
const session = new URLSearchParams(location.search).get('s') ?? '';
const api = (query: string) => new URL(`api/session?id=${encodeURIComponent(session)}${query}`, location.href);

canvas.id = 'sigpad'; // mismo estilo que el lienzo del computador
canvas.style.width = '100%';
const ctx = canvas.getContext('2d')!;
ctx.lineWidth = 5;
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
wipe.onclick = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); touched = false; };

function lock(message: string) {
  msg.textContent = message;
  canvas.hidden = send.hidden = wipe.hidden = true;
}

/** Recorta los márgenes transparentes para que la firma ocupe lo justo. */
function cropped(): HTMLCanvasElement {
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  let x0 = width, y0 = height, x1 = 0, y1 = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3] > 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  const pad = 6;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(width - 1, x1 + pad); y1 = Math.min(height - 1, y1 + pad);
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext('2d')!.drawImage(canvas, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

send.onclick = async () => {
  if (!touched) { msg.textContent = 'Dibuje su firma primero.'; return; }
  send.disabled = true;
  try {
    const blob = await new Promise<Blob | null>((ok) => cropped().toBlob(ok, 'image/png'));
    if (!blob) throw new Error('No se pudo leer la firma');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const response = await fetch(api(''), { method: 'PUT', body: JSON.stringify({ image: btoa(binary) }) });
    if (response.ok) lock('Firma enviada. Ya puede cerrar esta página.');
    else if (response.status === 404) lock('El código expiró. Genere uno nuevo en el computador.');
    else throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error ?? 'No se pudo enviar');
  } catch (error) {
    msg.textContent = (error as Error).message;
    send.disabled = false;
  }
};

if (!/^[A-Za-z0-9_-]{22}$/.test(session)) lock('Enlace no válido. Escanee de nuevo el código QR.');
else fetch(api('&peek'))
  .then((r) => { if (!r.ok) lock('El código expiró. Genere uno nuevo en el computador.'); })
  .catch(() => { msg.textContent = 'Sin conexión con el servidor. Intente de nuevo.'; });
