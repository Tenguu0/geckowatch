// GeckoWatch live smoke test — runs ONE real agent cycle against a wallet
// and prints the snapshot + alerts + brief. Needs network. Usage:
//   node scripts/smoke.mjs [WALLET_ADDRESS]
//
// Default wallet: a public address used only as a live-data demo target.
// The agent is read-only; it never signs anything.
import { runCycle } from '../src/agent.js';

const wallet = process.argv[2] || '46nrtdtrWyuGRcHHi1gVPphxosjtKJEvFUwEh5QTnomA';

const state = await runCycle(wallet);
console.log(JSON.stringify({
  wallet: state.wallet,
  totalUsd: state.snapshot.totalUsd,
  totalChange24h: state.snapshot.totalChange24h,
  tokens: state.snapshot.tokens.map((t) => ({
    symbol: t.symbol, amount: t.amount, usdPrice: t.usdPrice,
    usdValue: t.usdValue, change24h: t.change24h, identified: t.identified,
  })),
  alerts: state.alerts.map((a) => ({ type: a.type, severity: a.severity, title: a.title })),
  briefTitle: state.brief.title,
  briefSections: state.brief.sections.map((s) => s.heading),
  citations: state.brief.citations.length,
}, null, 2));
