// GeckoWatch — brief writer.
//
// Turns a snapshot + alerts into a plain-language brief where EVERY number
// is traceable: each section lists its sources (CoinGecko coin/category
// pages, Solana explorer). Nothing is invented — when data is missing the
// brief says so.
//
// The "why did it move" explainer compares the token's 24h move with its
// category's move and with SOL's move, from real fetched data:
//   - token moves WITH its category  -> broad-based move, not token-specific
//   - token moves AGAINST / far beyond its category -> token-specific
//   - no category data -> the brief says the comparison is unavailable.

import { fmtNum, fmtUsd } from './engine.js';

/**
 * context: {
 *   solChange24h, categories: [{id,name,market_cap_change_24h}],
 *   trending: [coin ids], globalChange24h
 * }
 */
export function buildBrief(snapshot, alerts, context = {}) {
  const at = new Date(snapshot.generatedAt).toISOString();
  const sections = [];
  const citations = [];

  const cite = (label, url) => {
    if (!url) return;
    if (!citations.some((c) => c.url === url)) citations.push({ label, url });
  };
  for (const t of snapshot.tokens) if (t.coinUrl) cite(`CoinGecko — ${t.name}`, t.coinUrl);
  cite('Solana account', snapshot.explorerUrl);

  const total = snapshot.totalUsd || 0;
  const priced = snapshot.tokens.filter((t) => t.identified && t.usdPrice != null);
  const unpriced = snapshot.tokens.filter((t) => !t.identified || t.usdPrice == null);

  // --- Summary ---
  const topHolding = [...priced].sort((a, b) => b.usdValue - a.usdValue)[0];
  const summaryParts = [
    `Wallet ${shortAddr(snapshot.wallet)} holds $${fmtUsd(total)} across ${priced.length} priced token${priced.length === 1 ? '' : 's'}` +
      (snapshot.solBalance ? ` (including ${fmtNum(snapshot.solBalance)} SOL)` : '') +
      `, as of ${at.replace('T', ' ').slice(0, 16)} UTC.`,
  ];
  if (topHolding) {
    summaryParts.push(
      `Largest holding: ${topHolding.symbol} at $${fmtUsd(topHolding.usdValue)} ` +
        `(${total > 0 ? ((topHolding.usdValue / total) * 100).toFixed(1) : '0'}% of the total).`,
    );
  }
  if (unpriced.length) {
    summaryParts.push(
      `${unpriced.length} token${unpriced.length === 1 ? '' : 's'} could not be priced ` +
        `and are excluded from the total — see the alerts.`,
    );
  }
  if (typeof snapshot.totalChange24h === 'number') {
    summaryParts.push(
      `Portfolio 24h change: ${snapshot.totalChange24h >= 0 ? '+' : ''}${snapshot.totalChange24h.toFixed(1)}%.`,
    );
  }
  sections.push({ heading: 'Summary', text: summaryParts.join(' ') });

  // --- Alerts ---
  if (alerts.length) {
    const lines = alerts.map(
      (a) => `• [${a.severity.toUpperCase()}] ${a.title} — ${a.message}`,
    );
    sections.push({ heading: `Alerts (${alerts.length})`, text: lines.join('\n') });
  } else {
    sections.push({
      heading: 'Alerts (0)',
      text: 'No policy threshold was crossed this cycle. The watchdog keeps watching.',
    });
  }

  // --- Why did it move? (biggest absolute 24h mover among priced holdings) ---
  const mover = [...priced]
    .filter((t) => typeof t.change24h === 'number')
    .sort((a, b) => Math.abs(b.change24h) - Math.abs(a.change24h))[0];
  if (mover) {
    sections.push({ heading: `Why did ${mover.symbol} move?`, text: explainMove(mover, context) });
    if (mover.category) cite(`CoinGecko — ${mover.category} category`, mover.categoryUrl);
  }

  // --- Holdings table (text form for the brief file) ---
  const rows = priced
    .sort((a, b) => b.usdValue - a.usdValue)
    .map(
      (t) =>
        `${t.symbol} — ${fmtNum(t.amount)} × $${fmtUsd(t.usdPrice)} = $${fmtUsd(t.usdValue)} ` +
        `(${typeof t.change24h === 'number' ? `${t.change24h >= 0 ? '+' : ''}${t.change24h.toFixed(1)}% 24h` : '24h n/a'})`,
    );
  sections.push({ heading: 'Holdings', text: rows.join('\n') || 'No priced holdings.' });

  return {
    title: `GeckoWatch brief — ${shortAddr(snapshot.wallet)} — ${at.slice(0, 10)} ${at.slice(11, 16)} UTC`,
    generatedAt: snapshot.generatedAt,
    wallet: snapshot.wallet,
    totalUsd: total,
    summary: summaryParts.join(' '),
    sections,
    citations,
    alertCount: alerts.length,
  };
}

export function explainMove(token, context = {}) {
  const change = token.change24h;
  const dir = change < 0 ? 'fell' : 'rose';
  const parts = [
    `${token.symbol} ${dir} ${Math.abs(change).toFixed(1)}% in the last 24h to $${fmtUsd(token.usdPrice)}` +
      (token.marketCap ? ` (market cap $${fmtUsd(token.marketCap)})` : '') + '.',
  ];
  const catChange = findCategoryChange(token, context.categories);
  const solChange = context.solChange24h;
  if (catChange != null && token.category) {
    const sameDir = Math.sign(catChange) === Math.sign(change);
    const gap = Math.abs(change - catChange);
    if (sameDir && gap < Math.abs(change) * 0.5) {
      parts.push(
        `This looks broad-based: the ${token.category} category moved ` +
          `${catChange >= 0 ? '+' : ''}${catChange.toFixed(1)}% over the same 24h, ` +
          `in the same direction.`,
      );
    } else {
      parts.push(
        `This looks token-specific: the ${token.category} category moved only ` +
          `${catChange >= 0 ? '+' : ''}${catChange.toFixed(1)}% over the same 24h, ` +
          `while ${token.symbol} moved ${change >= 0 ? '+' : ''}${change.toFixed(1)}%.`,
      );
    }
  } else {
    parts.push('No category comparison is available for this token, so this cannot be checked against its peers.');
  }
  if (typeof solChange === 'number' && token.coinId !== 'solana') {
    parts.push(
      `For reference, SOL itself moved ${solChange >= 0 ? '+' : ''}${solChange.toFixed(1)}% in the same 24h.`,
    );
  }
  if (typeof context.globalChange24h === 'number') {
    parts.push(
      `The whole crypto market moved ${context.globalChange24h >= 0 ? '+' : ''}${context.globalChange24h.toFixed(1)}% in 24h (CoinGecko global data).`,
    );
  }
  parts.push('Figures are from CoinGecko market data; see the citations.');
  return parts.join(' ');
}

function findCategoryChange(token, categories) {
  if (!token.category || !Array.isArray(categories)) return null;
  const row = categories.find(
    (c) => c.name && c.name.toLowerCase() === String(token.category).toLowerCase(),
  );
  const v = row?.market_cap_change_24h;
  return typeof v === 'number' ? v : null;
}

export function shortAddr(addr) {
  if (!addr || addr.length < 12) return addr || '';
  return `${addr.slice(0, 4)}…${addr.slice(-4)}`;
}
