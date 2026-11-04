import type { Config, Context } from '@netlify/functions';
import { getStore } from '@netlify/blobs';
import { randomBytes } from 'node:crypto';
import { reply, sameOrigin, isAdmin, passwordMatches } from '../../lib/auth.js';

// Fotos de productos subidas desde el Modo Jefe (se guardan en Netlify Blobs).
const MAX_BYTES = 5 * 1024 * 1024;
const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const store = () => getStore('product-images');

export default async (req: Request, context: Context) => {
  const id = context.params.id;
  if (req.method === 'GET' && id) {
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(id)) return new Response('Not found', { status: 404 });
    const result = await store().getWithMetadata(id, { type: 'stream' });
    if (!result) return new Response('Not found', { status: 404 });
    const type = String(result.metadata?.contentType || 'image/jpeg');
    return new Response(result.data, {
      headers: { 'Content-Type': TYPES.includes(type) ? type : 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' },
    });
  }
  if (req.method !== 'POST' || id) return new Response(null, { status: 405, headers: { Allow: 'GET, POST' } });
  if (!sameOrigin(req)) return reply({ error: 'Solicitud no permitida.' }, 403);
  if (!(await isAdmin(req) || passwordMatches(req))) return reply({ error: 'Ingresá al Modo Jefe para subir fotos.' }, 401);

  const type = (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!TYPES.includes(type)) return reply({ error: 'Formato no permitido. Usá JPG, PNG, WEBP o GIF.' }, 415);
  const data = await req.arrayBuffer();
  if (!data.byteLength) return reply({ error: 'La imagen está vacía.' }, 400);
  if (data.byteLength > MAX_BYTES) return reply({ error: 'La imagen supera los 5 MB.' }, 413);

  const key = randomBytes(18).toString('base64url');
  await store().set(key, data, { metadata: { contentType: type } });
  return reply({ url: '/api/images/' + key }, 201);
};

export const config: Config = { path: ['/api/images', '/api/images/:id'] };
