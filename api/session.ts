import { handle, upstash } from './_session';

const env = () => (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};

async function respond(request: Request): Promise<Response> {
  try {
    return await handle(request, upstash(env()));
  } catch (error) {
    const message = (error as Error).message;
    return new Response(JSON.stringify({ error: /Upstash/.test(message) ? message : 'Error del servidor' }), { status: 500, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  }
}

export const GET = respond;
export const POST = respond;
export const PUT = respond;
