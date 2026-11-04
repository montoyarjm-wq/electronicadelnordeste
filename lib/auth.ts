import { timingSafeEqual, createHash, createHmac, randomBytes, scrypt as scryptCb } from 'node:crypto';
import { promisify } from 'node:util';
import { getUser } from '@netlify/identity';
import { eq } from 'drizzle-orm';
import { database } from '../db/index.js';
import { wholesaleUsers } from '../db/schema.js';

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

export const reply = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

export const sameOrigin = (req: Request) => req.headers.get('origin') === new URL(req.url).origin;

function secret() {
  return Netlify.env.get('CATALOG_ADMIN_PASSWORD');
}

function readCookie(req: Request, name: string) {
  return req.headers.get('cookie')?.split(';').map(c => c.trim()).find(c => c.startsWith(name + '='))?.slice(name.length + 1);
}

function sign(purpose: string, payload: string, key: string) {
  return createHmac('sha256', key).update(purpose + ':' + payload).digest('base64url');
}

function safeEqual(a: string, b: string) {
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

const lifetime = 60 * 60 * 24 * 30;

function makeCookie(name: string, purpose: string, prefix: string, clear: boolean) {
  const key = secret();
  if (clear) return `${name}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
  if (!key) return undefined;
  const payload = (prefix ? prefix + '.' : '') + String(Date.now() + lifetime * 1000) + '.' + randomBytes(24).toString('base64url');
  return `${name}=${payload}.${sign(purpose, payload, key)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${lifetime}`;
}

// ===== Sesión del Modo Jefe =====
const bossCookie = '__Host-catalog_session';

export function validBossSession(req: Request) {
  const key = secret();
  const value = readCookie(req, bossCookie);
  if (!key || !value) return false;
  const [expires, nonce, signature, extra] = value.split('.');
  if (extra || !expires || !nonce || !signature || !/^\d+$/.test(expires) || Number(expires) <= Date.now()) return false;
  return safeEqual(signature, sign('catalog-session', expires + '.' + nonce, key));
}

export const bossSessionCookie = (clear = false) => makeCookie(bossCookie, 'catalog-session', '', clear);

export function passwordMatches(req: Request) {
  const expected = secret();
  const supplied = req.headers.get('X-Catalog-Password');
  if (!expected || !supplied) return false;
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(expected), digest(supplied));
}

export async function isAdmin(req: Request) {
  if (validBossSession(req)) return true;
  try {
    const user = await getUser();
    if (user?.roles?.includes('admin')) return true;
  } catch { /* Identity no disponible */ }
  return false;
}

// ===== Sesión Mayorista =====
const wholesaleCookie = '__Host-wholesale_session';

export const wholesaleSessionCookie = (userId: number | null) =>
  makeCookie(wholesaleCookie, 'wholesale-session', userId === null ? '' : String(userId), userId === null);

export async function wholesaleViewer(req: Request) {
  const key = secret();
  const value = readCookie(req, wholesaleCookie);
  if (!key || !value) return null;
  const [id, expires, nonce, signature, extra] = value.split('.');
  if (extra || !id || !expires || !nonce || !signature || !/^\d+$/.test(id) || !/^\d+$/.test(expires) || Number(expires) <= Date.now()) return null;
  if (!safeEqual(signature, sign('wholesale-session', id + '.' + expires + '.' + nonce, key))) return null;
  const [user] = await database().select({ id: wholesaleUsers.id, nickname: wholesaleUsers.nickname, active: wholesaleUsers.active })
    .from(wholesaleUsers).where(eq(wholesaleUsers.id, Number(id)));
  return user && user.active ? { id: user.id, nickname: user.nickname } : null;
}

// ===== Contraseñas =====
export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 32);
  return salt.toString('hex') + ':' + hash.toString('hex');
}

export async function verifyPassword(password: string, stored: string) {
  const [saltHex, hashHex] = stored.split(':');
  if (!saltHex || !hashHex) return false;
  const hash = await scrypt(password, Buffer.from(saltHex, 'hex'), 32);
  return timingSafeEqual(hash, Buffer.from(hashHex, 'hex'));
}
