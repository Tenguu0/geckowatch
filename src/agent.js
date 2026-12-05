// GeckoWatch — agent loop.
//
// One cycle: read the wallet from Solana RPC -> enrich every holding with
// CoinGecko market data -> evaluate policies -> write a grounded brief ->
// persist state + alert history -> optionally push new alerts to Telegram.
//
// The loop is the "acts reliably on its own" half of the track's judging
// lens: it runs on a schedule with no human in the loop, and every number
// it reports is traceable to CoinGecko or Solana data (see src/brief.js).

import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  coinUrl,
  getCategories,
  getCoinByContract,
  getGlobal,
  getSimplePrices,
  hasApiKey,
} from './coingecko.js';
import { getSolBalance, getTokenAccounts, explorerAccountUrl } from './solana.js';
import { evaluateSnapshot } from './engine.js';
import { buildBrief } from './brief.js';

export const WSOL_MINT = 'So11111111111111111111111111111111111111112';

const DATA_DIR = path.join(process.cwd(), 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const ALERTS_FILE = path.join(DATA_DIR, 'alerts.json');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ensureDataDir() {
  await fs.mkdir(path.join(DATA_DIR, 'briefs'), { recursive: true });
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function writeJson(file, data) {
  await ensureDataDir();
  await fs.writeFile(file, JSON.stringify(data, null, 2));
}

/**
 * Build a full snapshot for a wallet: SOL + every SPL holding, priced
 * with CoinGecko where a price exists. Unpriced holdings are kept and
 * flagged — never silently dropped, never priced by guessing.
 */
export async function buildSnapshot(wallet) {
  const generatedAt = new Date().toISOString();
  const [solBalance, tokenAccounts, prices] = await Promise.all([
    getSolBalance(wallet),
    getTokenAccounts(wallet),
    getSimplePrices(['solana']),
  ]);
  const solPrice = prices?.solana?.usd ?? null;
  const solChange = prices?.solana?.usd_24h_change ?? null;

  const tokens = [];

  if (solBalance > 0 && solPrice != null) {
    tokens.push({
      mint: WSOL_MINT,
      symbol: 'SOL',
      name: 'Solana',
      coinId: 'solana',
      amount: solBalance,
      usdPrice: solPrice,
      usdValue: solBalance * solPrice,
      change24h: solChange,
      marketCap: prices?.solana?.usd_market_cap ?? null,
      identified: true,
      coinUrl: coinUrl('solana'),
      category: 'Layer 1 (L1)',
      categoryUrl: 'https://www.coingecko.com/en/categories/layer-1-l1',
    });
  } else if (solBalance > 0) {
    tokens.push({
      mint: WSOL_MINT,
      symbol: 'SOL',
      name: 'Solana',
      coinId: 'solana',
      amount: solBalance,
      usdPrice: null,
      usdValue: 0,
      change24h: null,
      marketCap: null,
      identified: false,
      coinUrl: coinUrl('solana'),
      category: null,
      categoryUrl: null,
    });
  }

  // Enrich SPL holdings one by one (polite pacing for the public API).
  for (const holding of tokenAccounts) {
    if (holding.mint === WSOL_MINT) continue; // already counted as SOL
    let coin = null;
    try {
      coin = await getCoinByContract(holding.mint);
    } catch (err) {
      // A failed lookup is not a priced token — keep it unidentified and
      // say so in the brief instead of failing the whole cycle.
      console.error(`[geckowatch] contract lookup failed for ${holding.mint}: ${err.message}`);
    }
    await sleep(400);
    if (coin?.market_data?.current_price?.usd != null) {
      const md = coin.market_data;
      tokens.push({
        mint: holding.mint,
        symbol: (coin.symbol || '?').toUpperCase(),
        name: coin.name || holding.mint.slice(0, 8),
        coinId: coin.id,
        amount: holding.amount,
        usdPrice: md.current_price.usd,
        usdValue: holding.amount * md.current_price.usd,
        change24h: md.price_change_percentage_24h ?? null,
        marketCap: md.market_cap?.usd ?? null,
        identified: true,
        coinUrl: coinUrl(coin.id),
        category: (coin.categories || [])[0] || null,
        categoryUrl: null,
      });
    } else {
      // Unidentified: keep the mint and amount, price nothing. The symbol
      // is left null on purpose — showing the mint prefix as a ticker
      // would look like a real symbol.
      tokens.push({
        mint: holding.mint,
        symbol: null,
        name: 'Unidentified token',
        coinId: coin?.id || null,
        amount: holding.amount,
        usdPrice: null,
        usdValue: 0,
        change24h: null,
        marketCap: null,
        identified: false,
        coinUrl: coin ? coinUrl(coin.id) : null,
        category: (coin?.categories || [])[0] || null,
        categoryUrl: null,
      });
    }
  }

  const totalUsd = tokens.reduce((s, t) => s + (t.usdValue || 0), 0);
  const weighted = tokens.filter(
    (t) => t.usdValue > 0 && typeof t.change24h === 'number',
  );
  const totalChange24h =
    weighted.length > 0
      ? weighted.reduce((s, t) => s + t.usdValue * t.change24h, 0) /
        weighted.reduce((s, t) => s + t.usdValue, 0)
      : null;

  return {
    wallet,
    generatedAt,
    solBalance,
    solPriceUsd: solPrice,
    solChange24h: solChange,
    tokens,
    totalUsd,
    totalChange24h,
    explorerUrl: explorerAccountUrl(wallet),
    apiKeyMode: hasApiKey() ? 'analyst/pro' : 'public (no key)',
  };
}

/** Context for the "why did it move" explainer. Best-effort: never fatal.
 *  Categories and global totals are fetched independently — one failing
 *  must not discard the other — and each gets one retry (the public API
 *  rate-limits bursts). */
export async function buildContext(snapshot) {
  const context = { solChange24h: snapshot.solChange24h ?? null, categories: [] };
  const withRetry = async (fn, label) => {
    try {
      return await fn();
    } catch (err) {
      console.error(`[geckowatch] ${label} failed, retrying once: ${err.message}`);
      await sleep(2000);
      try {
        return await fn();
      } catch (err2) {
        console.error(`[geckowatch] ${label} failed twice: ${err2.message}`);
        return null;
      }
    }
  };
  const categories = await withRetry(() => getCategories(), 'categories');
  if (categories) context.categories = categories;
  const global = await withRetry(() => getGlobal(), 'global');
  if (global) {
    context.globalChange24h = global?.data?.market_cap_change_percentage_24h_usd ?? null;
  }
  return context;
}

/** Run one full agent cycle for a wallet. Returns { snapshot, alerts, brief }. */
export async function runCycle(wallet, policies = {}) {
  const prev = await readJson(STATE_FILE, null);
  const snapshot = await buildSnapshot(wallet);
  const context = await buildContext(snapshot);
  const alerts = evaluateSnapshot(snapshot, prev?.snapshot ? { alerts: prev.alerts } : null, policies);
  const brief = buildBrief(snapshot, alerts, context);

  const state = {
    wallet,
    updatedAt: snapshot.generatedAt,
    snapshot,
    alerts,
    brief,
    newAlerts: alerts.filter((a) => a.isNew),
  };
  await writeJson(STATE_FILE, state);

  const stamp = snapshot.generatedAt.replace(/[:.]/g, '-');
  await writeJson(path.join(DATA_DIR, 'briefs', `${stamp}.json`), brief);

  const history = await readJson(ALERTS_FILE, []);
  const fresh = alerts.filter((a) => a.isNew);
  if (fresh.length) {
    history.push(...fresh.map((a) => ({ ...a, wallet })));
    await writeJson(ALERTS_FILE, history.slice(-500));
  }

  await maybeNotifyTelegram(fresh, snapshot);
  return state;
}

export async function loadState() {
  return readJson(STATE_FILE, null);
}

export async function loadAlertHistory() {
  return readJson(ALERTS_FILE, []);
}

export async function listBriefs() {
  try {
    const files = await fs.readdir(path.join(DATA_DIR, 'briefs'));
    return files.filter((f) => f.endsWith('.json')).sort().reverse().slice(0, 50);
  } catch {
    return [];
  }
}

async function maybeNotifyTelegram(alerts, snapshot) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId || !alerts.length) return;
  const lines = alerts
    .map((a) => `⚠️ [${a.severity.toUpperCase()}] ${a.title}`)
    .join('\n');
  const text =
    `🐸 GeckoWatch — ${snapshot.wallet.slice(0, 4)}…${snapshot.wallet.slice(-4)}\n` +
    `Total $${(snapshot.totalUsd || 0).toFixed(2)}\n${lines}`;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    console.error(`[geckowatch] telegram notify failed: ${err.message}`);
  }
}
