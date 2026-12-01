import Link from "next/link";
import { Mark } from "@/components/Logo";

export default function NotFound() {
  return (
    <div className="paper grid min-h-[70vh] place-items-center px-4">
      <div className="text-center">
        <Mark className="mx-auto size-16 text-signal" draw />
        <p className="num mt-6 text-sm text-faint">404</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Nothing registered here.</h1>
        <p className="mt-2 text-muted">The needle didn&apos;t move. This page doesn&apos;t exist.</p>
        <div className="mt-6 flex justify-center gap-3">
          <Link href="/" className="rounded-xl border border-graphite px-4 py-2.5 text-sm font-semibold hover:bg-raise">Home</Link>
          <Link href="/hedge" className="rounded-xl bg-signal px-4 py-2.5 text-sm font-semibold text-ink hover:brightness-110">Hedge my LP</Link>
        </div>
      </div>
    </div>
  );
}
