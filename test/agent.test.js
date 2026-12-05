// GeckoWatch unit tests — pure logic, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSnapshot } from '../src/engine.js';
import { buildBrief, explainMove } from '../src/brief.js';

const snap = (over = {}) => ({
  wallet: 'DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK',
  generatedAt: '2026-12-05T15:30:00.000Z',
  solBalance: 10,
  solPriceUsd: 55.31,
  solChange24h: -14.0,
  tokens: [
    {
      mint: 'So11111111111111111111111111111111111111112',
      symbol: 'SOL',
      name: 'Solana',
      coinId: 'solana',
      amount: 10,
      usdPrice: 55.31,
      usdValue: 553.1,
      change24h: -14.0,
      marketCap: 30_000_000_000,
      identified: true,
      coinUrl: 'https://www.coingecko.com/en/coins/solana',
      category: 'Layer 1 (L1)',
    },
    {
      mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      symbol: 'USDC',
      name: 'USD Coin',
      coinId: 'usd-coin',
      amount: 100,
      usdPrice: 1.0,
      usdValue: 100,
      change24h: 0.01,
      marketCap: 70_000_000_000,
      identified: true,
      coinUrl: 'https://www.coingecko.com/en/coins/usd-coin',
      category: 'Stablecoins',
    },
  ],
  totalUsd: 653.1,
  totalChange24h: -11.9,
  explorerUrl: 'https://explorer.solana.com/address/DYw8jCTfwHNRJhhmFcbXvVDTqWMEVFBX6ZKUmG5CNSKK',
  ...over,
});

test('DROP alert fires when a holding falls past the threshold', () => {
  const alerts = evaluateSnapshot(snap(), null);
  const drop = alerts.find((a) => a.type === 'DROP');
  assert.ok(drop, 'expected a DROP alert for SOL -14%');
  assert.equal(drop.token, 'SOL');
  assert.equal(drop.severity, 'medium');
  assert.ok(drop.message.includes('-14.0%') || drop.message.includes('14.0%'));
  assert.ok(drop.sources[0].url.includes('coingecko.com'));
});

test('CONCENTRATION alert fires when one holding dominates', () => {
  const alerts = evaluateSnapshot(snap(), null);
  const conc = alerts.find((a) => a.type === 'CONCENTRATION');
  assert.ok(conc, 'expected a CONCENTRATION alert: SOL is ~85% of $653');
  assert.ok(conc.value.sharePct > 50);
});

test('PORTFOLIO_MOVE alert fires on a big total move', () => {
  const alerts = evaluateSnapshot(snap(), null);
  assert.ok(alerts.find((a) => a.type === 'PORTFOLIO_MOVE'));
});

test('UNKNOWN_TOKEN is reported, never priced by guessing', () => {
  const s = snap({
    tokens: [
      {
        mint: '11111111111111111111111111111111',
        symbol: '1111',
        name: 'Unidentified token',
        coinId: null,
        amount: 5,
        usdPrice: null,
        usdValue: 0,
        change24h: null,
        marketCap: null,
        identified: false,
        coinUrl: null,
        category: null,
      },
    ],
    totalUsd: 0,
    totalChange24h: null,
  });
  const alerts = evaluateSnapshot(s, null);
  const unk = alerts.find((a) => a.type === 'UNKNOWN_TOKEN');
  assert.ok(unk);
  assert.match(unk.message, /excluded from the total/);
});

test('no alerts when nothing crosses a threshold', () => {
  const s = snap({
    tokens: [
      {
        mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        symbol: 'USDC',
        name: 'USD Coin',
        coinId: 'usd-coin',
        amount: 50,
        usdPrice: 1,
        usdValue: 50,
        change24h: 0.01,
        marketCap: 1,
        identified: true,
        coinUrl: 'https://www.coingecko.com/en/coins/usd-coin',
        category: 'Stablecoins',
      },
      {
        mint: 'So11111111111111111111111111111111111111112',
        symbol: 'SOL',
        name: 'Solana',
        coinId: 'solana',
        amount: 1,
        usdPrice: 55.31,
        usdValue: 55.31,
        change24h: -2,
        marketCap: 1,
        identified: true,
        coinUrl: 'https://www.coingecko.com/en/coins/solana',
        category: 'Layer 1 (L1)',
      },
      {
        mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
        symbol: 'BONK',
        name: 'Bonk',
        coinId: 'bonk',
        amount: 3_000_000,
        usdPrice: 0.00001,
        usdValue: 30,
        change24h: 1.5,
        marketCap: 1,
        identified: true,
        coinUrl: 'https://www.coingecko.com/en/coins/bonk',
        category: 'Meme',
      },
    ],
    totalUsd: 135.31,
    totalChange24h: -0.5,
  });
  assert.deepEqual(evaluateSnapshot(s, null), []);
});

test('brief cites every number source and explains the move', () => {
  const alerts = evaluateSnapshot(snap(), null);
  const brief = buildBrief(snap(), alerts, {
    solChange24h: -14.0,
    categories: [{ name: 'Layer 1 (L1)', market_cap_change_24h: -12.5 }],
    globalChange24h: -8.2,
  });
  assert.match(brief.summary, /\$653/);
  assert.ok(brief.citations.some((c) => c.url.includes('coingecko.com/en/coins/solana')));
  assert.ok(brief.citations.some((c) => c.url.includes('explorer.solana.com')));
  const why = brief.sections.find((s) => s.heading.startsWith('Why did SOL'));
  assert.ok(why, 'expected a why-did-it-move section');
  assert.match(why.text, /broad-based/);
});

test('explainMove says token-specific when the token diverges from its category', () => {
  const text = explainMove(
    { symbol: 'BONK', coinId: 'bonk', change24h: 42, usdPrice: 0.00001, marketCap: 1, category: 'Meme' },
    { categories: [{ name: 'Meme', market_cap_change_24h: 1.5 }], solChange24h: -14 },
  );
  assert.match(text, /token-specific/);
});

test('explainMove admits it when no category data exists', () => {
  const text = explainMove(
    { symbol: 'XYZ', coinId: 'xyz', change24h: -11, usdPrice: 2, marketCap: 1, category: null },
    { categories: [] },
  );
  assert.match(text, /cannot be checked against its peers/);
});
