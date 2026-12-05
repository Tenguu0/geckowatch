// GeckoWatch — Solana JSON-RPC client (read-only, no key, no signing).
//
// The watchdog NEVER moves funds and never asks for a private key: it only
// reads public onchain data (SOL balance + SPL token accounts) for an
// address the user pastes in. Default endpoint is the public mainnet RPC;
// override with SOLANA_RPC_URL.

const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const LAMPORTS_PER_SOL = 1_000_000_000;

export function rpcUrl() {
  return process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
}

let rpcId = 1;

async function rpc(method, params) {
  const res = await fetch(rpcUrl(), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method, params }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Solana RPC ${res.status} on ${method}`);
  const body = await res.json();
  if (body.error) throw new Error(`Solana RPC ${method}: ${body.error.message}`);
  return body.result;
}

/** SOL balance of an address, in SOL. */
export async function getSolBalance(address) {
  const result = await rpc('getBalance', [address]);
  return (result?.value ?? 0) / LAMPORTS_PER_SOL;
}

/**
 * SPL token accounts of an address (parsed). Returns holdings with
 * mint, uiAmount and decimals — amounts come straight from the chain.
 * Zero-balance accounts are dropped.
 */
export async function getTokenAccounts(address) {
  const result = await rpc('getTokenAccountsByOwner', [
    address,
    { programId: TOKEN_PROGRAM_ID },
    { encoding: 'jsonParsed' },
  ]);
  const accounts = result?.value ?? [];
  const holdings = [];
  for (const acc of accounts) {
    const info = acc?.account?.data?.parsed?.info;
    const amount = info?.tokenAmount;
    if (!info || !amount) continue;
    const uiAmount = Number(amount.uiAmount);
    if (!uiAmount || uiAmount <= 0) continue;
    holdings.push({
      mint: info.mint,
      amount: uiAmount,
      decimals: Number(amount.decimals ?? 0),
      rawAmount: amount.amount,
    });
  }
  return holdings;
}

/** Explorer links used as citations in briefs and alerts. */
export function solscanAccountUrl(address) {
  return `https://solscan.io/account/${address}`;
}

export function explorerAccountUrl(address) {
  return `https://explorer.solana.com/address/${address}`;
}
