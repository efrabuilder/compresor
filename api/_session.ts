/**
 * Intermediario para firmar desde el celular. Guarda una firma (PNG) unos minutos y la entrega una sola vez.
 * La lógica no depende de Vercel: recibe un almacén (Upstash en producción, memoria en las pruebas).
 */
export interface Store {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
}

const ID = /^[A-Za-z0-9_-]{22}$/;
export const WAIT_SECONDS = 600; // tiempo para escanear y firmar
export const DONE_SECONDS = 120; // tiempo para que el computador la recoja
export const MAX_IMAGE_BYTES = 300 * 1024;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

const newId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

function isPng(base64: string): boolean {
  try {
    const head = atob(base64.slice(0, 16));
    return head.charCodeAt(0) === 0x89 && head.slice(1, 4) === 'PNG';
  } catch {
    return false;
  }
}

export async function handle(request: Request, store: Store): Promise<Response> {
  const url = new URL(request.url);
  const id = url.searchParams.get('id') ?? '';
  const key = `firma:${id}`;

  if (request.method === 'POST') {
    const fresh = newId();
    await store.set(`firma:${fresh}`, JSON.stringify({ status: 'waiting' }), WAIT_SECONDS);
    return json({ id: fresh, expiresIn: WAIT_SECONDS });
  }

  if (!ID.test(id)) return json({ error: 'Sesión no válida' }, 400);
  const raw = await store.get(key);
  if (!raw) return json({ status: 'expired' }, 404);
  const session = JSON.parse(raw) as { status: 'waiting' | 'done'; image?: string };

  if (request.method === 'GET') {
    // «peek» deja consultar sin consumir la firma (lo usa el celular).
    if (url.searchParams.has('peek') || session.status !== 'done') return json({ status: session.status });
    await store.del(key); // se entrega una sola vez
    return json({ status: 'done', image: session.image });
  }

  if (request.method === 'PUT') {
    if (session.status !== 'waiting') return json({ error: 'Esta sesión ya recibió una firma' }, 409);
    const text = await request.text();
    if (text.length > MAX_IMAGE_BYTES * 1.4) return json({ error: 'La firma es demasiado grande' }, 413);
    let image: unknown;
    try { image = (JSON.parse(text) as { image?: unknown }).image; } catch { return json({ error: 'Solicitud no válida' }, 400); }
    if (typeof image !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(image) || !isPng(image)) return json({ error: 'La firma debe ser una imagen PNG' }, 400);
    await store.set(key, JSON.stringify({ status: 'done', image }), DONE_SECONDS);
    return json({ status: 'done' });
  }

  return json({ error: 'Método no permitido' }, 405);
}

/** Almacén Upstash Redis por REST (sin dependencias). Variables: las de la integración de Vercel. */
export function upstash(env: Record<string, string | undefined>): Store {
  const base = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN;
  if (!base || !token) throw new Error('Falta configurar la base de datos Redis en Vercel (variable REDIS_URL)');
  const run = async (command: (string | number)[]) => {
    const response = await fetch(base, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(command) });
    if (!response.ok) throw new Error('Error del almacén');
    return ((await response.json()) as { result: unknown }).result;
  };
  return {
    get: async (key) => ((await run(['GET', key])) as string | null),
    set: async (key, value, ttl) => { await run(['SET', key, value, 'EX', ttl]); },
    del: async (key) => { await run(['DEL', key]); },
  };
}

export function memoryStore(): Store {
  const map = new Map<string, { value: string; expires: number }>();
  return {
    get: async (key) => { const e = map.get(key); if (!e || e.expires < Date.now()) { map.delete(key); return null; } return e.value; },
    set: async (key, value, ttl) => { map.set(key, { value, expires: Date.now() + ttl * 1000 }); },
    del: async (key) => { map.delete(key); },
  };
}
