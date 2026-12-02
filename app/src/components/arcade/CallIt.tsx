"use client";
// Call it: will the live FEAR30 reading be higher or lower in 60 seconds? Resolved on the real
// on-chain index. Streaks multiply XP; double down to stake twice the XP on a call.
import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useMarket } from "@/lib/store";
import { useArcade } from "./meta";
import { BigBtn, Burst, Float, Stat } from "./ui";

const ROUND = 60;
const LABELS = ["", "", "Hot hand", "On a roll", "Unstoppable", "Oracle"];

export function CallIt() {
  const { snap, history } = useMarket();
  const { profile, award, unlock, finish, patch, sfx, shake } = useArcade();
  const raw = snap?.index ? snap.index.fear30Bps / 100 : null;
  const [dd, setDd] = useState(false);
  const [round, setRound] = useState<{ side: "up" | "down"; entry: number; at: number; dd: boolean } | null>(null);
  const [result, setResult] = useState<{ win: boolean | null; entry: number; exit: number; xp: number; n: number } | null>(null);
  const [streak, setStreak] = useState(0);
  const [now, setNow] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);
  const left = round && now ? Math.max(0, ROUND - (now - round.at) / 1000) : ROUND;
  const mult = 1 + 0.5 * Math.min(streak, 4);

  // Tick in the last five seconds.
  const tickSec = round ? Math.ceil(left) : 0;
  useEffect(() => {
    if (round && tickSec > 0 && tickSec <= 5) sfx("tick");
  }, [tickSec, round, sfx]);

  useEffect(() => {
    if (!round || left > 0 || raw === null) return;
    const id = window.setTimeout(() => {
      const win = raw === round.entry ? null : raw > round.entry === (round.side === "up");
      const s = win === null ? streak : win ? streak + 1 : 0;
      const xp = win === null ? 5 : win ? Math.round(20 * (1 + 0.5 * Math.min(streak, 4)) * (round.dd ? 2 : 1)) : round.dd ? 0 : 3;
      setResult({ win, entry: round.entry, exit: raw, xp, n: Date.now() });
      setRound(null);
      setStreak(s);
      award(xp);
      if (win !== null) patch((p) => ({ ...p, callPlays: p.callPlays + 1, callWins: p.callWins + (win ? 1 : 0) }));
      finish("call", s);
      if (win) {
        sfx(s >= 2 ? "combo" : "good", Math.min(s, 4));
        if (s >= 3) unlock("call3");
        if (round.dd) unlock("calldd");
      } else if (win === false) {
        sfx("bad");
        shake(round.dd ? 1.4 : 0.8);
      }
    }, 0);
    return () => window.clearTimeout(id);
  }, [left, round, raw, streak, award, patch, finish, sfx, shake, unlock]);

  const pts = useMemo(() => history.slice(-48).map((p) => p.fear30 / 100), [history]);
  const lo = Math.min(...pts, round?.entry ?? Infinity), hi = Math.max(...pts, round?.entry ?? -Infinity);
  const y = (v: number) => (hi === lo ? 50 : 88 - ((v - lo) / (hi - lo)) * 76);
  const path = pts.map((v, i) => `${i ? "L" : "M"}${(i / Math.max(1, pts.length - 1)) * 300},${y(v)}`).join(" ");
  const area = pts.length ? `${path} L300,100 L0,100 Z` : "";
  const acc = profile.callPlays ? Math.round((profile.callWins / profile.callPlays) * 100) : null;
  const delta = round && raw !== null ? raw - round.entry : 0;
  const winning = round ? (delta === 0 ? null : delta > 0 === (round.side === "up")) : null;

  const call = (side: "up" | "down") => {
    if (raw === null) return;
    sfx("tap");
    setResult(null);
    setRound({ side, entry: raw, at: Date.now(), dd });
  };

  return (
    <div className="relative flex h-full flex-col">
      <div className={`relative mt-1 overflow-hidden rounded-lg border bg-panel p-3 transition-colors ${winning === true ? "border-signal/60" : winning === false ? "border-alert/50" : "border-graphite"}`}>
        <div className="flex items-baseline justify-between">
          <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-faint">
            <span className="size-1.5 animate-pulse rounded-full bg-signal" /> FEAR30 raw · on-chain
          </span>
          <motion.span key={raw ?? 0} initial={{ y: -6, opacity: 0.4 }} animate={{ y: 0, opacity: 1 }} className="num text-[24px] text-bone">
            {raw?.toFixed(2) ?? "—"}
          </motion.span>
        </div>
        <svg viewBox="0 0 300 100" preserveAspectRatio="none" className="mt-1 h-20 w-full" aria-hidden="true">
          <defs>
            <linearGradient id="callfill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#C6F432" stopOpacity="0.22" />
              <stop offset="1" stopColor="#C6F432" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={area} fill="url(#callfill)" />
          {round && <line x1="0" x2="300" y1={y(round.entry)} y2={y(round.entry)} stroke="#F2F0EA" strokeOpacity="0.4" strokeDasharray="4 4" />}
          <path d={path} fill="none" stroke="#C6F432" strokeWidth="1.8" vectorEffect="non-scaling-stroke" />
        </svg>
        {round && (
          <div className="absolute bottom-2 left-3 right-3 flex justify-between">
            <span className="num text-[10px] text-faint">entry {round.entry.toFixed(2)}</span>
            <motion.span key={delta.toFixed(2)} initial={{ scale: 1.4 }} animate={{ scale: 1 }} className={`num text-[12px] font-bold ${winning === null ? "text-muted" : winning ? "text-signal" : "text-alert"}`}>
              {delta > 0 ? "+" : delta < 0 ? "−" : "±"}
              {Math.abs(delta).toFixed(2)} {winning === null ? "" : winning ? "winning" : "losing"}
            </motion.span>
          </div>
        )}
      </div>

      <div className="relative mt-3 flex flex-1 flex-col items-center justify-center">
        {round ? (
          <div className="flex flex-col items-center">
            <div className="relative size-28">
              <svg viewBox="0 0 100 100" className="size-28 -rotate-90" aria-hidden="true">
                <circle cx="50" cy="50" r="44" fill="none" stroke="#2A2B31" strokeWidth="6" />
                <circle cx="50" cy="50" r="44" fill="none" stroke={round.side === "up" ? "#C6F432" : "#FF4D4D"} strokeWidth="6" strokeLinecap="round" strokeDasharray={2 * Math.PI * 44} strokeDashoffset={2 * Math.PI * 44 * (1 - left / ROUND)} />
              </svg>
              <div className="absolute inset-0 grid place-items-center text-center">
                <div>
                  <motion.p key={Math.ceil(left)} initial={left <= 5 ? { scale: 1.5 } : false} animate={{ scale: 1 }} className={`num text-[28px] leading-none ${left <= 5 ? "text-signal" : "text-bone"}`}>
                    {Math.ceil(left)}
                  </motion.p>
                  <p className="mt-1 font-mono text-[9.5px] uppercase tracking-wider text-faint">seconds</p>
                </div>
              </div>
            </div>
            <p className="mt-3 text-[13px] text-muted">
              You called <span className={round.side === "up" ? "text-signal" : "text-alert"}>{round.side === "up" ? "▲ higher" : "▼ lower"}</span>
              {round.dd && <span className="ml-2 rounded bg-signal/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-signal">2× XP</span>}
            </p>
          </div>
        ) : (
          <>
            <AnimatePresence mode="wait">
              {result && (
                <motion.div key={result.n} initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: "spring", stiffness: 380, damping: 20 }} className="mb-3 text-center">
                  <p className={`font-mono text-[20px] font-black uppercase tracking-[0.06em] ${result.win === null ? "text-muted" : result.win ? "text-signal" : "text-alert"}`}>
                    {result.win === null ? "Push" : result.win ? (LABELS[Math.min(streak, 5)] || "Called it!") : "Missed"}
                  </p>
                  <p className="num mt-0.5 text-[11px] text-faint">
                    {result.entry.toFixed(2)} → {result.exit.toFixed(2)} · +{result.xp} XP
                  </p>
                </motion.div>
              )}
            </AnimatePresence>
            <p className="mb-2 text-center text-[13px] text-muted">Higher or lower in 60 seconds?</p>
            <button
              onClick={() => {
                setDd((d) => !d);
                sfx("tick");
              }}
              aria-pressed={dd}
              className={`mb-3 flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-[10.5px] uppercase tracking-wider transition ${dd ? "border-signal bg-signal/15 text-signal" : "border-graphite text-faint hover:text-muted"}`}
            >
              <span className={`relative h-3.5 w-6 rounded-full transition ${dd ? "bg-signal" : "bg-graphite"}`}>
                <span className={`absolute top-0.5 size-2.5 rounded-full bg-ink transition-all ${dd ? "left-3" : "left-0.5"}`} />
              </span>
              Double down · 2× XP, no consolation
            </button>
            <div className="grid w-full grid-cols-2 gap-2">
              <BigBtn disabled={raw === null} onClick={() => call("up")}>
                ▲ Higher
              </BigBtn>
              <BigBtn tone="alert" disabled={raw === null} onClick={() => call("down")}>
                ▼ Lower
              </BigBtn>
            </div>
          </>
        )}
        {result?.win && <Burst key={`b${result.n}`} x="50%" y={20} n={14 + streak * 4} spread={60 + streak * 15} />}
        {result && result.xp > 0 && <Float key={`f${result.n}`} text={`+${result.xp} XP`} x="50%" y={-6} tone={result.win ? "signal" : "bone"} />}
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2">
        <Stat k="Streak" v={mult > 1 ? `${streak} · ${mult}×` : streak} hi={streak > 0} pop={streak} />
        <Stat k="Best streak" v={profile.best.call} />
        <Stat k="Accuracy" v={acc === null ? "—" : `${acc}%`} />
      </div>
    </div>
  );
}
