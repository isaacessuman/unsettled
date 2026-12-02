"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { Lesson, Step } from "./course";
import { PERFECT_BONUS, XP_PER_LESSON } from "./course";
import { Bubble, Mascot } from "./Mascot";
import { sfx } from "./sfx";

const HEARTS = 5;
const PRAISE = ["Nice!", "Great job!", "Excellent!", "You nailed it!", "Correct!", "Awesome!", "Spot on!"];
const LABEL: Record<Step["type"], string> = { learn: "New concept", mc: "Choose the right answer", tf: "True or false?", fill: "Fill in the blank", match: "Tap the matching pairs", order: "Put these in order" };

export type Result = { xp: number; accuracy: number; secs: number; perfect: boolean };

// Deterministic shuffle so tiles don't move between renders.
function shuffled<T>(arr: T[], seedStr: string): T[] {
  let h = 2166136261;
  for (const c of seedStr) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const rnd = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296;
  const a = arr.map((v, i) => ({ v, i }));
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  // Never hand back the answer already in order.
  if (a.every((x, i) => x.i === i) && a.length > 1) [a[0], a[1]] = [a[1], a[0]];
  return a.map((x) => x.v);
}

type Fb = { ok: boolean; title: string; detail?: string; answer?: string } | null;

export function Player({ lesson, review, onExit, onComplete }: { lesson: Lesson; review: boolean; onExit: () => void; onComplete: (r: Result) => void }) {
  const steps = lesson.steps;
  const [queue, setQueue] = useState<number[]>(() => steps.map((_, i) => i));
  const [pos, setPos] = useState(0);
  const [hearts, setHearts] = useState(HEARTS);
  const [done, setDone] = useState(0);
  const [missed, setMissed] = useState<Set<number>>(new Set());
  const [combo, setCombo] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [fb, setFb] = useState<Fb>(null);
  const [ans, setAns] = useState<unknown>(null);
  const [phase, setPhase] = useState<"play" | "done" | "dead">("play");
  const [quit, setQuit] = useState(false);
  const [t0] = useState(() => Date.now());
  const [result, setResult] = useState<Result | null>(null);
  const attempt = useRef(0);

  const idx = queue[pos];
  const step = steps[idx];
  const pct = done / steps.length;

  // Lock page scroll while the lesson is open.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const correctText = (s: Step): string | undefined => {
    if (s.type === "mc") return s.options[s.answer];
    if (s.type === "tf") return s.answer ? "True" : "False";
    if (s.type === "fill") return `${s.before} ${s.options[s.answer]} ${s.after}`.replace(" .", ".");
    if (s.type === "order") return s.items.join(" → ");
    return undefined;
  };

  const grade = useCallback(
    (ok: boolean) => {
      if (!step) return;
      if (ok) {
        sfx.correct();
        const c = combo + 1;
        setCombo(c);
        setDone((d) => d + 1);
        if (c === 3 || c === 5 || c === 8) {
          window.setTimeout(() => sfx.combo(), 250);
          setToast(`${c} in a row!`);
          window.setTimeout(() => setToast(null), 1600);
        }
        attempt.current++;
        setFb({ ok: true, title: PRAISE[attempt.current % PRAISE.length], detail: "explain" in step ? step.explain : undefined });
      } else {
        sfx.wrong();
        setCombo(0);
        setHearts((h) => h - 1);
        setMissed((m) => new Set(m).add(idx));
        setQueue((q) => [...q, idx]); // you'll see it again at the end
        setFb({ ok: false, title: "Not quite", answer: correctText(step), detail: "explain" in step ? step.explain : undefined });
      }
    },
    [step, combo, idx],
  );

  const check = useCallback(() => {
    if (!step || fb) return;
    if (step.type === "mc" || step.type === "fill") grade(ans === step.answer);
    else if (step.type === "tf") grade(ans === step.answer);
    else if (step.type === "order") {
      const placed = (ans as number[] | null) ?? [];
      const bank = shuffled(step.items, `${lesson.id}-${idx}`);
      grade(placed.map((i) => bank[i]).join("|") === step.items.join("|"));
    }
  }, [step, fb, ans, grade, lesson.id, idx]);

  const finish = useCallback(() => {
    const exercises = steps.filter((s) => s.type !== "learn").length;
    const accuracy = exercises ? Math.round(((exercises - missed.size) / exercises) * 100) : 100;
    const perfect = missed.size === 0;
    const r: Result = { xp: review ? 5 : XP_PER_LESSON + (perfect ? PERFECT_BONUS : 0), accuracy, secs: Math.round((Date.now() - t0) / 1000), perfect };
    setResult(r);
    setPhase("done");
    sfx.complete();
  }, [steps, missed, review, t0]);

  const next = useCallback(() => {
    setFb(null);
    setAns(null);
    if (hearts <= 0) {
      setPhase("dead");
      return;
    }
    if (pos + 1 >= queue.length) finish();
    else setPos((p) => p + 1);
  }, [hearts, pos, queue.length, finish]);

  const learnContinue = () => {
    sfx.tap();
    setDone((d) => d + 1);
    if (pos + 1 >= queue.length) finish();
    else setPos((p) => p + 1);
  };

  const ready = step && (step.type === "order" ? ((ans as number[] | null) ?? []).length === step.items.length : ans !== null);

  // Keyboard: 1–4 to choose, Enter to check / continue, Esc to quit.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (phase !== "play") return;
      if (e.key === "Escape") return setQuit((q) => !q);
      if (quit) return;
      if (e.key === "Enter") {
        e.preventDefault();
        if (fb) next();
        else if (step?.type === "learn") learnContinue();
        else if (ready) check();
        return;
      }
      if (fb || !step) return;
      const n = Number(e.key);
      if (step.type === "mc" && n >= 1 && n <= step.options.length) {
        sfx.tap();
        setAns(n - 1);
      }
      if (step.type === "fill" && n >= 1 && n <= step.options.length) {
        sfx.tap();
        setAns(n - 1);
      }
      if (step.type === "tf" && (n === 1 || n === 2)) {
        sfx.tap();
        setAns(n === 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[120] flex flex-col bg-ink" role="dialog" aria-modal="true" aria-label={`Lesson: ${lesson.title}`}>
      {phase === "play" && step && (
        <>
          {/* Top bar */}
          <div className="mx-auto flex w-full max-w-[1040px] items-center gap-4 px-4 pb-2 pt-6 sm:px-6">
            <button onClick={() => setQuit(true)} aria-label="Quit lesson" className="grid size-9 shrink-0 place-items-center rounded-full text-faint transition hover:bg-panel hover:text-bone">
              <svg viewBox="0 0 16 16" className="size-5" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
            </button>
            <div className="relative h-4 flex-1 overflow-hidden rounded-full bg-graphite" role="progressbar" aria-valuenow={Math.round(pct * 100)} aria-valuemin={0} aria-valuemax={100}>
              <motion.div className="relative h-full rounded-full bg-signal" animate={{ width: `${Math.max(pct * 100, 3)}%` }} transition={{ type: "spring", stiffness: 120, damping: 20 }}>
                <span className="absolute inset-x-3 top-1 h-1 rounded-full bg-white/35" />
              </motion.div>
            </div>
            {combo >= 3 && (
              <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="hidden font-mono text-[12px] font-bold uppercase tracking-wider text-signal sm:block">
                {combo} streak
              </motion.span>
            )}
            <span className="flex shrink-0 items-center gap-1.5" aria-label={`${hearts} hearts left`}>
              <motion.svg key={hearts} initial={{ scale: 1.5 }} animate={{ scale: 1 }} viewBox="0 0 24 24" className="size-7" aria-hidden="true">
                <path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.8 4.5c2.1 0 3.6 1.2 5.2 3 1.6-1.8 3.1-3 5.2-3 3.8 0 5.9 3.9 4.4 7.3C19.5 16.4 12 21 12 21z" fill="#FF4D4D" />
                <path d="M7 7.5c-1.5.3-2.4 1.6-2.3 3" stroke="#fff" strokeOpacity="0.5" strokeWidth="1.6" strokeLinecap="round" fill="none" />
              </motion.svg>
              <span className="num text-[18px] font-bold text-alert">{hearts}</span>
            </span>
          </div>

          {/* Combo toast */}
          <AnimatePresence>
            {toast && (
              <motion.div initial={{ opacity: 0, y: -16, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -10 }} className="pointer-events-none absolute left-1/2 top-20 z-10 flex -translate-x-1/2 items-center gap-2 rounded-2xl border-2 border-signal/60 bg-panel px-4 py-2">
                <Mascot mood="cheer" size={40} />
                <span className="text-[17px] font-bold text-signal">{toast}</span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Exercise */}
          <div className="min-h-0 flex-1 overflow-y-auto">
            <AnimatePresence mode="wait">
              <motion.div key={`${pos}-${idx}`} initial={{ opacity: 0, x: 40 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -40 }} transition={{ duration: 0.25 }} className={`mx-auto w-full px-4 py-8 sm:px-6 ${step.type === "learn" ? "max-w-[920px]" : "max-w-[640px]"}`}>
                {missed.has(idx) && queue.indexOf(idx) !== pos && (
                  <p className="mb-3 flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-[0.14em] text-alert">
                    <svg viewBox="0 0 16 16" className="size-4" aria-hidden="true"><path d="M2 8a6 6 0 1 0 2-4.5M2 2v3h3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                    Previous mistake
                  </p>
                )}
                <p className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-signal">{LABEL[step.type]}</p>
                <Exercise step={step} seed={`${lesson.id}-${idx}`} ans={ans} setAns={setAns} locked={!!fb} verdict={fb ? fb.ok : null} onMatchDone={() => grade(true)} />
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Bottom bar / feedback */}
          <div className={`border-t-2 transition-colors ${fb ? (fb.ok ? "border-signal/40 bg-[#1a2108]" : "border-alert/40 bg-[#2a1012]") : "border-graphite bg-ink"}`}>
            <div className="mx-auto flex min-h-[120px] w-full max-w-[1040px] flex-col gap-4 px-4 py-5 sm:flex-row sm:items-center sm:px-6">
              <AnimatePresence mode="wait">
                {fb ? (
                  <motion.div key="fb" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="flex min-w-0 flex-1 items-start gap-4">
                    <span className={`grid size-14 shrink-0 place-items-center rounded-full ${fb.ok ? "bg-signal text-ink" : "bg-alert text-ink"}`}>
                      <svg viewBox="0 0 24 24" className="size-8" aria-hidden="true">{fb.ok ? <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" /> : <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" />}</svg>
                    </span>
                    <div className="min-w-0" role="status">
                      <p className={`text-[22px] font-bold ${fb.ok ? "text-signal" : "text-alert"}`}>{fb.title}</p>
                      {!fb.ok && fb.answer && (
                        <p className="mt-1 text-[15px] text-bone">
                          <span className="font-semibold text-alert">Correct answer: </span>
                          {fb.answer}
                        </p>
                      )}
                      {fb.detail && <p className={`mt-1 text-[14px] ${fb.ok ? "text-signal/80" : "text-alert/80"}`}>{fb.detail}</p>}
                    </div>
                  </motion.div>
                ) : (
                  <div key="none" className="hidden flex-1 sm:block">
                    {step.type !== "learn" && <span className="text-[12px] text-faint">{step.type === "match" ? "Tap a card on each side" : "Enter to check · 1–4 to choose"}</span>}
                  </div>
                )}
              </AnimatePresence>
              {fb ? (
                <Btn3d tone={fb.ok ? "lime" : "red"} onClick={next} autoFocus>
                  Continue
                </Btn3d>
              ) : step.type === "learn" ? (
                <Btn3d tone="lime" onClick={learnContinue}>
                  Continue
                </Btn3d>
              ) : step.type === "match" ? null : (
                <Btn3d tone="lime" onClick={check} disabled={!ready}>
                  Check
                </Btn3d>
              )}
            </div>
          </div>
        </>
      )}

      {phase === "done" && result && <Complete lesson={lesson} r={result} onContinue={() => onComplete(result)} />}

      {phase === "dead" && (
        <div className="m-auto flex max-w-md flex-col items-center px-6 text-center">
          <Mascot mood="sad" size={140} />
          <h2 className="mt-4 text-[32px] font-bold tracking-tight text-bone">You ran out of hearts</h2>
          <p className="mt-2 text-[16px] text-muted">Mistakes are how you learn. Have another go: the widgets in each lesson are there to help.</p>
          <div className="mt-8 flex w-full flex-col gap-3">
            <Btn3d
              tone="lime"
              full
              onClick={() => {
                setQueue(steps.map((_, i) => i));
                setPos(0);
                setHearts(HEARTS);
                setDone(0);
                setMissed(new Set());
                setCombo(0);
                setPhase("play");
              }}
            >
              Try again
            </Btn3d>
            <button onClick={onExit} className="py-3 text-[14px] font-bold uppercase tracking-wider text-faint hover:text-bone">
              Back to the path
            </button>
          </div>
        </div>
      )}

      {/* Quit confirm */}
      <AnimatePresence>
        {quit && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 z-20 flex items-end justify-center bg-black/60 sm:items-center" onClick={() => setQuit(false)}>
            <motion.div initial={{ y: 40 }} animate={{ y: 0 }} exit={{ y: 40 }} onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-t-3xl border-2 border-graphite bg-panel p-6 text-center sm:rounded-3xl">
              <Mascot mood="sad" size={90} className="mx-auto" />
              <p className="mt-3 text-[22px] font-bold text-bone">Wait, don&apos;t go!</p>
              <p className="mt-1 text-[15px] text-muted">You&apos;ll lose your progress in this lesson.</p>
              <div className="mt-6 flex flex-col gap-3">
                <Btn3d tone="lime" full onClick={() => setQuit(false)}>
                  Keep learning
                </Btn3d>
                <button onClick={onExit} className="py-2 text-[14px] font-bold uppercase tracking-wider text-alert hover:brightness-125">
                  End lesson
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

// ------------------------------------------------------------- exercises --

function Exercise({ step, seed, ans, setAns, locked, verdict, onMatchDone }: { step: Step; seed: string; ans: unknown; setAns: (v: unknown) => void; locked: boolean; verdict: boolean | null; onMatchDone: () => void }) {
  if (step.type === "learn") {
    return (
      <>
        <h2 className="mt-3 text-[30px] font-bold leading-tight tracking-tight text-bone sm:text-[38px]">{step.title}</h2>
        <div className="mt-5 flex items-center">
          <Mascot mood="wave" size={78} className="shrink-0" />
          <Bubble>{step.tip}</Bubble>
        </div>
        <p className="mt-5 text-[17px] leading-relaxed text-muted">{step.body}</p>
        {step.widget && <div className="mt-6">{step.widget}</div>}
      </>
    );
  }
  if (step.type === "mc") {
    return (
      <>
        <div className="mt-5 flex items-center">
          <Mascot mood="think" size={88} className="shrink-0" />
          <Bubble>
            <span className="text-[18px] font-semibold">{step.prompt}</span>
          </Bubble>
        </div>
        <div className="mt-8 grid gap-3" role="radiogroup">
          {step.options.map((o, i) => (
            <Choice key={o} n={i + 1} selected={ans === i} verdict={ans === i ? verdict : null} disabled={locked} onClick={() => setAns(i)}>
              {o}
            </Choice>
          ))}
        </div>
      </>
    );
  }
  if (step.type === "tf") {
    return (
      <>
        <div className="mt-5 flex items-center">
          <Mascot mood="think" size={88} className="shrink-0" />
          <Bubble>
            <span className="text-[19px] font-semibold">“{step.statement}”</span>
          </Bubble>
        </div>
        <div className="mt-10 grid grid-cols-2 gap-4" role="radiogroup">
          {[true, false].map((v, i) => (
            <Choice key={String(v)} n={i + 1} selected={ans === v} verdict={ans === v ? verdict : null} disabled={locked} onClick={() => setAns(v)} big>
              <span className="flex flex-col items-center gap-2 py-4">
                <svg viewBox="0 0 24 24" className={`size-10 ${v ? "text-signal" : "text-alert"}`} aria-hidden="true">{v ? <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" /> : <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />}</svg>
                <span className="text-[18px] font-bold">{v ? "True" : "False"}</span>
              </span>
            </Choice>
          ))}
        </div>
      </>
    );
  }
  if (step.type === "fill") {
    const chosen = typeof ans === "number" ? step.options[ans] : null;
    return (
      <>
        <p className="mt-8 text-[24px] font-semibold leading-[2.1] text-bone sm:text-[28px]">
          {step.before}{" "}
          <button
            onClick={() => !locked && setAns(null)}
            className={`inline-flex min-w-[110px] justify-center rounded-xl border-2 px-3 align-middle text-[22px] leading-[1.7] transition ${chosen ? (verdict === false ? "border-alert bg-alert/10 text-alert" : verdict ? "border-signal bg-signal/10 text-signal" : "border-graphite bg-panel text-bone shadow-[0_3px_0_#2A2B31]") : "border-dashed border-faint/60 text-transparent"}`}
            aria-label={chosen ? `Answer: ${chosen}. Tap to clear` : "Blank"}
          >
            {chosen ?? "____"}
          </button>{" "}
          {step.after}
        </p>
        <div className="mt-10 flex flex-wrap justify-center gap-3">
          {step.options.map((o, i) => (
            <Tile key={o} used={ans === i} disabled={locked} onClick={() => setAns(i)}>
              {o}
            </Tile>
          ))}
        </div>
      </>
    );
  }
  if (step.type === "order") return <Order step={step} seed={seed} ans={(ans as number[] | null) ?? []} setAns={setAns} locked={locked} />;
  return <Match step={step} seed={seed} onDone={onMatchDone} />;
}

function Order({ step, seed, ans, setAns, locked }: { step: Extract<Step, { type: "order" }>; seed: string; ans: number[]; setAns: (v: number[]) => void; locked: boolean }) {
  const bank = useMemo(() => shuffled(step.items, seed), [step.items, seed]);
  return (
    <>
      <h2 className="mt-3 text-[26px] font-bold tracking-tight text-bone">{step.prompt}</h2>
      <ol className="mt-8 min-h-[150px] space-y-2 rounded-2xl border-2 border-dashed border-graphite p-3">
        {ans.length === 0 && <li className="grid h-[120px] place-items-center text-[14px] text-faint">Tap the steps below in order</li>}
        {ans.map((i, k) => (
          <motion.li key={i} layout initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
            <button
              disabled={locked}
              onClick={() => {
                sfx.tap();
                setAns(ans.filter((x) => x !== i));
              }}
              className="flex w-full items-center gap-3 rounded-xl border-2 border-graphite bg-panel px-4 py-3 text-left text-[16px] text-bone shadow-[0_3px_0_#2A2B31]"
            >
              <span className="num grid size-6 place-items-center rounded-full bg-signal text-[12px] font-bold text-ink">{k + 1}</span>
              {bank[i]}
            </button>
          </motion.li>
        ))}
      </ol>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {bank.map((t, i) => (
          <Tile
            key={t}
            used={ans.includes(i)}
            disabled={locked}
            onClick={() => {
              if (!ans.includes(i)) setAns([...ans, i]);
            }}
          >
            {t}
          </Tile>
        ))}
      </div>
    </>
  );
}

function Match({ step, seed, onDone }: { step: Extract<Step, { type: "match" }>; seed: string; onDone: () => void }) {
  const left = useMemo(() => shuffled(step.pairs.map((p, i) => ({ t: p[0], i })), seed + "L"), [step.pairs, seed]);
  const right = useMemo(() => shuffled(step.pairs.map((p, i) => ({ t: p[1], i })), seed + "R"), [step.pairs, seed]);
  const [selL, setSelL] = useState<number | null>(null);
  const [selR, setSelR] = useState<number | null>(null);
  const [matched, setMatched] = useState<number[]>([]);
  const [bad, setBad] = useState<[number, number] | null>(null);
  const finished = useRef(false);

  const tryPair = (l: number | null, r: number | null) => {
    if (l === null || r === null) return;
    if (l === r) {
      sfx.match();
      const m = [...matched, l];
      setMatched(m);
      setSelL(null);
      setSelR(null);
      if (m.length === step.pairs.length && !finished.current) {
        finished.current = true;
        window.setTimeout(onDone, 300);
      }
    } else {
      sfx.wrong();
      setBad([l, r]);
      window.setTimeout(() => {
        setBad(null);
        setSelL(null);
        setSelR(null);
      }, 550);
    }
  };

  const cls = (side: "l" | "r", i: number) => {
    const done = matched.includes(i);
    const sel = side === "l" ? selL === i : selR === i;
    const isBad = bad && (side === "l" ? bad[0] === i : bad[1] === i);
    if (done) return "border-graphite/50 bg-transparent text-faint/60 shadow-none";
    if (isBad) return "border-alert bg-alert/10 text-alert shadow-[0_3px_0_#7a1f1f]";
    if (sel) return "border-signal bg-signal/10 text-signal shadow-[0_3px_0_#6f8f12]";
    return "border-graphite bg-panel text-bone shadow-[0_3px_0_#2A2B31] hover:bg-raise";
  };

  return (
    <>
      <h2 className="mt-3 text-[26px] font-bold tracking-tight text-bone">{step.prompt}</h2>
      <div className="mt-8 grid grid-cols-2 gap-3 sm:gap-5">
        <div className="space-y-3">
          {left.map((x) => (
            <motion.button key={x.t} animate={bad?.[0] === x.i ? { x: [0, -6, 6, -4, 0] } : {}} disabled={matched.includes(x.i)} onClick={() => { sfx.tap(); setSelL(x.i); tryPair(x.i, selR); }} className={`w-full rounded-2xl border-2 px-3 py-4 text-center text-[15px] font-medium transition ${cls("l", x.i)}`}>
              {x.t}
            </motion.button>
          ))}
        </div>
        <div className="space-y-3">
          {right.map((x) => (
            <motion.button key={x.t} animate={bad?.[1] === x.i ? { x: [0, -6, 6, -4, 0] } : {}} disabled={matched.includes(x.i)} onClick={() => { sfx.tap(); setSelR(x.i); tryPair(selL, x.i); }} className={`w-full rounded-2xl border-2 px-3 py-4 text-center text-[15px] font-medium transition ${cls("r", x.i)}`}>
              {x.t}
            </motion.button>
          ))}
        </div>
      </div>
    </>
  );
}

// --------------------------------------------------------------- controls --

function Choice({ n, selected, verdict, disabled, onClick, children, big }: { n: number; selected: boolean; verdict?: boolean | null; disabled: boolean; onClick: () => void; children: React.ReactNode; big?: boolean }) {
  return (
    <button
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={() => {
        sfx.tap();
        onClick();
      }}
      className={`flex w-full items-center gap-4 rounded-2xl border-2 px-4 text-left text-[17px] transition active:translate-y-[2px] active:shadow-none ${big ? "justify-center py-2" : "py-4"} ${
        verdict === false
          ? "border-alert bg-alert/10 text-alert shadow-[0_4px_0_#8f2323]"
          : selected
            ? "border-signal bg-signal/10 text-signal shadow-[0_4px_0_#6f8f12]"
            : "border-graphite bg-panel text-bone shadow-[0_4px_0_#2A2B31] hover:bg-raise"
      }`}
    >
      {!big && <span className={`num grid size-8 shrink-0 place-items-center rounded-lg border-2 text-[13px] ${verdict === false ? "border-alert text-alert" : selected ? "border-signal text-signal" : "border-graphite text-faint"}`}>{n}</span>}
      {children}
    </button>
  );
}

function Tile({ used, disabled, onClick, children }: { used: boolean; disabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      disabled={disabled || used}
      onClick={() => {
        sfx.tap();
        onClick();
      }}
      className={`rounded-xl border-2 px-4 py-2.5 text-[16px] font-medium transition active:translate-y-[2px] ${used ? "border-graphite bg-graphite text-transparent shadow-none" : "border-graphite bg-panel text-bone shadow-[0_3px_0_#2A2B31] hover:bg-raise"}`}
    >
      {children}
    </button>
  );
}

export function Btn3d({ tone, onClick, children, disabled, full, autoFocus }: { tone: "lime" | "red" | "ghost"; onClick: () => void; children: React.ReactNode; disabled?: boolean; full?: boolean; autoFocus?: boolean }) {
  const c =
    tone === "lime"
      ? "bg-signal text-ink shadow-[0_5px_0_#6f8f12] hover:brightness-110"
      : tone === "red"
        ? "bg-alert text-ink shadow-[0_5px_0_#8f2323] hover:brightness-110"
        : "border-2 border-graphite bg-panel text-bone shadow-[0_5px_0_#2A2B31] hover:bg-raise";
  return (
    <button
      autoFocus={autoFocus}
      onClick={onClick}
      disabled={disabled}
      className={`${full ? "w-full" : "w-full sm:w-auto sm:min-w-[180px]"} rounded-2xl px-8 py-4 text-[16px] font-bold uppercase tracking-[0.08em] transition active:translate-y-[5px] active:shadow-none disabled:translate-y-0 disabled:bg-graphite disabled:text-faint disabled:shadow-none disabled:hover:brightness-100 ${c}`}
    >
      {children}
    </button>
  );
}

// --------------------------------------------------------------- complete --

function Complete({ lesson, r, onContinue }: { lesson: Lesson; r: Result; onContinue: () => void }) {
  const parts = useMemo(
    () =>
      Array.from({ length: 36 }, (_, i) => {
        const a = (i / 36) * Math.PI * 2;
        const d = 140 + ((i * 53) % 120);
        return { x: Math.cos(a) * d, y: Math.sin(a) * d - 40, s: 6 + (i % 3) * 3, r: (i * 47) % 360, c: i % 3 === 0 ? "#F2F0EA" : i % 3 === 1 ? "#C6F432" : "#9FCC1F" };
      }),
    [],
  );
  const mm = Math.floor(r.secs / 60), ss = String(r.secs % 60).padStart(2, "0");
  return (
    <div className="m-auto flex w-full max-w-xl flex-col items-center px-6 py-10 text-center">
      <div className="relative">
        {parts.map((p, i) => (
          <motion.span key={i} className="absolute left-1/2 top-1/2 rounded-sm" style={{ width: p.s, height: p.s, background: p.c }} initial={{ x: 0, y: 0, opacity: 1 }} animate={{ x: p.x, y: [0, p.y, p.y + 120], opacity: [1, 1, 0], rotate: p.r * 2 }} transition={{ duration: 1.6, ease: "easeOut" }} />
        ))}
        <Mascot mood="cheer" size={150} />
      </div>
      <motion.h2 initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 220, damping: 14, delay: 0.15 }} className="mt-4 text-[38px] font-extrabold tracking-tight text-signal">
        {r.perfect ? "Perfect lesson!" : "Lesson complete!"}
      </motion.h2>
      <p className="mt-1 text-[16px] text-muted">{lesson.title}</p>
      <div className="mt-8 grid w-full grid-cols-3 gap-3">
        <StatCard head="Total XP" tone="lime" delay={0.3}>
          <span className="flex items-center justify-center gap-1">
            <Bolt /> {r.xp}
          </span>
        </StatCard>
        <StatCard head={r.accuracy === 100 ? "Amazing" : r.accuracy >= 80 ? "Good" : "Accuracy"} tone="bone" delay={0.45}>
          {r.accuracy}%
        </StatCard>
        <StatCard head={r.secs < 90 ? "Speedy" : "Time"} tone="muted" delay={0.6}>
          {mm}:{ss}
        </StatCard>
      </div>
      <div className="mt-10 w-full">
        <Btn3d tone="lime" full onClick={onContinue} autoFocus>
          Continue
        </Btn3d>
        {lesson.link && (
          <Link href={lesson.link.href} className="mt-4 inline-block text-[14px] font-bold uppercase tracking-wider text-faint hover:text-bone">
            {lesson.link.label} →
          </Link>
        )}
      </div>
    </div>
  );
}

function StatCard({ head, tone, delay, children }: { head: string; tone: "lime" | "bone" | "muted"; delay: number; children: React.ReactNode }) {
  const c = tone === "lime" ? "border-signal bg-signal" : tone === "bone" ? "border-bone bg-bone" : "border-muted bg-muted";
  const t = tone === "lime" ? "text-signal" : tone === "bone" ? "text-bone" : "text-muted";
  return (
    <motion.div initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay }} className={`overflow-hidden rounded-2xl border-2 ${c}`}>
      <p className="py-1.5 text-[11px] font-extrabold uppercase tracking-[0.1em] text-ink">{head}</p>
      <div className={`num rounded-xl bg-ink py-4 text-[24px] font-bold ${t}`}>{children}</div>
    </motion.div>
  );
}

export function Bolt({ className = "size-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path d="M13.5 2L4 13.5h6.5L9.5 22 20 9.5h-6.8z" fill="#C6F432" stroke="#6f8f12" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

export function Flame({ className = "size-6", lit = true }: { className?: string; lit?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path d="M12 2.5c1 3.4 5.5 5.6 5.5 10.6A5.5 5.5 0 0 1 12 18.6a5.5 5.5 0 0 1-5.5-5.5c0-2.6 1.3-4 2.4-5.2.3 1.5 1 2.6 2.1 3 0-3 .4-5.6 1-8.4z" fill={lit ? "#FF8A3D" : "#2A2B31"} />
      <path d="M12 21.5c-2.4 0-3.9-1.7-3.9-3.7 0-2 1.6-3.1 2.6-4.4.2 1.1.7 1.8 1.5 2.1.2-1.4.6-2.5 1.3-3.6.9 1.6 2.4 2.9 2.4 5.6 0 2.2-1.6 4-3.9 4z" fill={lit ? "#FFD23D" : "#3a3b42"} />
    </svg>
  );
}
