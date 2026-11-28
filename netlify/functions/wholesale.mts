import type { Config } from '@netlify/functions';
import { createHash, timingSafeEqual } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { database } from '../../db/index.js';
import { privateSettings, wholesaleUsers } from '../../db/schema.js';
import { reply, sameOrigin, wholesaleViewer, wholesaleSessionCookie, hashPassword, verifyPassword, isAdmin } from '../../lib/auth.js';

// Sesión de clientes mayoristas. Con la sesión iniciada, /api/catalog entrega los precios mayoristas.
const LEGACY_CODE = 'MAYORISTAEN2027';
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;

async function wholesaleCode() {
  try {
    const [row] = await database().select().from(privateSettings).where(eq(privateSettings.id, 'main'));
    if (row?.wholesaleCode) return row.wholesaleCode;
  } catch { /* sin fila configurada */ }
  return Netlify.env.get('WHOLESALE_CODE') || LEGACY_CODE;
}

const same = (a: string, b: string) => {
  const d = (v: string) => createHash('sha256').update(v).digest();
  return timingSafeEqual(d(a), d(b));
};

const keyOf = (nickname: string) => nickname.trim().toLowerCase();

export default async (req: Request) => {
  try {
    if (req.method === 'GET' && new URL(req.url).searchParams.has('users')) {
      // Lista de cuentas mayoristas guardadas en la base de datos: solo para el jefe.
      if (!(await isAdmin(req))) return reply({ error: 'Solo el jefe puede ver los usuarios.' }, 401);
      const users = await database().select({
        id: wholesaleUsers.id, nickname: wholesaleUsers.nickname, active: wholesaleUsers.active,
        createdAt: wholesaleUsers.createdAt, lastLoginAt: wholesaleUsers.lastLoginAt,
      }).from(wholesaleUsers).orderBy(desc(wholesaleUsers.createdAt));
      return reply({ users });
    }
    if (req.method === 'GET') {
      const viewer = await wholesaleViewer(req);
      return reply({ nickname: viewer ? viewer.nickname : null });
    }
    if (!sameOrigin(req)) return reply({ error: 'Solicitud no permitida.' }, 403);
    if (req.method === 'DELETE') return reply({ ok: true }, 200, { 'Set-Cookie': wholesaleSessionCookie(null)! });
    if (req.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'GET, POST, DELETE' } });

    let body: { action?: unknown; nickname?: unknown; password?: unknown };
    try { body = await req.json(); } catch { return reply({ error: 'Datos inválidos.' }, 400); }
    const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : '';
    const password = typeof body.password === 'string' ? body.password.trim() : '';
    if (nickname.length < 2 || nickname.length > 40) return reply({ error: 'El nickname debe tener entre 2 y 40 caracteres.' }, 400);
    if (!password || password.length > 200) return reply({ error: 'Ingresá la contraseña mayorista.' }, 400);

    const db = database();
    const [user] = await db.select().from(wholesaleUsers).where(eq(wholesaleUsers.nicknameKey, keyOf(nickname)));

    if (body.action === 'register') {
      if (user) return reply({ error: 'Ese nickname ya está registrado. Usá la pestaña Iniciar Sesión.' }, 409);
      if (!same(password, await wholesaleCode())) return reply({ error: 'Contraseña mayorista incorrecta.' }, 401);
      const [created] = await db.insert(wholesaleUsers)
        .values({ nickname, nicknameKey: keyOf(nickname), passwordHash: await hashPassword(password), lastLoginAt: new Date() })
        .onConflictDoNothing().returning();
      if (!created) return reply({ error: 'Ese nickname ya está registrado. Usá la pestaña Iniciar Sesión.' }, 409);
      const cookie = wholesaleSessionCookie(created.id);
      if (!cookie) return reply({ error: 'El acceso mayorista no está configurado todavía.' }, 503);
      return reply({ nickname: created.nickname }, 200, { 'Set-Cookie': cookie });
    }

    if (body.action !== 'login') return reply({ error: 'Acción inválida.' }, 400);

    // Clientes que se registraron antes de existir las cuentas en el servidor (solo en su navegador):
    // con la contraseña mayorista vigente se les crea la cuenta al iniciar sesión.
    if (!user) {
      if (!same(password, await wholesaleCode())) return reply({ error: 'Nickname o contraseña incorrectos.' }, 401);
      const [created] = await db.insert(wholesaleUsers)
        .values({ nickname, nicknameKey: keyOf(nickname), passwordHash: await hashPassword(password), lastLoginAt: new Date() })
        .onConflictDoNothing().returning();
      if (!created) return reply({ error: 'Intentá nuevamente.' }, 409);
      const cookie = wholesaleSessionCookie(created.id);
      if (!cookie) return reply({ error: 'El acceso mayorista no está configurado todavía.' }, 503);
      return reply({ nickname: created.nickname }, 200, { 'Set-Cookie': cookie });
    }

    if (!user.active) return reply({ error: 'Esta cuenta mayorista está desactivada.' }, 403);
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      return reply({ error: 'Demasiados intentos fallidos. Probá de nuevo en unos minutos.' }, 429);
    }
    if (!(await verifyPassword(password, user.passwordHash))) {
      const fails = user.failedLogins + 1;
      await db.update(wholesaleUsers).set({
        failedLogins: fails >= MAX_FAILS ? 0 : fails,
        lockedUntil: fails >= MAX_FAILS ? new Date(Date.now() + LOCK_MS) : null,
      }).where(eq(wholesaleUsers.id, user.id));
      return reply({ error: 'Nickname o contraseña incorrectos.' }, 401);
    }
    await db.update(wholesaleUsers).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(wholesaleUsers.id, user.id));
    const cookie = wholesaleSessionCookie(user.id);
    if (!cookie) return reply({ error: 'El acceso mayorista no está configurado todavía.' }, 503);
    return reply({ nickname: user.nickname }, 200, { 'Set-Cookie': cookie });
  } catch {
    return reply({ error: 'No se pudo conectar. Intentá nuevamente.' }, 503);
  }
};

export const config: Config = { path: '/api/wholesale' };
