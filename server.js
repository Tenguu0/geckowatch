// GeckoWatch — HTTP server + dashboard (zero dependencies, Node >= 20).
//
//   GET  /            dashboard
//   GET  /api/state  latest snapshot + alerts + brief + run info
//   GET  /api/alerts alert history (newest first)
//   GET  /api/briefs list of saved briefs
//   POST /api/watch  { wallet } — watch a new wallet, runs a cycle now
//   POST /api/run    — run a cycle now for the current wallet
//
// The agent loop runs on a schedule (CYCLE_MINUTES, default 15) with no
// human in the loop. The dashboard is the window into what it did.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { listBriefs, loadAlertHistory, loadState, runCycle } from './src/agent.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

// --- minimal .env loader (no dependency) ---
for (const line of await fs.readFile(path.join(__dirname, '.env'), 'utf8').catch(() => '')) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}

const PORT = Number(process.env.PORT || 3000);
const CYCLE_MINUTES = Number(process.env.CYCLE_MINUTES || 15);
let wallet = process.env.WATCH_WALLET || '';
let running = false;
let nextRunAt = null;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
};

async function cycle(reason) {
  if (!wallet || running) return null;
  running = true;
  try {
    console.log(`[geckowatch] cycle (${reason}) for ${wallet.slice(0, 4)}…${wallet.slice(-4)}`);
    const state = await runCycle(wallet);
    console.log(
      `[geckowatch] done: total $${(state.snapshot.totalUsd || 0).toFixed(2)}, ` +
        `${state.alerts.length} alerts (${state.newAlerts.length} new)`,
    );
    return state;
  } catch (err) {
    console.error(`[geckowatch] cycle failed: ${err.message}`);
    return null;
  } finally {
    running = false;
    nextRunAt = new Date(Date.now() + CYCLE_MINUTES * 60_000).toISOString();
  }
}

function scheduleLoop() {
  setInterval(() => void cycle('scheduled'), CYCLE_MINUTES * 60_000);
  nextRunAt = new Date(Date.now() + CYCLE_MINUTES * 60_000).toISOString();
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);

    if (req.method === 'GET' && url.pathname === '/api/state') {
      const state = await loadState();
      return sendJson(res, 200, {
        wallet,
        running,
        nextRunAt,
        cycleMinutes: CYCLE_MINUTES,
        state,
      });
    }
    if (req.method === 'GET' && url.pathname === '/api/alerts') {
      const alerts = await loadAlertHistory();
      return sendJson(res, 200, { alerts: alerts.slice().reverse().slice(0, 100) });
    }
    if (req.method === 'GET' && url.pathname === '/api/briefs') {
      return sendJson(res, 200, { briefs: await listBriefs() });
    }
    if (req.method === 'POST' && url.pathname === '/api/watch') {
      const body = await readBody(req);
      const next = String(body.wallet || '').trim();
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(next)) {
        return sendJson(res, 400, { error: 'Not a valid Solana address.' });
      }
      wallet = next;
      const state = await cycle('manual watch');
      return sendJson(res, 200, { ok: true, wallet, state });
    }
    if (req.method === 'POST' && url.pathname === '/api/run') {
      if (!wallet) return sendJson(res, 400, { error: 'No wallet set yet.' });
      const state = await cycle('manual run');
      return sendJson(res, 200, { ok: true, wallet, state });
    }

    // Static files (dashboard).
    const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\//, '');
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: 'forbidden' });
    const data = await fs.readFile(file).catch(() => null);
    if (data == null) return sendJson(res, 404, { error: 'not found' });
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    return res.end(data);
  } catch (err) {
    console.error(err);
    return sendJson(res, 500, { error: err.message });
  }
});

server.listen(PORT, async () => {
  console.log(`[geckowatch] dashboard at http://localhost:${PORT}`);
  // Resume watching the wallet from the last saved state, if any.
  if (!wallet) {
    const prev = await loadState().catch(() => null);
    if (prev?.wallet) wallet = prev.wallet;
  }
  console.log(`[geckowatch] cycle every ${CYCLE_MINUTES} min; wallet: ${wallet || '(none yet — paste one in the dashboard)'}`);
  if (wallet) void cycle('startup');
  scheduleLoop();
});
