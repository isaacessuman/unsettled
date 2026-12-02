"use client";
import NumberFlow from "@number-flow/react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Tooltip } from "./Tooltip";

export function Card({ children, className = "", title, right, id }: { children: ReactNode; className?: string; title?: ReactNode; right?: ReactNode; id?: string }) {
  return (
    <section id={id} className={`rounded-2xl border border-graphite/80 bg-panel/90 shadow-[inset_0_1px_0_rgb(242_240_234/0.04)] ${className}`}>
      {title && (
        <div className="flex items-center justify-between border-b border-graphite/80 px-5 py-3.5">
          <h2 className="text-sm font-medium text-bone">{title}</h2>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

/** Animated number. `value` already in display units. */
export function Num({ value, dp = 2, prefix, suffix, className = "" }: { value: number | null | undefined; dp?: number; prefix?: string; suffix?: string; className?: string }) {
  if (value === null || value === undefined || !Number.isFinite(value)) return <span className={`num ${className}`}>—</span>;
  return (
    <NumberFlow
      value={value}
      prefix={prefix}
      suffix={suffix}
      className={`num ${className}`}
      format={{ minimumFractionDigits: dp, maximumFractionDigits: dp }}
      willChange
    />
  );
}

export function Usd({ micro, usd, dp = 2, className = "", signed = false }: { micro?: number | null; usd?: number | null; dp?: number; className?: string; signed?: boolean }) {
  const v = usd ?? (micro === null || micro === undefined ? null : micro / 1e6);
  if (v === null || v === undefined || !Number.isFinite(v)) return <span className={`num ${className}`}>—</span>;
  return (
    <NumberFlow
      value={v}
      className={`num ${className}`}
      format={{ style: "currency", currency: "USD", minimumFractionDigits: dp, maximumFractionDigits: dp, signDisplay: signed ? "exceptZero" : "auto" }}
      willChange
    />
  );
}

export function Stat({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1 text-[11px] uppercase tracking-[0.08em] text-faint">
        {label}
        {hint && <Tooltip text={hint} />}
      </div>
      <div className="mt-1 truncate text-[15px] text-bone">{children}</div>
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, options, size = "md" }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; tone?: "signal" | "alert" }[]; size?: "sm" | "md" }) {
  return (
    <div className="flex rounded-xl border border-graphite bg-ink p-1" role="radiogroup">
      {options.map((o) => {
        const active = o.value === value;
        const tone = o.tone === "alert" ? "bg-alert text-ink" : o.tone === "signal" ? "bg-signal text-ink" : "bg-raise text-bone";
        return (
          <button
            key={o.value}
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={`flex-1 rounded-lg font-medium transition ${size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-2 text-sm"} ${active ? tone : "text-muted hover:text-bone"}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Button({ tone = "signal", className = "", children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "signal" | "alert" | "ghost" | "bone" }) {
  const tones = {
    signal: "bg-signal text-ink hover:brightness-110 disabled:bg-graphite disabled:text-faint",
    alert: "bg-alert text-ink hover:brightness-110 disabled:bg-graphite disabled:text-faint",
    bone: "bg-bone text-ink hover:bg-white disabled:bg-graphite disabled:text-faint",
    ghost: "border border-graphite text-bone hover:border-bone/30 hover:bg-raise disabled:text-faint",
  };
  return (
    <button {...rest} className={`rounded-xl px-4 py-3 text-sm font-semibold transition active:scale-[0.99] disabled:cursor-not-allowed ${tones[tone]} ${className}`}>
      {children}
    </button>
  );
}

export function Field({ label, suffix, right, ...rest }: React.InputHTMLAttributes<HTMLInputElement> & { label: string; suffix?: string; right?: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center justify-between text-xs text-muted">
        {label}
        {right}
      </span>
      <span className="flex items-center rounded-xl border border-graphite bg-ink px-3 focus-within:border-bone/40">
        <input suppressHydrationWarning {...rest} className="num w-full bg-transparent py-2.5 text-[15px] text-bone outline-none placeholder:text-faint" />
        {suffix && <span className="ml-2 shrink-0 text-xs text-muted">{suffix}</span>}
      </span>
    </label>
  );
}

export function Row({ k, v, tone, hint }: { k: ReactNode; v: ReactNode; tone?: "muted" | "signal" | "alert"; hint?: string }) {
  const c = tone === "signal" ? "text-signal" : tone === "alert" ? "text-alert" : tone === "muted" ? "text-muted" : "text-bone";
  return (
    <div className="flex items-center justify-between py-1 text-[13px]">
      <span className="flex items-center gap-1 text-muted">
        {k}
        {hint && <Tooltip text={hint} />}
      </span>
      <span className={`num ${c}`}>{v}</span>
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-lg bg-raise ${className}`} />;
}
