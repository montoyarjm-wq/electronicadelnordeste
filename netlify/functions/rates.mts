import type { Config } from '@netlify/functions';
import { getStore } from '@netlify/blobs';
import { eq } from 'drizzle-orm';
import { database } from '../../db/index.js';
import { catalog } from '../../db/schema.js';

// Cotización del USDT: precio de compra de USDT en Binance (el mismo "Comprá a" que muestra Dolarito)
// más un recargo configurable desde el Modo Jefe (5 pesos por defecto).
const DEFAULT_MARKUP = 5;
const FRESH_MS = 5 * 60 * 1000;

type Quote = { usdtBinance: number | null; btcUsd: number | null; source: string; fetchedAt: number };

const valid = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

async function binanceUsdt(): Promise<{ price: number; source: string } | null> {
  try {
    const r = await fetch('https://criptoya.com/api/binance/usdt/ars/1', { signal: AbortSignal.timeout(4000) });
    const j = await r.json();
    if (r.ok && valid(j?.totalAsk)) return { price: j.totalAsk, source: 'Binance P2P (CriptoYa)' };
  } catch { /* probar con Binance directo */ }
  try {
    const r = await fetch('https://p2p.binance.com/bapi/c2c/v2/friendly/c2c/adv/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ asset: 'USDT', fiat: 'ARS', tradeType: 'BUY', page: 1, rows: 5, payTypes: [], publisherType: null }),
      signal: AbortSignal.timeout(4000),
    });
    const j = await r.json();
    const prices = (j?.data ?? []).map((d: any) => Number(d?.adv?.price)).filter(valid);
    if (prices.length) return { price: prices.reduce((a: number, b: number) => a + b, 0) / prices.length, source: 'Binance P2P' };
  } catch { /* sin datos */ }
  return null;
}

async function bitcoinUsd(): Promise<number | null> {
  try {
    const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd', { signal: AbortSignal.timeout(4000) });
    const j = await r.json();
    return valid(j?.bitcoin?.usd) ? j.bitcoin.usd : null;
  } catch { return null; }
}

async function latestQuote(): Promise<Quote | null> {
  const store = getStore('exchange-rates');
  let cached: Quote | null = null;
  try { cached = await store.get('latest', { type: 'json' }) as Quote | null; } catch { /* sin caché */ }
  if (cached && Date.now() - cached.fetchedAt < FRESH_MS) return cached;

  const [usdt, btc] = await Promise.all([binanceUsdt(), bitcoinUsd()]);
  if (!usdt && !btc) return cached; // Si las fuentes fallan, se usa el último valor guardado.
  const quote: Quote = {
    usdtBinance: usdt?.price ?? cached?.usdtBinance ?? null,
    btcUsd: btc ?? cached?.btcUsd ?? null,
    source: usdt?.source ?? cached?.source ?? '',
    fetchedAt: usdt ? Date.now() : cached?.fetchedAt ?? Date.now(),
  };
  try { await store.setJSON('latest', quote); } catch { /* el valor igual se devuelve */ }
  return quote;
}

export default async (req: Request) => {
  if (req.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET' } });
  let settings: Record<string, any> = {};
  try {
    const [state] = await database().select({ settings: catalog.settings }).from(catalog).where(eq(catalog.id, 'main'));
    settings = state?.settings ?? {};
  } catch { /* se usan los valores por defecto */ }

  const quote = await latestQuote();
  const markup = typeof settings.rateMarkup === 'number' ? settings.rateMarkup : DEFAULT_MARKUP;
  const manual = settings.rateMode === 'manual' && valid(settings.rateManual);
  const autoRate = quote?.usdtBinance ? quote.usdtBinance + markup : null;
  const usdt = manual ? settings.rateManual : autoRate ?? (valid(settings.rateManual) ? settings.rateManual : null);

  return Response.json({
    usdt: usdt ? Math.round(usdt * 100) / 100 : null,
    usdtBinance: quote?.usdtBinance ? Math.round(quote.usdtBinance * 100) / 100 : null,
    markup,
    mode: manual ? 'manual' : 'auto',
    btcUsd: quote?.btcUsd ?? null,
    source: manual ? 'Manual' : quote?.source ?? '',
    updatedAt: quote ? new Date(quote.fetchedAt).toISOString() : null,
  }, { status: usdt ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
};

export const config: Config = { path: '/api/rates' };
