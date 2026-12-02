import { Mark } from "./Logo";

export function Footer() {
  return (
    <footer className="border-t border-graphite/70">
      <div className="mx-auto flex max-w-[1400px] flex-col gap-3 px-4 py-6 text-xs text-faint sm:flex-row sm:items-center sm:px-6">
        <span className="flex items-center gap-2">
          <Mark className="size-4 text-faint" /> Unsettled is experimental software built for the Solana Perps &amp; Prediction Markets hackathon. Not financial advice.
        </span>
        <span className="sm:ml-auto">
          <a href="/developers" className="text-muted hover:text-bone">Developers &amp; API</a> · Index from <span className="text-muted">PREDICT pm-AMM</span> · Settled by <span className="text-muted">Pyth</span> · Fully on-chain
        </span>
      </div>
    </footer>
  );
}
