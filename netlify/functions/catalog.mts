import type { Config } from '@netlify/functions';
import { and, eq } from 'drizzle-orm';
import { database } from '../../db/index.js';
import { catalog } from '../../db/schema.js';
import { initialCategories, initialProducts } from '../../db/defaults.js';
import { reply, sameOrigin, isAdmin, passwordMatches, bossSessionCookie, validBossSession, wholesaleViewer } from '../../lib/auth.js';

const imageUrl = (v: unknown) => typeof v === 'string' && v.length <= 2000 &&
  (/^https?:\/\/[^\s<>"']+$/i.test(v) || /^\/api\/images\/[A-Za-z0-9_-]{8,80}$/.test(v));

function validState(body: any) {
  const text = (v: unknown, max = 300) => typeof v === 'string' && v.length <= max && !/[<>\u0000-\u001f]/.test(v);
  const longText = (v: unknown, max = 3000) => typeof v === 'string' && v.length <= max && !/[<>\u0000-\u0009\u000b-\u001f]/.test(v);
  const money = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e12;
  return Number.isSafeInteger(body?.revision) && body.revision > 0 &&
    Array.isArray(body.categories) && body.categories.length <= 500 &&
    body.categories.every((c: any) => c && typeof c === 'object' && text(c.name) && c.name.trim() && Array.isArray(c.subcategories) && c.subcategories.length <= 500 && c.subcategories.every((s: unknown) => text(s))) &&
    new Set(body.categories.map((c: any) => c.name)).size === body.categories.length &&
    Array.isArray(body.products) && body.products.length <= 10000 &&
    new Set(body.products.map((p: any) => p?.id)).size === body.products.length &&
    body.products.every((p: any) => p && typeof p === 'object' && Number.isSafeInteger(p.id) && p.id > 0 && text(p.title) && p.title.trim() &&
      ['category', 'subcategory', 'brand', 'gb'].every(k => text(p[k] ?? '')) &&
      ['price', 'wholesalePrice', 'offerPrice'].every(k => money(p[k])) &&
      typeof p.isOffer === 'boolean' && typeof p.isTopViewed === 'boolean' &&
      (p.wholesaleTierMode === undefined || p.wholesaleTierMode === 'pct' || p.wholesaleTierMode === 'usd') &&
      ['t1', 't2', 't3', 't4'].every(k => (k === 't4' && p.wholesaleTiers?.[k] === undefined) ||
        (money(p.wholesaleTiers?.[k]) && (p.wholesaleTierMode === 'usd' || p.wholesaleTiers[k] <= 100))) &&
      (p.wholesaleTierQty === undefined || (p.wholesaleTierQty && typeof p.wholesaleTierQty === 'object' &&
        ['q1', 'q2', 'q3', 'q4'].every(k => p.wholesaleTierQty[k] === undefined ||
          (Number.isSafeInteger(p.wholesaleTierQty[k]) && p.wholesaleTierQty[k] >= 1 && p.wholesaleTierQty[k] <= 100000)))) &&
      ['cost', 'margin', 'wholesaleMargin'].every(k => p[k] === undefined || money(p[k])) &&
      ['marginMode', 'wholesaleMarginMode'].every(k => p[k] === undefined || p[k] === 'pct' || p[k] === 'usd') &&
      imageUrl(p.image) &&
      (p.stock === undefined || ['in', 'low', 'out'].includes(p.stock)) &&
      (p.hidden === undefined || typeof p.hidden === 'boolean') &&
      (p.images === undefined || (Array.isArray(p.images) && p.images.length <= 12 && p.images.every(imageUrl))) &&
      (p.description === undefined || longText(p.description)) &&
      (p.capacities === undefined || (Array.isArray(p.capacities) && p.capacities.length <= 30 &&
        p.capacities.every((c: any) => c && typeof c === 'object' && text(c.gb, 40) && c.gb.trim() && money(c.extra)))) &&
      (p.colors === undefined || (Array.isArray(p.colors) && p.colors.length <= 30 &&
        p.colors.every((c: any) => c && typeof c === 'object' && text(c.name, 60) && c.name.trim() &&
          typeof c.hex === 'string' && /^#[0-9a-f]{6}$/i.test(c.hex) &&
          (c.image === undefined || c.image === '' || imageUrl(c.image)) &&
          (c.images === undefined || (Array.isArray(c.images) && c.images.length <= 12 && c.images.every(imageUrl))))))) &&
    validSettings(body.settings);
}

function validSettings(s: any) {
  if (s === undefined) return true;
  if (!s || typeof s !== 'object' || Array.isArray(s)) return false;
  const allowed = ['whatsapp', 'instagram', 'facebook', 'tiktok', 'email', 'rateMode', 'rateManual', 'rateMarkup', 'design'];
  if (!validDesign(s.design)) return false;
  if (Object.keys(s).some(k => !allowed.includes(k))) return false;
  const url = (v: unknown) => v === undefined || v === '' || (typeof v === 'string' && v.length <= 300 && /^https:\/\/[^\s<>"']+$/i.test(v));
  const num = (v: unknown, min: number, max: number) => v === undefined || (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max);
  return (s.whatsapp === undefined || s.whatsapp === '' || (typeof s.whatsapp === 'string' && /^\d{8,15}$/.test(s.whatsapp))) &&
    url(s.instagram) && url(s.facebook) && url(s.tiktok) &&
    (s.email === undefined || s.email === '' || (typeof s.email === 'string' && s.email.length <= 200 && /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(s.email))) &&
    (s.rateMode === undefined || s.rateMode === 'auto' || s.rateMode === 'manual') &&
    num(s.rateManual, 1, 1e7) && num(s.rateMarkup, -1e6, 1e6);
}

// Diseño de la página editable desde el Modo Jefe (colores, textos, logo, banners, secciones y menús).
const DESIGN_TEXTS = ['brandTitle', 'brandSubtitle', 'topbarText', 'heroBadge', 'heroTitle', 'heroText', 'offersTitle',
  'mostViewedTitle', 'catalogTitle', 'footerTitle', 'footerText', 'logoEmoji'];
const DESIGN_COLORS = ['primary', 'topbar', 'accent', 'heroColor'];
const DESIGN_SECTIONS = ['hero', 'banners', 'offers', 'mostViewed', 'catalog'];

function validDesign(d: any) {
  if (d === undefined) return true;
  if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
  const allowed = [...DESIGN_TEXTS, ...DESIGN_COLORS, 'logoImage', 'heroImage', 'banners', 'sections', 'menus'];
  if (Object.keys(d).some(k => !allowed.includes(k))) return false;
  const text = (v: unknown, max = 300) => v === undefined || (typeof v === 'string' && v.length <= max && !/[<>\u0000-\u001f]/.test(v));
  const label = (v: unknown) => typeof v === 'string' && v.trim() !== '' && text(v, 60);
  const hex = (v: unknown) => v === undefined || v === '' || (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v));
  const img = (v: unknown) => v === undefined || v === '' || imageUrl(v);
  const link = (v: unknown) => v === undefined || v === '' || (typeof v === 'string' && v.length <= 500 &&
    (/^#\/[^\s<>"'`]*$/.test(v) || /^https:\/\/[^\s<>"'`]+$/i.test(v)));
  return DESIGN_TEXTS.every(k => text(d[k])) && DESIGN_COLORS.every(k => hex(d[k])) && img(d.logoImage) && img(d.heroImage) &&
    (d.banners === undefined || (Array.isArray(d.banners) && d.banners.length <= 10 && d.banners.every((b: any) =>
      b && typeof b === 'object' && imageUrl(b.image) && text(b.title, 120) && text(b.text, 300) && link(b.link)))) &&
    (d.sections === undefined || (Array.isArray(d.sections) && d.sections.length <= DESIGN_SECTIONS.length &&
      new Set(d.sections.map((x: any) => x?.key)).size === d.sections.length &&
      d.sections.every((x: any) => x && DESIGN_SECTIONS.includes(x.key) && typeof x.show === 'boolean'))) &&
    (d.menus === undefined || (Array.isArray(d.menus) && d.menus.length <= 8 && d.menus.every((m: any) =>
      m && typeof m === 'object' && label(m.label) && link(m.link) &&
      Array.isArray(m.items) && m.items.length <= 20 && m.items.every((i: any) => i && label(i.label) && link(i.link) && i.link)))) ;
}

// El costo y la ganancia son datos internos: solo los ve el jefe.
function withoutCosts(products: Record<string, unknown>[]) {
  return products.map(({ cost, margin, marginMode, wholesaleMargin, wholesaleMarginMode, ...rest }) => rest);
}

// Quita los precios mayoristas para quien no inició sesión como mayorista o jefe.
function publicProducts(products: Record<string, unknown>[]) {
  return products.map(({ wholesalePrice, wholesaleTiers, wholesaleTierMode, wholesaleTierQty, ...rest }) => rest);
}

// Los productos ocultos desde el Modo Jefe solo los ve el jefe.
const visibleProducts = (products: Record<string, unknown>[]) => products.filter(p => p.hidden !== true);

export default async (req: Request) => {
  if (!['GET', 'POST', 'PUT', 'DELETE'].includes(req.method)) return new Response(null, { status: 405, headers: { Allow: 'GET, POST, PUT, DELETE' } });
  try {
    if (req.method === 'GET' && new URL(req.url).searchParams.has('session')) {
      return reply({ authenticated: validBossSession(req) });
    }
    if (req.method !== 'GET') {
      if (!sameOrigin(req)) return reply({ error: 'Solicitud no permitida.' }, 403);
      if (req.method === 'DELETE') return reply({ ok: true }, 200, { 'Set-Cookie': bossSessionCookie(true)! });
      const admin = await isAdmin(req) || passwordMatches(req);
      if (!admin) return reply({ error: 'Contraseña incorrecta o acceso sin configurar.' }, 401);
      if (req.method === 'POST') {
        const cookie = bossSessionCookie();
        return reply({ ok: true }, 200, cookie ? { 'Set-Cookie': cookie } : {});
      }
    }
    const db = database();
    if (req.method === 'GET') {
      await db.insert(catalog).values({ id: 'main', products: initialProducts, categories: initialCategories }).onConflictDoNothing();
      const [state] = await db.select().from(catalog).where(eq(catalog.id, 'main'));
      const admin = await isAdmin(req);
      const wholesale = await wholesaleViewer(req);
      const viewer = { admin, wholesale: wholesale ? wholesale.nickname : null };
      return reply({ ...state, products: admin ? state.products : wholesale ? withoutCosts(visibleProducts(state.products)) : publicProducts(withoutCosts(visibleProducts(state.products))), viewer });
    }
    const raw = await req.text();
    if (raw.length > 2_000_000) return reply({ error: 'El catálogo supera el tamaño permitido.' }, 413);
    let body;
    try { body = JSON.parse(raw); } catch { return reply({ error: 'Datos inválidos.' }, 400); }
    if (!validState(body)) return reply({ error: 'Revisá los datos del catálogo; hay valores inválidos.' }, 400);
    const [saved] = await db.update(catalog).set({ products: body.products, categories: body.categories, ...(body.settings ? { settings: body.settings } : {}), revision: body.revision + 1 })
      .where(and(eq(catalog.id, 'main'), eq(catalog.revision, body.revision))).returning();
    if (!saved) return reply({ error: 'El catálogo cambió en otra ventana. Recargá la página antes de volver a editar.' }, 409);
    return reply({ ...saved, viewer: { admin: true, wholesale: null } });
  } catch {
    return reply({ error: 'No se pudo conectar con el guardado. Intentá nuevamente.' }, 503);
  }
};
export const config: Config = { path: '/api/catalog' };
