import type { Metadata } from "next";
import { IndexView } from "@/components/IndexView";

export const metadata: Metadata = { title: "How FEAR30 works" };

export default function IndexPage() {
  return <IndexView />;
}
