import type { Metadata } from "next";
import { Tutorial } from "@/components/tutorial/Tutorial";

export const metadata: Metadata = { title: "Learn", description: "Bite-size interactive lessons: volatility, prediction markets, FEAR30, the perp, crash cover and LP hedges." };

export default function TutorialPage() {
  return <Tutorial />;
}
