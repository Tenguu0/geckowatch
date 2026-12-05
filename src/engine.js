// GeckoWatch — policy engine.
//
// Pure functions: a snapshot goes in, alerts come out. No network, no
// guessing. Every alert carries the numbers that triggered it plus the
// source of each number, so the brief can cite them instead of asserting.

export const DEFAULT_POLICIES = {
  /** Alert when a holding is down this much (or more) in 24h. */
  dropPct: -10,
  /** Alert when a holding is up this much (or more) in 24h. */
  spikePct: 15,
  /** Alert when one holding is more than this share of the portfolio. */
  concentrationPct: 50,
  /** Ignore dust below this USD value when judging concentration. */
  minUsdValue: 0.5,
  /** Alert when the whole portfolio moved this much in 24h. */
  portfolioMovePct: 10,
};

/**
 * Snapshot shape (built by src/agent.js):
 * {
 *   wallet, generatedAt, solBalance, solPriceUsd, solChange24h,
 *   tokens: [{ mint, symbol, name, coinId, amount, usdPrice, usdValue,
 *              change24h, marketCap, identified }],
 *   totalUsd, totalChange24h
 * }
 */
export function evaluateSnapshot(snapshot, prevSnapshot, policies = {}) {
  const p = { ...DEFAULT_POLICIES, ...policies };
  const alerts = [];
  const push = (alert) => alerts.push({ ...alert, at: snapshot.generatedAt });

  const total = snapshot.totalUsd || 0;

  // Unidentified tokens are grouped into ONE alert (they are dust the
  // watchdog cannot price). They stay listed by mint and excluded from
  // the total — reported once, not once per token.
  const unknown = snapshot.tokens.filter((t) => !t.identified || t.usdPrice == null);
  if (unknown.length) {
    const shown = unknown
      .slice(0, 5)
      .map((t) => `${t.mint.slice(0, 4)}…${t.mint.slice(-4)} (${t.amount} units)`)
      .join(', ');
    const extra = unknown.length > 5 ? ` and ${unknown.length - 5} more` : '';
    push({
      type: 'UNKNOWN_TOKEN',
      severity: 'info',
      token: null,
      title: `${unknown.length} unidentified token${unknown.length === 1 ? '' : 's'} in wallet`,
      message:
        `CoinGecko has no price for ${shown}${extra}, so their value is ` +
        `excluded from the total instead of guessed.`,
      value: { count: unknown.length, mints: unknown.map((t) => t.mint) },
      sources: [{ label: 'Solana account', url: snapshot.explorerUrl }],
    });
  }

  for (const t of snapshot.tokens) {
    if (!t.identified || t.usdPrice == null) continue;
    if (typeof t.change24h === 'number') {
      if (t.change24h <= p.dropPct) {
        push({
          type: 'DROP',
          severity: t.change24h <= -20 ? 'high' : 'medium',
          token: t.symbol,
          title: `${t.symbol} down ${t.change24h.toFixed(1)}% in 24h`,
          message:
            `${t.symbol} fell ${Math.abs(t.change24h).toFixed(1)}% in the last 24h ` +
            `to $${fmtUsd(t.usdPrice)}. Holding: ${fmtNum(t.amount)} ${t.symbol} ` +
            `($${fmtUsd(t.usdValue)}).`,
          value: { change24h: t.change24h, usdPrice: t.usdPrice, usdValue: t.usdValue },
          sources: [{ label: `CoinGecko — ${t.name}`, url: t.coinUrl }],
        });
      } else if (t.change24h >= p.spikePct) {
        push({
          type: 'SPIKE',
          severity: 'medium',
          token: t.symbol,
          title: `${t.symbol} up ${t.change24h.toFixed(1)}% in 24h`,
          message:
            `${t.symbol} rose ${t.change24h.toFixed(1)}% in the last 24h ` +
            `to $${fmtUsd(t.usdPrice)}. Holding: ${fmtNum(t.amount)} ${t.symbol} ` +
            `($${fmtUsd(t.usdValue)}).`,
          value: { change24h: t.change24h, usdPrice: t.usdPrice, usdValue: t.usdValue },
          sources: [{ label: `CoinGecko — ${t.name}`, url: t.coinUrl }],
        });
      }
    }
    if (total > 0 && t.usdValue >= p.minUsdValue) {
      const share = (t.usdValue / total) * 100;
      if (share >= p.concentrationPct) {
        push({
          type: 'CONCENTRATION',
          severity: share >= 80 ? 'high' : 'medium',
          token: t.symbol,
          title: `${t.symbol} is ${share.toFixed(1)}% of the portfolio`,
          message:
            `${t.symbol} ($${fmtUsd(t.usdValue)}) is ${share.toFixed(1)}% of the ` +
            `total $${fmtUsd(total)}. A single-token portfolio moves with one asset.`,
          value: { sharePct: share, usdValue: t.usdValue, totalUsd: total },
          sources: [{ label: `CoinGecko — ${t.name}`, url: t.coinUrl }],
        });
      }
    }
  }

  if (typeof snapshot.totalChange24h === 'number' && total > 0) {
    if (Math.abs(snapshot.totalChange24h) >= p.portfolioMovePct) {
      const dir = snapshot.totalChange24h < 0 ? 'down' : 'up';
      push({
        type: 'PORTFOLIO_MOVE',
        severity: 'high',
        token: null,
        title: `Portfolio ${dir} ${Math.abs(snapshot.totalChange24h).toFixed(1)}% in 24h`,
        message:
          `Total value $${fmtUsd(total)}, ${dir} ` +
          `${Math.abs(snapshot.totalChange24h).toFixed(1)}% in the last 24h.`,
        value: { change24h: snapshot.totalChange24h, totalUsd: total },
        sources: snapshot.tokens
          .filter((t) => t.identified && t.coinUrl)
          .slice(0, 3)
          .map((t) => ({ label: `CoinGecko — ${t.name}`, url: t.coinUrl })),
      });
    }
  }

  // New-alert detection vs the previous cycle: only alerts whose
  // (type + token) were not already active count as "new" for the feed.
  const prevKeys = new Set((prevSnapshot?.alerts ?? []).map((a) => `${a.type}:${a.token}`));
  for (const a of alerts) a.isNew = !prevKeys.has(`${a.type}:${a.token}`);

  return alerts;
}

export function fmtUsd(n) {
  if (n == null || Number.isNaN(n)) return '—';
  if (n >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (n >= 1) return n.toFixed(2);
  return n.toFixed(4);
}

export function fmtNum(n) {
  if (n == null || Number.isNaN(n)) return '—';
  return n.toLocaleString('en-US', { maximumFractionDigits: 4 });
}
