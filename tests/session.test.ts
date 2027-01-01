import { describe, expect, it } from 'vitest';
import { handle, memoryStore } from '../api/_session.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64');
const call = (store: ReturnType<typeof memoryStore>, method: string, id = '', extra = '', body?: unknown) =>
  handle(new Request(`https://x.test/api/session?id=${id}${extra}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }), store);

describe('sesión de firma desde el celular', () => {
  it('flujo completo: crear, firmar, recoger una sola vez', async () => {
    const store = memoryStore();
    const { id } = await (await call(store, 'POST')).json();
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(await (await call(store, 'GET', id)).json()).toEqual({ status: 'waiting' });
    expect((await (await call(store, 'PUT', id, '', { image: PNG })).json()).status).toBe('done');
    expect((await (await call(store, 'GET', id, '&peek')).json()).status).toBe('done'); // peek no consume
    expect((await (await call(store, 'GET', id)).json()).image).toBe(PNG);
    expect((await call(store, 'GET', id)).status).toBe(404); // ya se entregó
  });
  it('rechaza ids inválidos, sesiones inexistentes, repetidas y archivos que no son PNG', async () => {
    const store = memoryStore();
    expect((await call(store, 'GET', 'corto')).status).toBe(400);
    expect((await call(store, 'GET', 'a'.repeat(22))).status).toBe(404);
    const { id } = await (await call(store, 'POST')).json();
    expect((await call(store, 'PUT', id, '', { image: btoa('<script>alert(1)</script>') })).status).toBe(400);
    expect((await call(store, 'PUT', id, '', { image: 5 })).status).toBe(400);
    expect((await call(store, 'PUT', id, '', { image: 'A'.repeat(500_000) })).status).toBe(413);
    expect((await call(store, 'PUT', id, '', { image: PNG })).status).toBe(200);
    expect((await call(store, 'PUT', id, '', { image: PNG })).status).toBe(409);
    expect((await call(store, 'DELETE', id)).status).toBe(405);
  });
});
