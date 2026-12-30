import './style.css';
import { cropInk } from './ink';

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

send.onclick = async () => {
  if (!touched) { msg.textContent = 'Dibuje su firma primero.'; return; }
  send.disabled = true;
  try {
    const blob = await new Promise<Blob | null>((ok) => cropInk(canvas)!.toBlob(ok, 'image/png'));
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
