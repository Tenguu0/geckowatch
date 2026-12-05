/* GeckoWatch dashboard — no build step, no framework. */
const $ = (id) => document.getElementById(id);
const fmtUsd = (n) => {
  if (n == null || Number.isNaN(n)) return '—';
  if (n >= 1000) return '$' + n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (n >= 1) return '$' + n.toFixed(2);
  return '$' + n.toFixed(4);
};
const fmtNum = (n) => (n == null ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: 4 }));
const shortAddr = (a) => (a && a.length > 12 ? a.slice(0, 4) + '…' + a.slice(-4) : a || '');

async function fetchState() {
  const res = await fetch('/api/state');
  return res.json();
}

function render(data) {
  const { wallet, running, nextRunAt, cycleMinutes, state } = data;
  if (wallet) $('wallet-input').value = wallet;
  const status = [];
  if (running) status.push('agent cycle running…');
  if (state?.updatedAt) status.push('last cycle ' + state.updatedAt.replace('T', ' ').slice(0, 16) + ' UTC');
  if (nextRunAt) status.push('next cycle ' + nextRunAt.replace('T', ' ').slice(0, 16) + ' UTC');
  status.push('cycle every ' + cycleMinutes + ' min');
  if (state?.snapshot?.apiKeyMode) status.push('CoinGecko mode: ' + state.snapshot.apiKeyMode);
  if (!wallet) status.push('no wallet watched yet');
  $('status-line').textContent = status.join(' · ');

  if (!state) {
    $('summary-card').hidden = true;
    $('alerts-card').hidden = true;
    $('brief-card').hidden = true;
    return;
  }
  const snap = state.snapshot;
  $('summary-card').hidden = false;
  $('total-usd').textContent = fmtUsd(snap.totalUsd);
  const ch = snap.totalChange24h;
  $('total-change').textContent =
    typeof ch === 'number'
      ? `24h: ${ch >= 0 ? '+' : ''}${ch.toFixed(1)}%`
      : '24h change: n/a';
  $('total-change').className = typeof ch === 'number' ? (ch < 0 ? 'down' : 'up') : '';
  $('snapshot-meta').textContent =
    `Wallet ${shortAddr(snap.wallet)} · SOL balance ${fmtNum(snap.solBalance)} · ` +
    `snapshot ${snap.generatedAt.replace('T', ' ').slice(0, 16)} UTC · ` +
    `explorer: ${snap.explorerUrl}`;

  const tbody = document.querySelector('#holdings-table tbody');
  tbody.innerHTML = '';
  const rows = [...snap.tokens].sort((a, b) => (b.usdValue || 0) - (a.usdValue || 0));
  for (const t of rows) {
    const tr = document.createElement('tr');
    const displaySymbol = t.symbol || (t.mint.slice(0, 4) + '…' + t.mint.slice(-4));
    const name = t.coinUrl
      ? `<a href="${t.coinUrl}" target="_blank" rel="noopener">${displaySymbol}</a>`
      : displaySymbol;
    const change =
      typeof t.change24h === 'number'
        ? `<span class="${t.change24h < 0 ? 'down' : 'up'}">${t.change24h >= 0 ? '+' : ''}${t.change24h.toFixed(1)}%</span>`
        : '—';
    // Unpriced tokens show "—", not $0.00: their value is unknown, not zero.
    const priceCell = t.identified ? fmtUsd(t.usdPrice) : '—';
    const valueCell = t.identified ? fmtUsd(t.usdValue) : '—';
    tr.innerHTML =
      `<td>${name}<br><span class="muted">${t.name || ''}${t.identified ? '' : ' (unpriced)'}</span></td>` +
      `<td>${fmtNum(t.amount)}</td><td>${priceCell}</td><td>${change}</td>` +
      `<td>${valueCell}</td>`;
    tbody.appendChild(tr);
  }
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="muted">No token holdings found for this wallet.</td></tr>';
  }

  $('alerts-card').hidden = false;
  const list = $('alerts-list');
  list.innerHTML = '';
  if (!state.alerts.length) {
    list.innerHTML = '<li class="muted">No alerts — no policy threshold crossed this cycle.</li>';
  }
  for (const a of state.alerts) {
    const li = document.createElement('li');
    li.innerHTML =
      `<span class="badge ${a.severity}">${a.severity.toUpperCase()}</span> ` +
      `<strong>${a.title}</strong>${a.isNew ? ' <span class="badge new">NEW</span>' : ''}<br>` +
      `<span class="muted">${a.message}</span>`;
    list.appendChild(li);
  }

  $('brief-card').hidden = false;
  $('brief-title').textContent = state.brief.title;
  const body = $('brief-body');
  body.innerHTML = '';
  for (const s of state.brief.sections) {
    const h = document.createElement('h3');
    h.textContent = s.heading;
    const p = document.createElement('p');
    p.style.whiteSpace = 'pre-line';
    p.textContent = s.text;
    body.appendChild(h);
    body.appendChild(p);
  }
  const src = $('brief-sources');
  src.innerHTML = '';
  for (const c of state.brief.citations) {
    const li = document.createElement('li');
    li.innerHTML = `<a href="${c.url}" target="_blank" rel="noopener">${c.label}</a>`;
    src.appendChild(li);
  }
}

async function refresh() {
  try {
    render(await fetchState());
  } catch (err) {
    $('status-line').textContent = 'Could not reach the server: ' + err.message;
  }
}

$('watch-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const wallet = $('wallet-input').value.trim();
  if (!wallet) return;
  $('status-line').textContent = 'Running a cycle for ' + shortAddr(wallet) + '…';
  const res = await fetch('/api/watch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ wallet }),
  });
  const data = await res.json();
  if (!res.ok) {
    $('status-line').textContent = 'Error: ' + (data.error || res.status);
    return;
  }
  await refresh();
});

$('run-btn').addEventListener('click', async () => {
  $('status-line').textContent = 'Running a cycle…';
  const res = await fetch('/api/run', { method: 'POST' });
  const data = await res.json();
  if (!res.ok) $('status-line').textContent = 'Error: ' + (data.error || res.status);
  await refresh();
});

refresh();
setInterval(refresh, 30000);
