import { spawn } from 'node:child_process';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { redisStore } from '../api/_redis.js';
import { handle } from '../api/_session.js';

// Prueba contra un redis-server real si está instalado (se omite si no).
let server: ReturnType<typeof spawn> | undefined;
let available = true;
beforeAll(async () => {
  server = spawn('redis-server', ['--port', '6391', '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  server.on('error', () => { available = false; });
  await new Promise((ok) => setTimeout(ok, 800));
});
afterAll(() => { server?.kill(); });

it('el flujo de firma funciona sobre Redis real', async (ctx) => {
  if (!available) return ctx.skip();
  const store = redisStore('redis://127.0.0.1:6391');
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64');
  const call = (method: string, id = '', body?: unknown) =>
    handle(new Request(`https://x.test/api/session?id=${id}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }), store);
  const { id } = await (await call('POST')).json();
  expect((await call('PUT', id, { image: PNG })).status).toBe(200);
  expect((await (await call('GET', id)).json()).image).toBe(PNG);
  expect((await call('GET', id)).status).toBe(404);
});
