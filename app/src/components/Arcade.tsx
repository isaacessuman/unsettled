"use client";
import { useCallback, useState } from "react";
import { AnimatePresence, motion, useAnimate, useReducedMotion } from "motion/react";
import { ArcadeProvider, BADGES, levelOf, useArcade } from "./arcade/meta";
import { CallIt } from "./arcade/CallIt";
import { Reflex } from "./arcade/Reflex";
import { VolMath } from "./arcade/VolMath";
import { LiqDodge } from "./arcade/LiqDodge";

// The terminal arcade: four quick games to play between trades, with shared XP, levels,
// a daily streak and badges. Just for fun: no money, no prizes. Progress stays in this browser.

const GAMES = [
  { key: "call", label: "Call it", blurb: "Higher or lower in 60 s, on the live index" },
  { key: "dodge", label: "Liq Dodge", blurb: "Steer through the liquidation candles" },
  { key: "reflex", label: "Reflex", blurb: "Tap lime spikes, ignore the fake-outs" },
  { key: "math", label: "Vol math", blurb: "Beat the clock on real FEAR30 maths" },
] as const;
type GameKey = (typeof GAMES)[number]["key"];

export function Arcade({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [scope, animate] = useAnimate();
  const reduce = useReducedMotion();
  const onShake = useCallback(
    (p: number) => {
      if (reduce || !scope.current) return;
      const a = 5 * p;
      void animate(scope.current, { x: [0, -a, a, -a * 0.6, a * 0.6, 0], y: [0, a * 0.4, -a * 0.4, 0] }, { duration: 0.32 });
    },
    [animate, reduce, scope],
  );

  return (
    <AnimatePresence>
      {open && (
        <motion.section
          aria-label="Arcade"
          initial={{ opacity: 0, y: 24, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 24, scale: 0.98 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="fixed bottom-12 right-3 z-[60] w-[min(420px,calc(100vw-24px))]"
        >
          <div ref={scope} className="overflow-hidden rounded-xl border border-graphite bg-ink/95 shadow-2xl shadow-black/70 backdrop-blur-md">
            <ArcadeProvider onShake={onShake}>
              <Shell onClose={onClose} />
            </ArcadeProvider>
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
}

function Shell({ onClose }: { onClose: () => void }) {
  const { profile, toasts, setMuted, sfx } = useArcade();
  const [game, setGame] = useState<GameKey>("call");
  const [min, setMin] = useState(false);
  const [badges, setBadges] = useState(false);
  const lv = levelOf(profile.xp);

  return (
    <div className="relative">
      <header className="border-b border-graphite px-3 pb-2 pt-2.5">
        <div className="flex items-center gap-2">
          <svg viewBox="0 0 16 16" className="size-4 text-signal" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
            <path d="M1 9h3l1.5-5 3 9 2-6 1 2H15" />
          </svg>
          <span className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-bone">Arcade</span>
          <motion.span key={lv.level} initial={{ scale: 1.5 }} animate={{ scale: 1 }} className="num rounded bg-signal px-1.5 py-px text-[10px] font-bold text-ink" title={`${profile.xp.toLocaleString()} XP in total`}>
            LV {lv.level}
          </motion.span>
          {profile.streak > 0 && (
            <span className="num flex items-center gap-0.5 text-[11px] text-signal" title={`${profile.streak}-day streak`}>
              <svg viewBox="0 0 12 12" className="size-3" aria-hidden="true"><path d="M6 1c.5 2 2.8 3 2.8 5.8A2.8 2.8 0 016 9.6a2.8 2.8 0 01-2.8-2.8c0-1.3.7-2 1.2-2.6.1 1 .6 1.5 1.1 1.6C5.3 4.4 5.4 2.6 6 1z" fill="currentColor" /></svg>
              {profile.streak}d
            </span>
          )}
          <span className="flex-1" />
          <button onClick={() => setBadges((b) => !b)} aria-pressed={badges} title="Badges" className={`flex h-6 items-center gap-1 rounded px-1.5 font-mono text-[10.5px] ${badges ? "bg-raise text-bone" : "text-faint hover:bg-raise hover:text-bone"}`}>
            <svg viewBox="0 0 12 12" className="size-3" aria-hidden="true"><path d="M6 1l1.5 3 3.3.4-2.4 2.3.6 3.3L6 8.5 3 10l.6-3.3L1.2 4.4 4.5 4z" fill="currentColor" /></svg>
            {profile.badges.length}/{BADGES.length}
          </button>
          <button
            onClick={() => {
              setMuted(!profile.muted);
              if (profile.muted) window.setTimeout(() => sfx("tap"), 0);
            }}
            aria-label={profile.muted ? "Unmute sounds" : "Mute sounds"}
            className="grid size-6 place-items-center rounded text-faint hover:bg-raise hover:text-bone"
          >
            <svg viewBox="0 0 12 12" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
              <path d="M2 4.5h2L6.5 2.5v7L4 7.5H2z" fill="currentColor" />
              {profile.muted ? <path d="M8.5 4.5l2.5 3M11 4.5l-2.5 3" /> : <path d="M8.5 4a3 3 0 010 4M9.8 2.8a5 5 0 010 6.4" />}
            </svg>
          </button>
          <button onClick={() => setMin((m) => !m)} aria-label={min ? "Show games" : "Minimise"} className="grid size-6 place-items-center rounded text-faint hover:bg-raise hover:text-bone">
            <svg viewBox="0 0 12 12" className="size-3" aria-hidden="true"><path d={min ? "M2 8l4-4 4 4" : "M2 4l4 4 4-4"} fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
          </button>
          <button onClick={onClose} aria-label="Close arcade" className="grid size-6 place-items-center rounded text-faint hover:bg-raise hover:text-bone">
            <svg viewBox="0 0 12 12" className="size-3" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" strokeWidth="1.4" /></svg>
          </button>
        </div>
        <div className="mt-2 flex items-center gap-2" title={`${lv.into} / ${lv.need} XP to level ${lv.level + 1}`}>
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-graphite">
            <motion.div className="h-full rounded-full bg-signal shadow-[0_0_8px_#C6F432]" animate={{ width: `${(lv.into / lv.need) * 100}%` }} transition={{ type: "spring", stiffness: 120, damping: 20 }} />
          </div>
          <span className="num text-[10px] text-faint">
            {lv.into}/{lv.need} XP
          </span>
        </div>
      </header>

      {!min && (
        <>
          <nav className="grid grid-cols-4 border-b border-graphite" role="tablist">
            {GAMES.map((g) => (
              <button
                key={g.key}
                role="tab"
                aria-selected={game === g.key}
                onClick={() => {
                  setGame(g.key);
                  setBadges(false);
                  sfx("tick");
                }}
                className={`relative py-2.5 font-mono text-[10.5px] uppercase tracking-[0.08em] ${game === g.key ? "text-bone" : "text-faint hover:text-muted"}`}
              >
                {g.label}
                {game === g.key && <motion.span layoutId="arcade-tab" className="absolute inset-x-3 -bottom-px h-0.5 bg-signal" />}
              </button>
            ))}
          </nav>
          <p className="flex items-center justify-between px-4 pt-3 text-[12px] text-muted">
            <span>{GAMES.find((g) => g.key === game)!.blurb}</span>
            <span className="font-mono text-[9.5px] uppercase tracking-wider text-faint">no money</span>
          </p>
          <div className="relative h-[440px] px-4 pb-4 pt-2">
            {/* Call it stays mounted so a running 60 s call survives switching games. */}
            <div className={game === "call" ? "h-full" : "hidden"}>
              <CallIt />
            </div>
            {game === "dodge" && <LiqDodge />}
            {game === "reflex" && <Reflex />}
            {game === "math" && <VolMath />}
            <AnimatePresence>
              {badges && (
                <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }} className="absolute inset-0 z-30 overflow-y-auto bg-ink/97 px-4 pb-4 pt-3">
                  <div className="flex items-baseline justify-between">
                    <p className="font-mono text-[11px] font-bold uppercase tracking-[0.14em] text-bone">Badges</p>
                    <button onClick={() => setBadges(false)} className="text-[12px] text-faint hover:text-bone">Back to game</button>
                  </div>
                  <ul className="mt-3 grid grid-cols-2 gap-2">
                    {BADGES.map((b) => {
                      const got = profile.badges.includes(b.id);
                      return (
                        <li key={b.id} className={`rounded-lg border px-3 py-2.5 ${got ? "border-signal/50 bg-signal/[0.07]" : "border-graphite opacity-60"}`}>
                          <p className={`flex items-center gap-1.5 text-[12.5px] font-medium ${got ? "text-signal" : "text-muted"}`}>
                            <span aria-hidden="true">{got ? "★" : "☆"}</span>
                            {b.name}
                          </p>
                          <p className="mt-0.5 text-[11px] text-faint">{b.how}</p>
                        </li>
                      );
                    })}
                  </ul>
                  <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                    {[
                      ["Total XP", profile.xp.toLocaleString()],
                      ["Games played", profile.plays.toLocaleString()],
                      ["Best streak", `${profile.best.call}`],
                    ].map(([k, v]) => (
                      <div key={k} className="rounded-lg border border-graphite px-2 py-2">
                        <p className="font-mono text-[9px] uppercase tracking-wider text-faint">{k}</p>
                        <p className="num text-[15px] text-bone">{v}</p>
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </>
      )}

      {/* Toasts */}
      <div className="pointer-events-none absolute inset-x-3 top-14 z-40 flex flex-col items-center gap-1.5" aria-live="polite">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: -12, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ type: "spring", stiffness: 400, damping: 26 }}
              className={`w-full rounded-lg border px-3 py-2 shadow-xl shadow-black/60 ${t.kind === "level" ? "border-signal bg-signal text-ink" : "border-signal/50 bg-ink"}`}
            >
              <p className={`font-mono text-[11px] font-bold uppercase tracking-wider ${t.kind === "level" ? "text-ink" : "text-signal"}`}>
                {t.kind === "badge" ? "★ " : t.kind === "level" ? "▲ " : "◆ "}
                {t.title}
              </p>
              <p className={`text-[11.5px] ${t.kind === "level" ? "text-ink/75" : "text-muted"}`}>{t.sub}</p>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
