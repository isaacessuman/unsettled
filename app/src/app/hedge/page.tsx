import type { Metadata } from "next";
import { HedgeFlow } from "@/components/HedgeFlow";

export const metadata: Metadata = { title: "Hedge my LP" };

export default function HedgePage() {
  return <HedgeFlow />;
}
