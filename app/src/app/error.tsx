"use client";
import { Button } from "@/components/ui";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="grid min-h-[60vh] place-items-center px-4">
      <div className="max-w-md text-center">
        <h1 className="text-2xl font-semibold tracking-tight">Something went sideways.</h1>
        <p className="mt-2 text-sm text-muted">{error.message || "An unexpected error occurred."}</p>
        <Button tone="bone" className="mt-6" onClick={reset}>Try again</Button>
      </div>
    </div>
  );
}
