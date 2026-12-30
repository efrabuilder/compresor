import { handle, upstash, type Store } from './_session';

const env = () => (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

async function store(): Promise<Store> {
  const e = env();
  // Redis estándar (integración «Redis» de Vercel) o Upstash por REST.
  if (e.REDIS_URL) return (await import('./_redis')).redisStore(e.REDIS_URL);
  return upstash(e);
}

async function respond(request: Request): Promise<Response> {
  try {
    return await handle(request, await store());
  } catch (error) {
    const message = (error as Error).message;
    return new Response(JSON.stringify({ error: /configurar/.test(message) ? message : 'Error del servidor' }), { status: 500, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  }
}

export const GET = respond;
export const POST = respond;
export const PUT = respond;
