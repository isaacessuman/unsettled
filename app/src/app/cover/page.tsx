import type { Metadata } from "next";
import { CoverView } from "@/components/CoverView";

export const metadata: Metadata = { title: "Crash cover" };

export default function CoverPage() {
  return <CoverView />;
}
