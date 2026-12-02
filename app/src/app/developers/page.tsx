import type { Metadata } from "next";
import { Card } from "@/components/ui";
import { PageHero } from "@/components/PageHero";

export const metadata: Metadata = {
  title: "Developers",
  description: "Free, keyless API for FEAR30 (SOL implied volatility), SOL crash odds and the FEAR30 perp, plus an on-chain feed and Blinks.",
};

const ENDPOINTS = [
  {
    path: "/api/fear30",
    what: "The latest FEAR30 reading: SOL 30-day implied volatility from PREDICT pm-AMM ladders, the smoothed value, SOL price, freshness and how much money stands behind it.",
    sample: `{ "fear30": 86.06, "fear30Ema": 83.75, "solUsd": 73.85, "updatedAt": 1796176160,
  "ageSecs": 6, "stale": false, "depthUsd": 4136.05, "account": "E3Ei4b…" }`,
  },
  {
    path: "/api/fear30/history?hours=24",
    what: "FEAR30 over time (1 to 168 hours), rebuilt from the index account's on-chain logs. For charts, alerts and backtests.",
    sample: `{ "hours": 24, "points": [ { "t": 1796169037, "fear30": 80.58, "ema": 83.01, "solUsd": 73.32 }, … ] }`,
  },
  {
    path: "/api/ladders",
    what: "SOL crash odds: for every strike and date, the market's probability that SOL settles below it, the implied volatility behind that, and the pool size. Settled ladders include the Pyth price and winners.",
    sample: `{ "solUsd": 73.85, "ladders": [ { "id": 0, "expiresAt": 1797364881, "strikes": [
  { "strikeUsd": 58.92, "probBelow": 0.13239, "impliedVol": 96.25, "poolUsd": 137.88 }, … ] } ] }`,
  },
  {
    path: "/api/perp",
    what: "The FEAR30 perp: order book by price level, index, mark, funding per day, open interest and its cap, fees, margin and the insurance fund.",
    sample: `{ "index": 83.75, "mark": 83.75, "fundingPctPerDay": 0, "openInterest": 8932,
  "openInterestCap": 9877, "bids": [ { "price": 83.41, "contracts": 2275 }, … ], "asks": [ … ] }`,
  },
];

const Code = ({ children }: { children: string }) => (
  <pre className="num overflow-x-auto rounded-xl border border-graphite bg-ink/80 p-4 text-[12.5px] leading-relaxed text-bone/90">{children}</pre>
);

export default function DevelopersPage() {
  return (
    <div>
      <PageHero
        art="developers"
        eyebrow="Developers"
        title="Build on Solana's fear gauge."
        sub="Everything Unsettled knows is public: implied volatility, crash odds by strike and date, and the perp's book. Use it for dashboards, bots, risk models, research or your own protocol. Free, no key, no sign-up."
      >
        <div className="flex flex-wrap gap-2 text-[13px]">
          {["JSON over GET", "CORS open", "60 requests a minute per IP", "Refreshed every 5–60 s"].map((t) => (
            <span key={t} className="rounded-full border border-graphite bg-ink/50 px-3 py-1 text-muted backdrop-blur">{t}</span>
          ))}
        </div>
      </PageHero>
      <div className="mx-auto grid max-w-[1400px] gap-10 px-4 pt-12 sm:px-6 lg:grid-cols-[220px_minmax(0,1fr)]">
      <nav aria-label="On this page" className="hidden lg:block">
        <div className="sticky top-24 space-y-1 text-sm">
          <p className="eyebrow mb-3 !text-faint">On this page</p>
          {ENDPOINTS.map((e) => (
            <a key={e.path} href={`#${e.path.split("?")[0].replaceAll("/", "-").slice(1)}`} className="num block truncate py-1 text-muted hover:text-bone">{e.path.split("?")[0]}</a>
          ))}
          <a href="#feed" className="block py-1 text-muted hover:text-bone">On-chain feed</a>
          <a href="#blinks" className="block py-1 text-muted hover:text-bone">Blinks</a>
          <a href="#fair-use" className="block py-1 text-muted hover:text-bone">Fair use</a>
        </div>
      </nav>
      <div className="min-w-0 max-w-4xl">
      <Card title="HTTP API">
        <div className="space-y-6 p-4 sm:p-5">
          {ENDPOINTS.map((e) => (
            <div key={e.path} id={e.path.split("?")[0].replaceAll("/", "-").slice(1)} className="scroll-mt-24 space-y-2.5">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="rounded-md border border-signal/40 px-1.5 py-0.5 font-mono text-[11px] font-medium text-signal">GET</span>
                <a href={e.path} className="num text-[15px] text-bone underline decoration-graphite underline-offset-2 hover:text-signal">
                  {e.path}
                </a>
              </div>
              <p className="text-sm leading-relaxed text-muted">{e.what}</p>
              <Code>{e.sample}</Code>
            </div>
          ))}
          <Code>{`curl -s https://<this-site>/api/fear30 | jq .fear30Ema`}</Code>
        </div>
      </Card>

      <Card id="feed" title="On-chain feed, for Solana programs" className="mt-5 scroll-mt-24">
        <div className="space-y-3 p-4 text-sm leading-relaxed text-muted sm:p-5">
          <p>
            Programs shouldn&apos;t trust an HTTP API. Read the index account directly: free, no CPI. The helper checks the owner, the address and how fresh the
            reading is.
          </p>
          <Code>{`let fear = unsettled::feed::read_fear30(&ctx.accounts.fear_index, now, 1_800)?;
let max_ltv_bps = if fear.ema_bps > 12_000 { 5_000 } else { 7_000 };`}</Code>
          <a href="https://github.com/isaacessuman/unsettled/blob/main/docs/FEED.md" target="_blank" rel="noreferrer" className="inline-block text-signal hover:underline">
            Integration guide and byte layout →
          </a>
        </div>
      </Card>

      <Card id="blinks" title="Blinks: Crash cover anywhere" className="mt-5 scroll-mt-24">
        <div className="space-y-3 p-4 text-sm leading-relaxed text-muted sm:p-5">
          <p>
            Every Crash cover strike is a Solana Action. Share a <span className="num text-bone">/cover?market=…&amp;side=yes</span> link, or call the action
            directly from your app or bot, and users can buy cover from their wallet without visiting Unsettled.
          </p>
          <Code>{`GET  /api/actions/cover?market=<pm-AMM market>&side=yes|no   → title, live odds, buttons
POST /api/actions/cover?market=…&side=yes&amount=25  { "account": "<buyer>" }  → unsigned swap`}</Code>
        </div>
      </Card>

      <Card id="fair-use" title="Fair use" className="mt-5 scroll-mt-24">
        <ul className="list-disc space-y-1.5 p-4 pl-9 text-sm leading-relaxed text-muted sm:p-5 sm:pl-10">
          <li>Use it for anything, commercial included. A credit (&quot;data: Unsettled&quot;) is appreciated, not required.</li>
          <li>No guarantees on uptime or accuracy. For anything that moves money, read the chain yourself.</li>
          <li>Need more than 60 a minute? Cache on your side, or run the open-source app against your own RPC.</li>
        </ul>
      </Card>
      </div>
      </div>
    </div>
  );
}
