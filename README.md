# 🐸 GeckoWatch — Autonomous Solana Wallet Watchdog

> Built for **Long Tail: a CoinGecko API Hackathon on Solana** (Superteam Earn) — **AI Agents track**.
> Submission deadline: 15 Dec 2026, 23:59 UTC. Results: 22 Dec 2026.

GeckoWatch is an **autonomous agent that watches a Solana wallet on its own** — no
prompts, no babysitting. Paste any Solana address (read-only, no private key, no
funds ever move) and set your alert policies. The agent then runs on a schedule,
reads public onchain balances, prices every holding with CoinGecko market data,
detects what matters, and writes a plain-language brief where **every number is
traceable to its source**.

## What it does

- **Watches on its own** — a cycle every 15 minutes (configurable): SOL balance +
  SPL token accounts from Solana JSON-RPC, priced live via CoinGecko.
- **Acts on its own** — the policy engine flags what crosses your thresholds and
  the agent writes alerts + a daily-style brief without being asked.
- **Explains moves** — "Why did it move?" compares each big mover with its
  CoinGecko category and with SOL, and says honestly when the comparison is
  unavailable. Broad-based vs token-specific, with the numbers cited.
- **Never guesses** — a token CoinGecko cannot price is reported as
  *unidentified* and excluded from the total, never priced by invention.
- **Dashboard** — portfolio value, holdings table, alert feed, latest brief with
  sources. Optional Telegram alerts (bot token in `.env`).

## Demo

Demo video (102 s, 1280×720, no audio): [`docs/demo.mp4`](docs/demo.mp4) —
title → SOL −14.9% in 24h → live dashboard → alerts + "why did it move" brief
→ a real agent cycle in the terminal → how it works. A public
YouTube/Loom link is added here at submit time.

Screenshots:

![Dashboard — portfolio and alerts](docs/screenshot-dashboard.png)
![Brief — why did it move](docs/screenshot-brief.png)

Try it (no keys needed):

```bash
git clone https://github.com/Tenguu0/geckowatch.git
cd geckowatch
node server.js
# open http://localhost:3000 and paste any Solana wallet address
```

## How CoinGecko API is used

CoinGecko API is the core data layer — the product cannot work without it:

| Use | Endpoint | Key needed? |
| --- | --- | --- |
| Live prices + 24h change | `GET /simple/price` | No (public) |
| Holdings pricing + market cap | `GET /coins/solana/contract/{mint}` | No (public) |
| "Why did it move" peer comparison | `GET /coins/categories` | No (public) |
| Whole-market context | `GET /global` | No (public) |
| Price history | `GET /coins/{id}/market_chart` | No (public) |
| Onchain token price (upgrade path) | `GET /onchain/simple/networks/solana/token_price/{mint}` | Yes — Analyst/Pro |
| Trending Solana pools (upgrade path) | `GET /onchain/networks/solana/trending_pools` | Yes — Analyst/Pro |

The watchdog runs end-to-end with **no API key** on the public endpoints. If
`COINGECKO_API_KEY` is set (e.g. the free hackathon Analyst key), the onchain
endpoints unlock for deeper token data. Every screen showing CoinGecko data
carries the attribution **"Data by CoinGecko API"**, and every brief lists its
sources as links.

## How Solana is used

- **Onchain data (read-only):** `getBalance` + `getTokenAccountsByOwner` via
  Solana JSON-RPC (public mainnet RPC by default, override with
  `SOLANA_RPC_URL`). Balances and decimals come straight from the chain.
- **No signing, no transactions:** the agent never asks for a private key,
  never connects a wallet, and never moves funds. Watching is read-only by
  design — a judge can run it against any public address with zero setup.
- **Explorer citations:** every brief links the watched address on
  explorer.solana.com so any number can be checked onchain.

## Setup

Requirements: Node.js ≥ 20. No dependencies to install — zero-dependency,
standard library only.

```bash
git clone https://github.com/Tenguu0/geckowatch.git
cd geckowatch
cp .env.example .env   # optional — everything works with no keys
node server.js         # dashboard at http://localhost:3000
```

Configuration (all optional, see `.env.example`):

| Variable | Default | What it does |
| --- | --- | --- |
| `COINGECKO_API_KEY` | — (public API) | Unlocks onchain endpoints + higher limits |
| `SOLANA_RPC_URL` | `https://api.mainnet-beta.solana.com` | Solana RPC endpoint |
| `WATCH_WALLET` | — | Wallet watched from startup |
| `CYCLE_MINUTES` | `15` | Agent cycle interval |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` | — | Also push alerts to Telegram |
| `PORT` | `3000` | Dashboard port |

API (for the dashboard and for scripts):

- `GET /api/state` — latest snapshot, alerts, brief, run info
- `GET /api/alerts` — alert history (newest first)
- `GET /api/briefs` — saved briefs
- `POST /api/watch { wallet }` — watch a wallet (runs a cycle now)
- `POST /api/run` — run a cycle now

## Tests

```bash
npm test            # 8 unit tests: policy engine + brief writer (no network)
node scripts/smoke.mjs [WALLET]   # one live cycle against a real wallet
```

## Why this, why now

On 5 Dec 2026 SOL fell ~14% in 24h. Holders of a single volatile asset need a
watcher that notices, explains, and alerts — before the next move, not after.
GeckoWatch is that watcher, built during the Long Tail hackathon (1–15 Dec 2026)
from scratch; it has no prior code and no prior project.

## License

MIT — see [LICENSE](LICENSE).
