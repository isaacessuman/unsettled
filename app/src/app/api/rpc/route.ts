import { connection as dynamicRequest } from "next/server";

/**
 * Same-origin JSON-RPC relay for the browser. The upstream URL (with its key)
 * stays server-side in PROXY_RPC_URL; only the methods the app uses are passed
 * through, and confirmed transactions are cached because they never change.
 */
const UPSTREAM = process.env.PROXY_RPC_URL;
const ALLOWED = new Set([
  "getAccountInfo",
  "getMultipleAccounts",
  "getBalance",
  "getTokenAccountBalance",
  "getTokenAccountsByOwner",
  "getTokenSupply",
  "getLatestBlockhash",
  "isBlockhashValid",
  "getFeeForMessage",
  "getMinimumBalanceForRentExemption",
  "getRecentPrioritizationFees",
  "getSignaturesForAddress",
  "getSignatureStatuses",
  "getTransaction",
  "getSlot",
  "getBlockHeight",
  "getEpochInfo",
  "getGenesisHash",
  "getHealth",
  "getVersion",
  "sendTransaction",
  "simulateTransaction",
]);
const MAX_BATCH = 60;
const MAX_BODY = 256 * 1024;

type Req = { jsonrpc: "2.0"; id: unknown; method: string; params?: unknown[] };
const txCache = new Map<string, unknown>();
const cacheKey = (r: Req) => (r.method === "getTransaction" ? JSON.stringify(r.params) : null);

function remember(key: string, value: unknown) {
  if (txCache.size > 5000) txCache.delete(txCache.keys().next().value as string);
  txCache.set(key, value);
}

const err = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });

export async function POST(req: Request) {
  await dynamicRequest();
  if (!UPSTREAM) return Response.json(err(null, -32000, "RPC relay not configured"), { status: 503 });
  const text = await req.text();
  if (text.length > MAX_BODY) return Response.json(err(null, -32600, "request too large"), { status: 413 });
  let body: Req | Req[];
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json(err(null, -32700, "parse error"), { status: 400 });
  }
  const batch = Array.isArray(body);
  const reqs = batch ? (body as Req[]) : [body as Req];
  if (!reqs.length || reqs.length > MAX_BATCH) return Response.json(err(null, -32600, "bad batch size"), { status: 400 });

  const out: unknown[] = new Array(reqs.length);
  const forward: { i: number; r: Req }[] = [];
  reqs.forEach((r, i) => {
    if (!r || typeof r.method !== "string" || !ALLOWED.has(r.method)) {
      out[i] = err(r?.id ?? null, -32601, "method not allowed");
      return;
    }
    const k = cacheKey(r);
    if (k && txCache.has(k)) out[i] = { jsonrpc: "2.0", id: r.id, result: txCache.get(k) };
    else forward.push({ i, r });
  });

  if (forward.length) {
    const payload = forward.map((f) => f.r);
    const res = await fetch(UPSTREAM, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload.length === 1 && !batch ? payload[0] : payload),
    }).catch(() => null);
    if (!res) return Response.json(err(null, -32000, "upstream unreachable"), { status: 502 });
    const data = await res.json().catch(() => null);
    const list: any[] = Array.isArray(data) ? data : data ? [data] : [];
    const byId = new Map(list.map((d) => [JSON.stringify(d?.id), d]));
    forward.forEach(({ i, r }) => {
      const d = byId.get(JSON.stringify(r.id)) ?? err(r.id, -32000, `upstream ${res.status}`);
      out[i] = d;
      const k = cacheKey(r);
      if (k && d && "result" in d && d.result) remember(k, d.result);
    });
  }

  return Response.json(batch ? out : out[0], { headers: { "cache-control": "no-store" } });
}
