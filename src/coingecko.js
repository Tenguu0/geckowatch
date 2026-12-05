// GeckoWatch — CoinGecko API client.
//
// Design: works with NO key at all (CoinGecko public API, keyless endpoints
// such as /simple/price, /coins/markets, /coins/{id}/contract/{address}).
// If COINGECKO_API_KEY is set, the Pro base URL is used and the onchain
// endpoints (token price, trending pools, megafilter) unlock. The agent
// never requires a key to run — a key only raises limits and depth.
//
// Data by CoinGecko API. https://docs.coingecko.com/reference/introduction

const PUBLIC_BASE = 'https://api.coingecko.com/api/v3';
const PRO_BASE = 'https://pro-api.coingecko.com/api/v3';

export function hasApiKey() {
  return Boolean(process.env.COINGECKO_API_KEY);
}

function base() {
  return hasApiKey() ? PRO_BASE : PUBLIC_BASE;
}

function headers() {
  return hasApiKey() ? { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY } : {};
}

// Tiny TTL cache: the public API is rate-limited, and a watchdog re-reads
// the same prices every cycle. Every value carries its fetch time so the
// brief can say "as of HH:MM UTC" instead of pretending to be live.
const cache = new Map();

export function clearCache() {
  cache.clear();
}

async function getJson(path, { ttlMs = 60_000 } = {}) {
  const url = base() + path;
  const now = Date.now();
  const hit = cache.get(url);
  if (hit && now - hit.at < ttlMs) return hit.data;
  // The keyless public API rate-limits bursts (HTTP 429). Back off and
  // retry twice instead of failing the whole agent cycle.
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 5_000 * attempt));
    let res;
    try {
      res = await fetch(url, { headers: headers(), signal: AbortSignal.timeout(20_000) });
    } catch (err) {
      lastErr = new Error(`CoinGecko fetch failed ${path}: ${err.message}`);
      continue;
    }
    if (res.status === 429) {
      lastErr = new Error(`CoinGecko 429 ${path} (rate limit)`);
      continue;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`CoinGecko ${res.status} ${path}: ${text.slice(0, 200)}`);
    }
    const data = await res.json();
    cache.set(url, { at: Date.now(), data });
    return data;
  }
  throw lastErr;
}

/** Live price + 24h change for coin ids, e.g. ['solana','bitcoin']. */
export async function getSimplePrices(ids, vs = 'usd') {
  if (!ids.length) return {};
  const q = new URLSearchParams({
    ids: ids.join(','),
    vs_currencies: vs,
    include_24hr_change: 'true',
    include_market_cap: 'true',
  });
  return getJson(`/simple/price?${q}`, { ttlMs: 60_000 });
}

/** Market rows (price, 24h change, market cap, volume) for coin ids. */
export async function getMarkets(ids, vs = 'usd') {
  if (!ids.length) return [];
  const q = new URLSearchParams({
    vs_currency: vs,
    ids: ids.join(','),
    price_change_percentage: '24h',
    per_page: String(Math.min(ids.length, 250)),
    page: '1',
  });
  return getJson(`/coins/markets?${q}`, { ttlMs: 120_000 });
}

/** Full coin record (market data, categories, links). */
export async function getCoin(id) {
  const q = new URLSearchParams({
    localization: 'false',
    tickers: 'false',
    market_data: 'true',
    community_data: 'false',
    developer_data: 'false',
    sparkline: 'false',
  });
  return getJson(`/coins/${encodeURIComponent(id)}?${q}`, { ttlMs: 300_000 });
}

/** Price history for the "why did it move" chart. Returns [[ts, price], ...]. */
export async function getMarketChart(id, days = 7, vs = 'usd') {
  const q = new URLSearchParams({ vs_currency: vs, days: String(days) });
  const data = await getJson(`/coins/${encodeURIComponent(id)}/market_chart?${q}`, {
    ttlMs: 300_000,
  });
  return data.prices || [];
}

/**
 * Identify a Solana token by mint address. Keyless market endpoint.
 * Returns the coin record (with .id, .symbol, .name, .market_data) or null
 * when CoinGecko does not know the mint — the watchdog reports that
 * honestly as an "unidentified token" instead of inventing a price.
 */
export async function getCoinByContract(mint) {
  try {
    return await getJson(`/coins/solana/contract/${mint}`, { ttlMs: 600_000 });
  } catch (err) {
    if (/CoinGecko 404/.test(err.message)) return null;
    throw err;
  }
}

/** Trending coins + trending Solana pools (trending needs no key on public). */
export async function getTrending() {
  return getJson('/search/trending', { ttlMs: 300_000 });
}

/** All categories with 24h market-cap change — context for "why did it move". */
export async function getCategories() {
  return getJson('/coins/categories?order=market_cap_desc', { ttlMs: 600_000 });
}

/** Global market totals (BTC dominance, total market cap, 24h change). */
export async function getGlobal() {
  return getJson('/global', { ttlMs: 300_000 });
}

// ---- Pro / Analyst-only onchain endpoints (need COINGECKO_API_KEY) ----

/** Onchain token price for a Solana mint. Throws a clear error without a key. */
export async function getOnchainTokenPrice(mint) {
  if (!hasApiKey()) {
    throw new Error('Onchain token price needs COINGECKO_API_KEY (Analyst/Pro).');
  }
  const q = new URLSearchParams({ include_24hr_price_change: 'true' });
  return getJson(`/onchain/simple/networks/solana/token_price/${mint}?${q}`, {
    ttlMs: 60_000,
  });
}

/** Trending pools on Solana. Pro-only. */
export async function getTrendingPools() {
  if (!hasApiKey()) {
    throw new Error('Trending pools need COINGECKO_API_KEY (Analyst/Pro).');
  }
  return getJson('/onchain/networks/solana/trending_pools', { ttlMs: 300_000 });
}

export function coinUrl(id) {
  return `https://www.coingecko.com/en/coins/${encodeURIComponent(id)}`;
}

export function categoryUrl(name) {
  return `https://www.coingecko.com/en/categories/${encodeURIComponent(
    String(name).toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  )}`;
}
