import Image from "next/image";
import type { ReactNode } from "react";

/**
 * Editorial page opener: full-bleed key art under a huge headline.
 * `side` puts the art's subject on the right (text left) or left (text right).
 */
export function PageHero({
  art,
  eyebrow,
  title,
  sub,
  children,
  aside,
  side = "right",
  flip = false,
  size = "md",
}: {
  art: string;
  eyebrow?: ReactNode;
  title: ReactNode;
  sub?: ReactNode;
  children?: ReactNode;
  aside?: ReactNode;
  side?: "left" | "right";
  flip?: boolean;
  size?: "md" | "lg";
}) {
  const textRight = side === "left";
  return (
    <section className="relative isolate overflow-hidden border-b border-graphite/60">
      <Image
        src={`/art/${art}.jpg`}
        alt=""
        fill
        priority
        sizes="100vw"
        className={`-z-20 object-cover ${flip ? "-scale-x-100" : ""} ${size === "lg" ? "opacity-90" : "opacity-75"}`}
        style={{ objectPosition: textRight ? "left center" : "right center" }}
      />
      {/* Read the text against the art, then fade into the page. */}
      <div className={`absolute inset-0 -z-10 ${textRight ? "bg-gradient-to-l" : "bg-gradient-to-r"} from-ink via-ink/75 to-ink/0`} />
      <div className="absolute inset-x-0 bottom-0 -z-10 h-40 bg-gradient-to-t from-ink to-transparent" />
      <div className="absolute inset-x-0 top-0 -z-10 h-24 bg-gradient-to-b from-ink/70 to-transparent" />
      <div
        className={`mx-auto grid max-w-[1400px] items-end gap-10 px-4 sm:px-6 ${size === "lg" ? "pb-16 pt-20 lg:pb-24 lg:pt-28" : "pb-12 pt-16 lg:pb-16 lg:pt-24"} ${aside ? "lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]" : ""}`}
      >
        <div className={`max-w-3xl ${textRight && !aside ? "lg:col-start-1 lg:ml-auto lg:text-right" : ""}`}>
          {eyebrow && <p className="eyebrow">{eyebrow}</p>}
          <h1 className={`display mt-4 text-[48px] sm:text-[72px] ${size === "lg" ? "lg:text-[104px]" : "lg:text-[92px]"}`}>{title}</h1>
          {sub && <div className={`lede mt-6 max-w-xl ${textRight && !aside ? "lg:ml-auto" : ""}`}>{sub}</div>}
          {children && <div className="mt-8">{children}</div>}
        </div>
        {aside && <div className="min-w-0">{aside}</div>}
      </div>
    </section>
  );
}

/** Large section heading used under heroes. */
export function SectionHead({ eyebrow, title, sub, className = "" }: { eyebrow?: ReactNode; title: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className={`max-w-3xl ${className}`}>
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <h2 className="display mt-3 text-[36px] sm:text-[52px]">{title}</h2>
      {sub && <p className="lede mt-4 max-w-2xl">{sub}</p>}
    </div>
  );
}
