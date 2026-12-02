"use client";
import { useMemo } from "react";
import { motion } from "motion/react";

export type Grade = "S" | "A" | "B" | "C";
export const gradeTone: Record<Grade, string> = { S: "text-signal", A: "text-bone", B: "text-muted", C: "text-faint" };
export const gradeOf = (v: number, [s, a, b]: [number, number, number]): Grade => (v >= s ? "S" : v >= a ? "A" : v >= b ? "B" : "C");

export function Stat({ k, v, hi, pop }: { k: string; v: React.ReactNode; hi?: boolean; pop?: string | number }) {
  return (
    <div className="rounded-lg border border-graphite bg-panel px-3 py-2">
      <p className="font-mono text-[9.5px] uppercase tracking-[0.12em] text-faint">{k}</p>
      <motion.p key={pop} initial={pop !== undefined ? { scale: 1.25 } : false} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 500, damping: 18 }} className={`num mt-0.5 origin-left text-[17px] ${hi ? "text-signal" : "text-bone"}`}>
        {v}
      </motion.p>
    </div>
  );
}

export function BigBtn({ children, onClick, tone = "signal", disabled }: { children: React.ReactNode; onClick: () => void; tone?: "signal" | "alert"; disabled?: boolean }) {
  return (
    <motion.button
      whileTap={{ scale: 0.97 }}
      onClick={onClick}
      disabled={disabled}
      className={`w-full rounded-lg py-3 font-mono text-[12px] font-bold uppercase tracking-[0.14em] transition disabled:opacity-40 ${tone === "signal" ? "bg-signal text-ink shadow-[0_0_24px_rgba(198,244,50,0.25)] hover:brightness-110" : "border border-alert/60 text-alert hover:bg-alert/10"}`}
    >
      {children}
    </motion.button>
  );
}

/** A burst of particles from (x, y) inside a relative container. */
export function Burst({ x, y, color = "signal", n = 18, spread = 80 }: { x: number | string; y: number | string; color?: "signal" | "alert" | "bone"; n?: number; spread?: number }) {
  const parts = useMemo(
    () =>
      Array.from({ length: n }, (_, i) => {
        const a = (i / n) * Math.PI * 2 + ((i * 37) % 10) / 15;
        const d = spread * (0.5 + ((i * 53) % 50) / 100);
        return { dx: Math.cos(a) * d, dy: Math.sin(a) * d, s: 3 + (i % 3) * 2, r: (i * 47) % 360 };
      }),
    [n, spread],
  );
  const bg = { signal: "bg-signal", alert: "bg-alert", bone: "bg-bone" }[color];
  return (
    <span className="pointer-events-none absolute z-20" style={{ left: x, top: y }} aria-hidden="true">
      {parts.map((p, i) => (
        <motion.span
          key={i}
          className={`absolute rounded-[2px] ${i % 5 === 0 ? "bg-bone" : bg}`}
          style={{ width: p.s, height: p.s }}
          initial={{ x: 0, y: 0, opacity: 1, rotate: 0, scale: 1 }}
          animate={{ x: p.dx, y: p.dy, opacity: 0, rotate: p.r, scale: 0.4 }}
          transition={{ duration: 0.75, ease: "easeOut" }}
        />
      ))}
    </span>
  );
}

/** A number or word that floats up and fades, e.g. "+30" or "PERFECT". */
export function Float({ text, tone = "signal", x = "50%", y = "40%" }: { text: string; tone?: "signal" | "alert" | "bone"; x?: number | string; y?: number | string }) {
  const c = { signal: "text-signal", alert: "text-alert", bone: "text-bone" }[tone];
  return (
    <motion.span
      className={`num pointer-events-none absolute z-20 -translate-x-1/2 whitespace-nowrap text-[18px] font-bold drop-shadow-[0_2px_8px_rgba(0,0,0,0.8)] ${c}`}
      style={{ left: x, top: y }}
      initial={{ opacity: 0, y: 8, scale: 0.7 }}
      animate={{ opacity: [0, 1, 1, 0], y: -34, scale: [0.7, 1.15, 1, 1] }}
      transition={{ duration: 0.9, times: [0, 0.15, 0.7, 1] }}
      aria-hidden="true"
    >
      {text}
    </motion.span>
  );
}

/** End-of-round card: grade, score, extra stats, XP earned and a big Play again. */
export function Summary({ title, grade, score, scoreLabel = "Score", isBest, stats, xp, onAgain, verdict }: { title: string; grade: Grade; score: string; scoreLabel?: string; isBest: boolean; stats: [string, string][]; xp: number; onAgain: () => void; verdict: string }) {
  return (
    <motion.div initial={{ opacity: 0, scale: 0.94, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ type: "spring", stiffness: 260, damping: 22 }} className="relative flex h-full flex-col">
      <p className="text-center font-mono text-[10px] uppercase tracking-[0.18em] text-faint">{title}</p>
      <div className="mt-2 flex items-center justify-center gap-5">
        <motion.span initial={{ scale: 2.4, rotate: -12, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} transition={{ type: "spring", stiffness: 300, damping: 14, delay: 0.15 }} className={`font-mono text-[72px] font-black leading-none ${gradeTone[grade]} ${grade === "S" ? "drop-shadow-[0_0_24px_rgba(198,244,50,0.55)]" : ""}`}>
          {grade}
        </motion.span>
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-faint">{scoreLabel}</p>
          <p className="num text-[34px] leading-none text-bone">{score}</p>
          {isBest && (
            <motion.p initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.45 }} className="mt-1 font-mono text-[11px] font-bold uppercase tracking-wider text-signal">
              ★ New best!
            </motion.p>
          )}
        </div>
      </div>
      <p className="mt-3 text-center text-[13px] text-muted">{verdict}</p>
      <div className="mt-4 grid grid-cols-3 gap-2">
        {stats.map(([k, v]) => (
          <Stat key={k} k={k} v={v} />
        ))}
      </div>
      <motion.p initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }} className="num mt-4 text-center text-[14px] text-signal">
        +{xp} XP
      </motion.p>
      <div className="mt-auto pt-3">
        <BigBtn onClick={onAgain}>Play again</BigBtn>
      </div>
      {grade === "S" && <Burst x="50%" y={56} n={28} spread={140} />}
    </motion.div>
  );
}
