"use client";
// Vol math: a blitz of quick questions built on the real product maths. 30 seconds on the clock,
// +2 s per right answer, three lives, and a combo multiplier that catches fire.
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useMarket } from "@/lib/store";
import { useArcade } from "./meta";
import { BigBtn, Burst, Float, gradeOf, Stat, Summary, type Grade } from "./ui";

type Q = { q: string; options: string[]; answer: number; why: string };

/** One contract = $0.01 per FEAR30 point; initial margin 33.34% ≈ ⅓ (3×); cover pays $1 per contract. */
function makeQuestion(live: number | null): Q {
  const kind = Math.floor(Math.random() * 5);
  const f = live && Math.random() < 0.5 ? Math.round(live) : [40, 60, 80, 100, 120][Math.floor(Math.random() * 5)];
  const mk = (right: string, wrong: string[], why: string, q: string): Q => {
    const opts = [right, ...wrong].sort(() => Math.random() - 0.5);
    return { q, options: opts, answer: opts.indexOf(right), why };
  };
  const pct = (x: number) => `±${x.toFixed(1)}%`;
  const usd = (x: number) => `$${Math.round(x).toLocaleString()}`;
  if (kind === 0) {
    const d = f / Math.sqrt(365);
    return mk(pct(d), [pct(d * 2.6), pct(d / 3), pct(f / 30)], `Daily move ≈ FEAR30 ÷ √365 ≈ ${f} ÷ 19.1`, `FEAR30 is ${f}. SOL's expected 1-day move?`);
  }
  if (kind === 1) {
    const d = f * Math.sqrt(30 / 365);
    return mk(pct(d), [pct(d / 2.5), pct(f), pct(d * 1.9)], `30-day move ≈ FEAR30 × √(30/365) ≈ ${f} × 0.29`, `FEAR30 is ${f}. Expected 30-day move?`);
  }
  if (kind === 2) {
    const n = [500, 1000, 2000, 5000][Math.floor(Math.random() * 4)];
    const pts = [2, 5, 10][Math.floor(Math.random() * 3)];
    const pnl = n * pts * 0.01;
    return mk(usd(pnl), [usd(pnl * 10), usd(pnl / 10), usd(pnl * 2)], `$0.01 per contract per point: ${n.toLocaleString()} × ${pts} × $0.01`, `Long ${n.toLocaleString()} contracts. FEAR30 +${pts} points. Profit?`);
  }
  if (kind === 3) {
    const n = [1000, 2000, 3000][Math.floor(Math.random() * 3)];
    const notional = n * f * 0.01;
    const m = notional / 3;
    return mk(usd(m), [usd(notional), usd(m / 3), usd(m * 2)], `Notional ${usd(notional)}; initial margin is ⅓ of it (3× max)`, `Margin to open ${n.toLocaleString()} contracts at FEAR30 ${f}?`);
  }
  const p = [0.1, 0.2, 0.25, 0.4, 0.5][Math.floor(Math.random() * 5)];
  const amt = [10, 20, 50][Math.floor(Math.random() * 3)];
  const pay = amt / p;
  return mk(usd(pay), [usd(amt * (1 + p)), usd(amt), usd(pay * p * 2)], `$1 per cover contract: ${usd(amt)} ÷ $${p.toFixed(2)} = ${Math.round(pay)} contracts`, `Cover at $${p.toFixed(2)}/contract. You pay ${usd(amt)}. Payout if right?`);
}

const START = 30;
const LIVES = 3;

export function VolMath() {
  const { snap } = useMarket();
  const { award, unlock, finish, sfx, shake, profile } = useArcade();
  const live = snap?.index ? snap.index.emaBps / 100 : null;
  const [phase, setPhase] = useState<"idle" | "run" | "done">("idle");
  const [q, setQ] = useState<Q | null>(null);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [maxCombo, setMaxCombo] = useState(0);
  const [right, setRight] = useState(0);
  const [lives, setLives] = useState(LIVES);
  const [picked, setPicked] = useState<number | null>(null);
  const [deadline, setDeadline] = useState(0);
  const [now, setNow] = useState(0);
  const [fx, setFx] = useState<{ n: number; text: string; good: boolean } | null>(null);
  const [end, setEnd] = useState<{ grade: Grade; best: boolean; xp: number; why: string } | null>(null);

  useEffect(() => {
    if (phase !== "run") return;
    const id = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(id);
  }, [phase]);
  const left = phase === "run" && now ? Math.max(0, (deadline - now) / 1000) : START;

  const ended = useRef(true);
  const over = (why: string) => {
    if (ended.current) return;
    ended.current = true;
    const grade = gradeOf(score, [320, 190, 90]);
    const xp = Math.round(score / 4) + right * 2;
    const best = finish("math", score);
    award(xp);
    if (score >= 200) unlock("math200");
    setEnd({ grade, best, xp, why });
    setPhase("done");
  };

  useEffect(() => {
    if (phase !== "run" || left > 0) return;
    const id = window.setTimeout(() => over("Time's up"), 0);
    return () => window.clearTimeout(id);
  });

  const start = () => {
    setScore(0);
    setCombo(0);
    setMaxCombo(0);
    setRight(0);
    setLives(LIVES);
    setPicked(null);
    setFx(null);
    setEnd(null);
    setQ(makeQuestion(live));
    setDeadline(Date.now() + START * 1000);
    setNow(Date.now());
    ended.current = false;
    setPhase("run");
    sfx("tap");
  };

  const mult = Math.min(5, 1 + Math.floor(combo / 3));
  const answer = (i: number) => {
    if (!q || picked !== null || phase !== "run") return;
    setPicked(i);
    const ok = i === q.answer;
    if (ok) {
      const c = combo + 1;
      const m = Math.min(5, 1 + Math.floor(c / 3));
      const pts = 10 * m;
      setCombo(c);
      setMaxCombo((x) => Math.max(x, c));
      setRight((r) => r + 1);
      setScore((s) => s + pts);
      setDeadline((d) => d + 2000);
      setFx({ n: Date.now(), text: `+${pts}  +2s`, good: true });
      sfx(c % 3 === 0 ? "combo" : "good", Math.min(4, Math.floor(c / 3)));
      if (c >= 10) unlock("fire");
    } else {
      setCombo(0);
      setLives((l) => l - 1);
      setFx({ n: Date.now(), text: "−1 life", good: false });
      sfx("bad");
      shake(0.8);
    }
    window.setTimeout(
      () => {
        setPicked(null);
        if (!ok && lives - 1 <= 0) over("Out of lives");
        else setQ(makeQuestion(live));
      },
      ok ? 380 : 1500,
    );
  };

  useEffect(() => {
    if (phase !== "run") return;
    const onKey = (e: KeyboardEvent) => {
      const n = Number(e.key);
      if (n >= 1 && n <= 4) answer(n - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (phase === "done" && end) {
    return (
      <Summary
        title={`Vol math · ${end.why.toLowerCase()}`}
        grade={end.grade}
        score={score.toLocaleString()}
        isBest={end.best}
        xp={end.xp}
        onAgain={start}
        verdict={end.grade === "S" ? "Quant desk material." : end.grade === "A" ? "Strong. Keep the combo alive longer." : "Every right answer buys 2 more seconds."}
        stats={[
          ["Right", String(right)],
          ["Max combo", `${maxCombo}×`],
          ["Best", String(Math.max(profile.best.math, score))],
        ]}
      />
    );
  }

  const fire = combo >= 6;
  return (
    <div className="relative flex h-full flex-col">
      <div className="mt-1 flex items-center gap-3">
        <div className="flex gap-1" aria-label={`${lives} lives`}>
          {Array.from({ length: LIVES }, (_, i) => (
            <motion.span key={i} animate={{ scale: i < lives ? 1 : 0.6, opacity: i < lives ? 1 : 0.25 }} className="text-[13px] text-alert">
              ♥
            </motion.span>
          ))}
        </div>
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-graphite">
          <div className={`h-full rounded-full transition-[width] duration-100 ease-linear ${left < 6 ? "bg-alert" : "bg-signal"}`} style={{ width: `${Math.min(100, (left / START) * 100)}%` }} />
        </div>
        <span className={`num w-11 text-right text-[12px] ${left < 6 ? "text-alert" : "text-muted"}`}>{left.toFixed(1)}s</span>
      </div>
      <div className="relative mt-3 flex flex-1 flex-col">
        {phase === "run" && q ? (
          <>
            <motion.p key={q.q} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} className="min-h-[46px] text-[15px] font-medium leading-snug text-bone">
              {q.q}
            </motion.p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {q.options.map((o, i) => {
                const state = picked === null ? "" : i === q.answer ? "border-signal bg-signal/15 text-signal" : i === picked ? "border-alert bg-alert/10 text-alert" : "opacity-35";
                return (
                  <motion.button whileTap={{ scale: 0.96 }} key={o + i} onClick={() => answer(i)} className={`num flex items-center gap-2 rounded-lg border border-graphite bg-panel px-3 py-3.5 text-left text-[14px] text-bone transition hover:border-bone/30 ${state}`}>
                    <span className="font-mono text-[10px] text-faint">{i + 1}</span>
                    {o}
                  </motion.button>
                );
              })}
            </div>
            <p className={`mt-3 min-h-[34px] text-[11.5px] leading-snug ${picked !== null && picked !== q.answer ? "text-muted" : "text-transparent"}`}>{q.why}</p>
            <AnimatePresence>{fx && <Float key={fx.n} text={fx.text} tone={fx.good ? "signal" : "alert"} x="50%" y={60} />}</AnimatePresence>
            {fx?.good && combo > 0 && combo % 3 === 0 && <Burst key={`b${fx.n}`} x="50%" y={90} n={20} spread={110} />}
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-signal">30 s · +2 s per right answer · 3 lives</p>
            <p className="mb-5 mt-2 max-w-[290px] text-[13px] text-muted">Every question is real Unsettled maths. Three right in a row raises your multiplier, up to 5×. Keys 1–4 work.</p>
            <BigBtn onClick={start}>Start blitz</BigBtn>
          </div>
        )}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <Stat k="Score" v={score} hi={phase === "run"} pop={score} />
        <div className={`rounded-lg border px-3 py-2 transition ${fire ? "border-signal bg-signal/10 shadow-[0_0_18px_rgba(198,244,50,0.25)]" : "border-graphite bg-panel"}`}>
          <p className="font-mono text-[9.5px] uppercase tracking-[0.12em] text-faint">{fire ? "On fire" : "Multiplier"}</p>
          <motion.p key={mult} initial={{ scale: 1.4 }} animate={{ scale: 1 }} className={`num mt-0.5 origin-left text-[17px] ${mult > 1 ? "text-signal" : "text-bone"}`}>
            {fire && "🔥 "}
            {mult}×
          </motion.p>
        </div>
        <Stat k="Best" v={profile.best.math} />
      </div>
    </div>
  );
}
