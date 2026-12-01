import type { Metadata } from "next";
import { TradeView } from "@/components/TradeView";

export const metadata: Metadata = { title: "Trade FEAR30" };

export default function TradePage() {
  return <TradeView />;
}
