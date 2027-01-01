import { createClient } from 'redis';
import type { Store } from './_session.js';

/** Almacén para Redis estándar (variable REDIS_URL, la que crea la integración «Redis» de Vercel). */
export function redisStore(url: string): Store {
  const make = () => createClient({ url, socket: { connectTimeout: 5000 } });
  let client: Promise<ReturnType<typeof make>> | undefined;
  // Se reutiliza la conexión mientras la función siga «caliente».
  const connect = () => (client ??= (async () => {
    const c = make();
    c.on('error', () => { client = undefined; });
    await c.connect();
    return c;
  })());
  return {
    get: async (key) => (await connect()).get(key),
    set: async (key, value, ttl) => { await (await connect()).set(key, value, { EX: ttl }); },
    del: async (key) => { await (await connect()).del(key); },
  };
}
