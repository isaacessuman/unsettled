"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { PageHero } from "../PageHero";
import { ALL_LESSONS, COURSE, PERFECT_BONUS, XP_PER_LESSON, type Lesson } from "./course";
import { Bubble, Mascot } from "./Mascot";
import { Bolt, Btn3d, Flame, Player, type Result } from "./Player";
import { setMuted, sfx } from "./sfx";

const KEY = "unsettled.learn.v1";
const DAILY_GOAL = 30;
type Save = { done: string[]; xp: number; streak: number; lastDay: string | null; todayXp: number; today: string | null; muted: boolean; perfect: string[] };
const FRESH: Save = { done: [], xp: 0, streak: 0, lastDay: null, todayXp: 0, today: null, muted: false, perfect: [] };

const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const yesterday = () => dayKey(new Date(Date.now() - 86_400_000));
// Winding path offsets (px), Duolingo-style.
const OFFSETS = [0, 52, 84, 52, 0, -52, -84, -52];

export function Tutorial() {
  const [save, setSave] = useState<Save>(FRESH);
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState<string | null>(null); // node popover
  const [playing, setPlaying] = useState<Lesson | null>(null);
  const [streakShow, setStreakShow] = useState<number | null>(null);
  const pathRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        const s = JSON.parse(localStorage.getItem(KEY) ?? "null");
        if (s) {
          const merged = { ...FRESH, ...s } as Save;
          // A streak only survives if you learned today or yesterday.
          if (merged.lastDay && merged.lastDay !== dayKey() && merged.lastDay !== yesterday()) merged.streak = 0;
          if (merged.today !== dayKey()) merged.todayXp = 0;
          setSave(merged);
          setMuted(merged.muted);
        }
      } catch {}
      setReady(true);
    }, 0);
    return () => window.clearTimeout(id);
  }, []);
  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(save));
    } catch {}
  }, [save, ready]);

  const doneSet = useMemo(() => new Set(save.done), [save.done]);
  const currentIdx = ALL_LESSONS.findIndex((l) => !doneSet.has(l.id));
  const allDone = currentIdx < 0;
  const isUnlocked = (gi: number) => gi === 0 || doneSet.has(ALL_LESSONS[gi - 1].id);

  // Close the node popover on outside click.
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest("[data-node]")) setOpen(null);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);

  const start = (l: Lesson) => {
    sfx.tap();
    setOpen(null);
    setPlaying(l);
  };

  const complete = (l: Lesson, r: Result) => {
    const today = dayKey();
    const first = save.lastDay !== today;
    const streak = first ? (save.lastDay === yesterday() ? save.streak + 1 : 1) : save.streak;
    setSave({
      ...save,
      done: save.done.includes(l.id) ? save.done : [...save.done, l.id],
      perfect: r.perfect && !save.perfect.includes(l.id) ? [...save.perfect, l.id] : save.perfect,
      xp: save.xp + r.xp,
      todayXp: (save.today === today ? save.todayXp : 0) + r.xp,
      today,
      lastDay: today,
      streak,
    });
    setPlaying(null);
    if (first) {
      setStreakShow(streak);
      window.setTimeout(() => sfx.combo(), 200);
    }
  };

  const toggleMute = () =>
    setSave((s) => {
      setMuted(!s.muted);
      return { ...s, muted: !s.muted };
    });
  const reset = () => setSave((s) => ({ ...FRESH, muted: s.muted }));

  const goal = Math.min(1, save.todayXp / DAILY_GOAL);
  const pct = Math.round((save.done.length / ALL_LESSONS.length) * 100);

  const hero = (
    <div className="glass flex items-center gap-4 rounded-3xl border border-graphite/80 p-5 sm:p-6">
      <Mascot mood="wave" size={104} className="shrink-0" />
      <div className="min-w-0 flex-1">
        <Bubble>{save.done.length === 0 ? "Hi, I'm Tremor! I'll teach you Unsettled in bite-size lessons." : allDone ? "You finished the course! Come back and keep your streak alive." : `Welcome back! Lesson ${currentIdx + 1} is waiting.`}</Bubble>
        <div className="mt-4">
          <Btn3d
            tone="lime"
            full
            onClick={() => {
              if (allDone) pathRef.current?.scrollIntoView({ behavior: "smooth" });
              else start(ALL_LESSONS[currentIdx]);
            }}
          >
            {save.done.length === 0 ? "Start learning" : allDone ? "Review lessons" : "Continue"}
          </Btn3d>
        </div>
      </div>
    </div>
  );

  let gi = -1; // global lesson index across units

  return (
    <div>
      <PageHero art="tutorial" eyebrow={`Learn · ${COURSE.length} units · ${ALL_LESSONS.length} lessons`} title="Learn Unsettled, one tap at a time." sub={<p>Bite-size lessons, instant feedback, hearts, XP and a daily streak. No wallet needed: about ten minutes from zero to your first hedge.</p>} aside={hero} />

      <div ref={pathRef} className="mx-auto grid max-w-[1200px] scroll-mt-20 gap-10 px-4 pb-28 pt-10 sm:px-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* Path */}
        <div className="min-w-0">
          {COURSE.map((u) => {
            const unitStart = gi + 1;
            const unitDone = u.lessons.every((l) => doneSet.has(l.id));
            const unitOpen = isUnlocked(unitStart);
            return (
              <section key={u.n} className="mb-14" aria-label={`Unit ${u.n}: ${u.title}`}>
                <div className={`flex items-center justify-between gap-4 rounded-2xl px-5 py-4 sm:px-6 ${unitOpen && !unitDone ? "bg-signal text-ink shadow-[0_5px_0_#6f8f12]" : "border-2 border-graphite bg-panel text-bone"}`}>
                  <div>
                    <p className={`text-[12px] font-extrabold uppercase tracking-[0.14em] ${unitOpen && !unitDone ? "text-ink/70" : "text-faint"}`}>Unit {u.n}</p>
                    <p className="mt-0.5 text-[22px] font-extrabold tracking-tight">{u.title}</p>
                    <p className={`text-[14px] ${unitOpen && !unitDone ? "text-ink/75" : "text-muted"}`}>{u.blurb}</p>
                  </div>
                  {unitDone && (
                    <span className="flex items-center gap-1.5 rounded-xl bg-signal/15 px-3 py-1.5 text-[12px] font-bold uppercase tracking-wider text-signal">
                      <svg viewBox="0 0 12 12" className="size-3" aria-hidden="true"><path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
                      Done
                    </span>
                  )}
                </div>

                <div className="relative mt-10 flex flex-col items-center gap-7">
                  {u.lessons.map((l, k) => {
                    gi++;
                    const g = gi;
                    const done = doneSet.has(l.id);
                    const unlocked = isUnlocked(g);
                    const current = g === currentIdx;
                    const off = OFFSETS[g % OFFSETS.length];
                    return (
                      <div key={l.id} className="relative" style={{ transform: `translateX(${off}px)` }} data-node>
                        {current && (
                          <motion.div animate={{ y: [0, -6, 0] }} transition={{ duration: 1.4, repeat: Infinity }} className="absolute -top-12 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-xl border-2 border-graphite bg-panel px-3 py-1.5 text-[13px] font-extrabold uppercase tracking-wider text-signal">
                            {save.done.length === 0 ? "Start" : "Next"}
                            <span className="absolute -bottom-[7px] left-1/2 size-3 -translate-x-1/2 rotate-45 border-b-2 border-r-2 border-graphite bg-panel" />
                          </motion.div>
                        )}
                        <Node l={l} done={done} unlocked={unlocked} current={current} perfect={save.perfect.includes(l.id)} onClick={() => setOpen(open === l.id ? null : l.id)} />
                        <AnimatePresence>
                          {open === l.id && (
                            <motion.div initial={{ opacity: 0, y: -6, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }} style={{ left: `calc(50% - ${off}px)` }} className={`absolute top-[96px] z-20 w-72 max-w-[calc(100vw-32px)] -translate-x-1/2 rounded-2xl p-4 ${unlocked ? "bg-signal text-ink" : "border-2 border-graphite bg-panel text-bone"}`}>
                              <span style={{ left: `calc(50% + ${off}px)` }} className={`absolute -top-[7px] size-3.5 -translate-x-1/2 rotate-45 ${unlocked ? "bg-signal" : "border-l-2 border-t-2 border-graphite bg-panel"}`} />
                              <p className="text-[17px] font-extrabold">{l.title}</p>
                              <p className={`text-[13px] ${unlocked ? "text-ink/70" : "text-muted"}`}>
                                {unlocked ? `Lesson ${k + 1} of ${u.lessons.length} · ${l.steps.length} steps` : "Finish the lessons above to unlock this one."}
                              </p>
                              {unlocked && (
                                <button onClick={() => start(l)} className="mt-3 w-full rounded-xl bg-ink py-3 text-[14px] font-extrabold uppercase tracking-[0.1em] text-signal shadow-[0_4px_0_rgba(0,0,0,0.35)] transition active:translate-y-1 active:shadow-none">
                                  {done ? "Practise +5 XP" : `Start +${XP_PER_LESSON} XP`}
                                </button>
                              )}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })}
                  {/* Tremor keeps you company beside each unit */}
                  <div className={`pointer-events-none absolute top-1/2 hidden -translate-y-1/2 sm:block ${u.n % 2 ? "right-[8%]" : "left-[8%]"}`}>
                    <Mascot mood={unitDone ? "cheer" : unitOpen ? "happy" : "think"} size={110} />
                  </div>
                </div>
              </section>
            );
          })}

          {/* Trophy */}
          <div className="flex flex-col items-center gap-3 pt-2">
            <div className={`grid size-24 place-items-center rounded-full ${allDone ? "bg-signal shadow-[0_7px_0_#6f8f12]" : "bg-graphite shadow-[0_7px_0_#1b1c22]"}`}>
              <svg viewBox="0 0 24 24" className={`size-11 ${allDone ? "text-ink" : "text-faint"}`} aria-hidden="true">
                <path d="M7 4h10v4a5 5 0 0 1-10 0zM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4M10 14h4v3h-4zM8 20h8v-3H8z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
              </svg>
            </div>
            <p className={`text-[15px] font-bold ${allDone ? "text-signal" : "text-faint"}`}>{allDone ? "Course complete. You're ready to trade the fear." : "Finish every unit to claim the trophy"}</p>
          </div>
        </div>

        {/* Sidebar */}
        <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
          <div className="grid grid-cols-3 gap-2">
            <TopStat icon={<Flame className="size-7" lit={save.streak > 0} />} v={save.streak} k="day streak" tone={save.streak > 0 ? "text-[#FF8A3D]" : "text-faint"} />
            <TopStat icon={<Bolt className="size-7" />} v={save.xp} k="total XP" tone="text-signal" />
            <TopStat icon={<span className="num text-[13px] font-extrabold text-bone">{pct}%</span>} v={`${save.done.length}/${ALL_LESSONS.length}`} k="lessons" tone="text-bone" />
          </div>

          <div className="rounded-2xl border-2 border-graphite bg-panel p-5">
            <div className="flex items-center justify-between">
              <p className="text-[17px] font-extrabold text-bone">Daily goal</p>
              <p className="num text-[13px] text-muted">
                {save.todayXp}/{DAILY_GOAL} XP
              </p>
            </div>
            <div className="mt-3 flex items-center gap-3">
              <Bolt className="size-8 shrink-0" />
              <div className="relative h-4 flex-1 overflow-hidden rounded-full bg-graphite">
                <motion.div className="relative h-full rounded-full bg-signal" animate={{ width: `${goal * 100}%` }}>
                  <span className="absolute inset-x-2 top-1 h-1 rounded-full bg-white/35" />
                </motion.div>
              </div>
            </div>
            <p className="mt-3 text-[13px] text-muted">{goal >= 1 ? "Goal reached today. Nice work!" : `Earn ${DAILY_GOAL - save.todayXp} more XP today. One lesson is ${XP_PER_LESSON} XP, +${PERFECT_BONUS} if perfect.`}</p>
          </div>

          <div className="rounded-2xl border-2 border-graphite bg-panel p-5">
            <p className="text-[17px] font-extrabold text-bone">How it works</p>
            <ul className="mt-3 space-y-2.5 text-[14px] text-muted">
              <li className="flex gap-2.5"><span className="text-alert">♥</span> 5 hearts per lesson. A wrong answer costs one, and comes back at the end.</li>
              <li className="flex gap-2.5"><Bolt className="size-4 shrink-0" /> Earn XP for every lesson, extra for a perfect run.</li>
              <li className="flex gap-2.5"><Flame className="size-4 shrink-0" /> Learn on consecutive days to build your streak.</li>
            </ul>
          </div>

          <div className="flex items-center justify-between px-1 text-[13px] text-faint">
            <button onClick={toggleMute} className="hover:text-bone">{save.muted ? "Sound off" : "Sound on"}</button>
            {save.done.length > 0 && <button onClick={reset} className="hover:text-bone">Reset progress</button>}
          </div>
        </aside>
      </div>

      <AnimatePresence>{playing && <Player key={playing.id} lesson={playing} review={doneSet.has(playing.id)} onExit={() => setPlaying(null)} onComplete={(r) => complete(playing, r)} />}</AnimatePresence>

      <AnimatePresence>
        {streakShow !== null && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[130] flex items-center justify-center bg-ink/95 px-6" role="dialog" aria-modal="true" aria-label="Streak">
            <div className="flex max-w-sm flex-col items-center text-center">
              <motion.div initial={{ scale: 0.3, rotate: -20 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 200, damping: 12 }}>
                <Flame className="size-40" />
              </motion.div>
              <motion.p initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.2 }} className="num -mt-4 text-[88px] font-extrabold leading-none text-[#FF8A3D]">
                {streakShow}
              </motion.p>
              <p className="text-[26px] font-extrabold text-bone">day streak!</p>
              <p className="mt-2 text-[15px] text-muted">{streakShow === 1 ? "You started a streak. Come back tomorrow to keep it going." : "You're on fire. Keep learning every day."}</p>
              <div className="mt-8 w-full">
                <Btn3d tone="lime" full onClick={() => setStreakShow(null)} autoFocus>
                  Continue
                </Btn3d>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

const ICONS: Record<Lesson["icon"], string> = {
  wave: "M3 12h3l2-5 3 10 2-6 1.5 3H21",
  dice: "M5 5h14v14H5zM9 9h.01M15 9h.01M12 12h.01M9 15h.01M15 15h.01",
  ladder: "M7 3v18M17 3v18M7 7h10M7 12h10M7 17h10",
  shield: "M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6zM9 12l2 2 4-4",
  chart: "M4 19V5M4 19h16M8 15l3-4 3 2 4-6",
  gauge: "M4 16a8 8 0 1 1 16 0M12 16l4-5M8 16h.01M16 16h.01",
  umbrella: "M3 12a9 9 0 0 1 18 0zM12 12v6a2 2 0 0 0 4 0M12 3v1",
  drop: "M12 3c3 4 6 7 6 11a6 6 0 0 1-12 0c0-4 3-7 6-11z",
  key: "M14 10a4 4 0 1 1-1.2-2.8L21 15v3h-3v-2h-2v-2h-1.5",
};

function Node({ l, done, unlocked, current, perfect, onClick }: { l: Lesson; done: boolean; unlocked: boolean; current: boolean; perfect: boolean; onClick: () => void }) {
  const base = done ? "bg-signal text-ink shadow-[0_7px_0_#6f8f12]" : current ? "bg-signal text-ink shadow-[0_7px_0_#6f8f12]" : unlocked ? "bg-bone text-ink shadow-[0_7px_0_#8a8880]" : "bg-graphite text-faint shadow-[0_7px_0_#1b1c22]";
  return (
    <div className="relative">
      {current && (
        <svg viewBox="0 0 100 100" className="pointer-events-none absolute -inset-[14px] size-[104px] -rotate-90" aria-hidden="true">
          <circle cx="50" cy="50" r="46" fill="none" stroke="#2A2B31" strokeWidth="7" />
          <motion.circle cx="50" cy="50" r="46" fill="none" stroke="#C6F432" strokeWidth="7" strokeLinecap="round" strokeDasharray="289" animate={{ strokeDashoffset: [289, 200, 289] }} transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }} />
        </svg>
      )}
      <button onClick={onClick} aria-label={`${l.title}${done ? ", completed" : unlocked ? "" : ", locked"}`} className={`relative grid size-[76px] place-items-center rounded-full transition active:translate-y-[7px] active:shadow-none ${base}`}>
        <span className="absolute inset-x-4 top-2 h-2 rounded-full bg-white/30" />
        {done ? (
          <svg viewBox="0 0 24 24" className="size-9" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        ) : unlocked ? (
          <svg viewBox="0 0 24 24" className="size-9" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[l.icon]} /></svg>
        ) : (
          <svg viewBox="0 0 24 24" className="size-8" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.5" fill="currentColor" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" fill="none" stroke="currentColor" strokeWidth="2.4" /></svg>
        )}
      </button>
      {perfect && (
        <span className="absolute -right-1 -top-1 grid size-7 place-items-center rounded-full border-2 border-ink bg-[#FFD23D] text-[13px]" title="Perfect lesson" aria-label="Perfect lesson">
          ★
        </span>
      )}
    </div>
  );
}

function TopStat({ icon, v, k, tone }: { icon: React.ReactNode; v: React.ReactNode; k: string; tone: string }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border-2 border-graphite bg-panel px-2 py-3">
      <span className="grid h-7 place-items-center">{icon}</span>
      <span className={`num mt-1 text-[20px] font-extrabold ${tone}`}>{v}</span>
      <span className="text-[11px] text-faint">{k}</span>
    </div>
  );
}
