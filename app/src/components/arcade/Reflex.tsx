"use client";
// Reflex: a seismograph trace scrolls by. Tap (or press Space) the instant a real lime spike hits;
// ignore the bone-coloured fake-out tremors. Spikes get faster and shorter every time.
import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useArcade } from "./meta";
import { BigBtn, Float, gradeOf, Stat, Summary, type Grade } from "./ui";

const SPIKES = 8;
type Tap = { ms: number | null; rating: "Perfect" | "Great" | "Good" | "Slow" | "Miss" };
const rate = (ms: number): Tap["rating"] => (ms < 230 ? "Perfect" : ms < 320 ? "Great" : ms < 450 ? "Good" : "Slow");
const POINTS: Record<Tap["rating"], number> = { Perfect: 100, Great: 70, Good: 40, Slow: 15, Miss: 0 };

export function Reflex() {
  const { award, unlock, finish, sfx, shake, profile } = useArcade();
  const cv = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<"idle" | "run" | "done">("idle");
  const [taps, setTaps] = useState<Tap[]>([]);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [faults, setFaults] = useState(0);
  const [pop, setPop] = useState<{ text: string; tone: "signal" | "alert" | "bone"; n: number } | null>(null);
  const [end, setEnd] = useState<{ grade: Grade; best: boolean; xp: number } | null>(null);
  const st = useRef({ buf: [] as number[], spikeAt: 0, nextAt: 0, fakeAt: 0, kind: "calm" as "calm" | "spike" | "fake", n: 0, window: 1100, combo: 0, score: 0, faults: 0, taps: [] as Tap[] });

  const resolve = useCallback(
    (tap: Tap) => {
      const s = st.current;
      s.taps = [...s.taps, tap];
      const good = tap.rating === "Perfect" || tap.rating === "Great";
      s.combo = good ? s.combo + 1 : 0;
      const pts = Math.round(POINTS[tap.rating] * (1 + Math.min(s.combo, 5) * 0.2));
      s.score += pts;
      s.n++;
      s.window = Math.max(520, 1100 - s.n * 75);
      const t = performance.now();
      s.kind = "calm";
      s.nextAt = t + Math.max(600, 1500 - s.n * 90) + Math.random() * 1800;
      s.fakeAt = Math.random() < 0.55 + s.n * 0.04 ? t + 350 + Math.random() * (s.nextAt - t - 500) : 0;
      setTaps(s.taps);
      setScore(s.score);
      setCombo(s.combo);
      setPop({ text: tap.ms === null ? "MISS" : `${tap.rating.toUpperCase()} ${tap.ms}ms`, tone: tap.rating === "Miss" || tap.rating === "Slow" ? "alert" : good ? "signal" : "bone", n: t });
      if (tap.rating === "Miss") {
        sfx("bad");
        shake(0.6);
      } else sfx(good && s.combo >= 2 ? "combo" : "good", Math.min(s.combo, 4));
      if (tap.rating === "Perfect") unlock("perfect");
      if (s.n >= SPIKES) {
        const avg = s.taps.filter((x) => x.ms !== null).reduce((a, x) => a + (x.ms ?? 0), 0) / Math.max(1, s.taps.filter((x) => x.ms !== null).length);
        const grade = s.faults === 0 && s.taps.every((x) => x.ms !== null) && avg < 260 ? "S" : gradeOf(s.score, [700, 480, 260]);
        const xp = Math.round(s.score / 8) + (grade === "S" ? 40 : 0);
        const best = finish("reflex", s.score);
        award(xp);
        if (grade === "S") unlock("reflexS");
        setEnd({ grade, best, xp });
        setPhase("done");
      }
    },
    [award, finish, shake, sfx, unlock],
  );

  const start = () => {
    const s = st.current;
    Object.assign(s, { buf: Array(260).fill(0), kind: "calm", n: 0, window: 1100, combo: 0, score: 0, faults: 0, taps: [], fakeAt: 0, nextAt: performance.now() + 1200 + Math.random() * 1500 });
    setTaps([]);
    setScore(0);
    setCombo(0);
    setFaults(0);
    setPop(null);
    setEnd(null);
    setPhase("run");
    sfx("tap");
  };

  const tap = useCallback(() => {
    if (phase !== "run") return;
    const s = st.current;
    const t = performance.now();
    if (s.kind === "spike") return resolve({ ms: Math.round(t - s.spikeAt), rating: rate(t - s.spikeAt) });
    s.faults++;
    s.combo = 0;
    s.score = Math.max(0, s.score - (s.kind === "fake" ? 50 : 25));
    setFaults(s.faults);
    setCombo(0);
    setScore(s.score);
    setPop({ text: s.kind === "fake" ? "FAKE-OUT −50" : "TOO EARLY −25", tone: "alert", n: t });
    sfx("bad");
    shake(s.kind === "fake" ? 1 : 0.5);
  }, [phase, resolve, sfx, shake]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" || phase !== "run") return;
      const tgt = e.target as HTMLElement | null;
      if (tgt && ["INPUT", "TEXTAREA", "SELECT"].includes(tgt.tagName)) return;
      e.preventDefault();
      tap();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, tap]);

  useEffect(() => {
    const c = cv.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const s = st.current;
    if (!s.buf.length) s.buf = Array(260).fill(0);
    let raf = 0;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth, h = c.clientHeight;
      if (c.width !== Math.round(w * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const t = performance.now();
      if (phase === "run") {
        if (s.kind === "calm" && s.fakeAt && t >= s.fakeAt) {
          s.kind = "fake";
          s.spikeAt = t;
          s.fakeAt = 0;
        }
        if (s.kind === "fake" && t - s.spikeAt > 420) s.kind = "calm";
        if (s.kind === "calm" && t >= s.nextAt && s.n < SPIKES) {
          s.kind = "spike";
          s.spikeAt = t;
        }
        if (s.kind === "spike" && t - s.spikeAt > s.window) resolve({ ms: null, rating: "Miss" });
      }
      const age = t - s.spikeAt;
      const amp = s.kind === "spike" ? Math.min(1, age / 70) * (0.7 + Math.random() * 0.3) : s.kind === "fake" ? Math.sin((age / 420) * Math.PI) * (0.32 + Math.random() * 0.1) : 0;
      s.buf.push((Math.random() - 0.5) * 0.1 + (Math.random() < 0.5 ? -1 : 1) * amp);
      if (s.buf.length > 260) s.buf.shift();

      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = "rgba(242,240,234,0.045)";
      ctx.lineWidth = 1;
      for (let gx = 0; gx < w; gx += 22) {
        ctx.beginPath();
        ctx.moveTo(gx + 0.5, 0);
        ctx.lineTo(gx + 0.5, h);
        ctx.stroke();
      }
      for (let gy = 0; gy < h; gy += 22) {
        ctx.beginPath();
        ctx.moveTo(0, gy + 0.5);
        ctx.lineTo(w, gy + 0.5);
        ctx.stroke();
      }
      if (s.kind === "spike") {
        ctx.fillStyle = `rgba(198,244,50,${0.08 * (1 - age / s.window)})`;
        ctx.fillRect(0, 0, w, h);
      }
      const live = s.kind === "spike";
      ctx.strokeStyle = live ? "#C6F432" : s.kind === "fake" ? "#F2F0EA" : "rgba(242,240,234,0.75)";
      ctx.shadowColor = "#C6F432";
      ctx.shadowBlur = live ? 14 : 0;
      ctx.lineWidth = live ? 2 : 1.5;
      ctx.beginPath();
      const step = w / 260;
      s.buf.forEach((b, i) => {
        const x = i * step, y = h / 2 + b * h * 0.42;
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.stroke();
      ctx.shadowBlur = 0;
      // Window timer for the live spike.
      if (live) {
        ctx.fillStyle = "#C6F432";
        ctx.fillRect(0, h - 3, w * Math.max(0, 1 - age / s.window), 3);
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [phase, resolve]);

  if (phase === "done" && end) {
    const hits = taps.filter((x) => x.ms !== null);
    const avg = hits.length ? Math.round(hits.reduce((a, x) => a + (x.ms ?? 0), 0) / hits.length) : 0;
    return (
      <Summary
        title="Reflex · round over"
        grade={end.grade}
        score={score.toLocaleString()}
        isBest={end.best}
        xp={end.xp}
        onAgain={start}
        verdict={end.grade === "S" ? "Flawless. Seismographs envy you." : end.grade === "A" ? "Sharp. Shave a few ms for the S." : faults > 1 ? "Fake-outs got you. Wait for the lime." : "Warm-up done. Go again."}
        stats={[
          ["Avg reaction", hits.length ? `${avg} ms` : "—"],
          ["Perfects", String(taps.filter((x) => x.rating === "Perfect").length)],
          ["Fake-outs hit", String(faults)],
        ]}
      />
    );
  }

  return (
    <div className="relative flex h-full flex-col">
      <button
        onPointerDown={(e) => {
          e.preventDefault();
          if (phase === "run") tap();
        }}
        aria-label="Tap when the trace spikes lime"
        className="relative mt-1 h-52 w-full overflow-hidden rounded-lg border border-graphite bg-panel"
      >
        <canvas ref={cv} className="absolute inset-0 size-full" />
        {phase === "idle" && (
          <div className="absolute inset-0 grid place-items-center bg-ink/55 px-6 text-center backdrop-blur-[1px]">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-signal">Tap only on lime spikes</p>
              <p className="mt-1.5 text-[12px] text-muted">White tremors are fake-outs. Each spike comes faster.</p>
            </div>
          </div>
        )}
        {combo >= 2 && phase === "run" && (
          <motion.span key={combo} initial={{ scale: 1.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="num absolute left-2 top-2 rounded bg-signal px-1.5 py-0.5 text-[11px] font-bold text-ink">
            {combo}× COMBO
          </motion.span>
        )}
        <AnimatePresence>{pop && phase === "run" && <Float key={pop.n} text={pop.text} tone={pop.tone} x="50%" y="38%" />}</AnimatePresence>
      </button>
      <div className="mt-3 flex items-center gap-1.5" aria-label={`${taps.length} of ${SPIKES} spikes`}>
        {Array.from({ length: SPIKES }, (_, i) => {
          const r = taps[i]?.rating;
          return <motion.span key={i} animate={{ scaleY: r ? [1.8, 1] : 1 }} className={`h-1.5 flex-1 rounded-full ${!r ? "bg-graphite" : r === "Perfect" ? "bg-signal shadow-[0_0_8px_#C6F432]" : r === "Great" ? "bg-signal/80" : r === "Good" ? "bg-bone/70" : "bg-alert"}`} />;
        })}
      </div>
      <div className="mt-3 flex flex-1 flex-col justify-center">
        {phase === "run" ? (
          <p className="text-center text-[13px] text-muted">
            Tap the trace or press <kbd className="rounded border border-graphite px-1.5 font-mono text-[11px] text-bone">Space</kbd> on lime.
          </p>
        ) : (
          <BigBtn onClick={start}>Start</BigBtn>
        )}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <Stat k="Score" v={score} hi={phase === "run"} pop={score} />
        <Stat k="Combo" v={`${combo}×`} hi={combo >= 2} pop={combo} />
        <Stat k="Best" v={profile.best.reflex || "—"} />
      </div>
    </div>
  );
}
