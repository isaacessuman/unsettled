"use client";
// Arcade meta-progression shared by every game: XP and levels, a daily streak, badges,
// per-game bests, toasts, screen shake and tiny synthesised sound effects.
// Everything stays in this browser. Just for fun: no money, no prizes.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

const KEY = "unsettled.arcade.v2";

export type GameId = "call" | "reflex" | "math" | "dodge";
export type Profile = {
  xp: number;
  streak: number;
  lastDay: string | null;
  plays: number;
  best: Record<GameId, number>;
  callWins: number;
  callPlays: number;
  badges: string[];
  muted: boolean;
};
const EMPTY: Profile = { xp: 0, streak: 0, lastDay: null, plays: 0, best: { call: 0, reflex: 0, math: 0, dodge: 0 }, callWins: 0, callPlays: 0, badges: [], muted: false };

export const BADGES: { id: string; name: string; how: string }[] = [
  { id: "first", name: "First tremor", how: "Finish any game" },
  { id: "call3", name: "Read the room", how: "Call it right 3 times in a row" },
  { id: "calldd", name: "Conviction", how: "Win a double-down call" },
  { id: "perfect", name: "Seismic reflexes", how: "Land a Perfect tap in Reflex" },
  { id: "reflexS", name: "Needle sharp", how: "Get an S grade in Reflex" },
  { id: "math200", name: "Quant brain", how: "Score 200+ in Vol math" },
  { id: "fire", name: "On fire", how: "Hit a 10× answer combo in Vol math" },
  { id: "dodge30", name: "Survivor", how: "Last 30 s in Liq Dodge" },
  { id: "orbs", name: "Funding farmer", how: "Collect 15 funding orbs in one run" },
  { id: "lvl5", name: "Regular", how: "Reach level 5" },
  { id: "streak3", name: "Habit", how: "Play on 3 days in a row" },
];

/** Level from total XP. Each level needs 25% more than the last, starting at 100. */
export function levelOf(xp: number) {
  let level = 1, need = 100, left = xp;
  while (left >= need) {
    left -= need;
    level++;
    need = Math.round(need * 1.25);
  }
  return { level, into: left, need };
}

export type Toast = { id: number; kind: "badge" | "level" | "best"; title: string; sub: string };
type Sfx = "tap" | "good" | "bad" | "combo" | "level" | "hit" | "orb" | "tick";

type Ctx = {
  profile: Profile;
  ready: boolean;
  award: (xp: number) => void;
  unlock: (id: string) => void;
  /** Call once when a round ends. Returns true when it's a new best for that game. */
  finish: (game: GameId, score: number, higherIsBetter?: boolean) => boolean;
  patch: (f: (p: Profile) => Profile) => void;
  sfx: (s: Sfx, step?: number) => void;
  shake: (power?: number) => void;
  toasts: Toast[];
  setMuted: (m: boolean) => void;
};
const ArcadeCtx = createContext<Ctx | null>(null);
export const useArcade = () => {
  const c = useContext(ArcadeCtx);
  if (!c) throw new Error("useArcade outside ArcadeProvider");
  return c;
};

const today = () => new Date().toLocaleDateString("en-CA");
const yesterday = () => new Date(Date.now() - 86_400_000).toLocaleDateString("en-CA");

export function ArcadeProvider({ children, onShake }: { children: React.ReactNode; onShake: (power: number) => void }) {
  const [profile, setProfile] = useState<Profile>(EMPTY);
  const [ready, setReady] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const audio = useRef<AudioContext | null>(null);
  const prof = useRef(profile);
  const tid = useRef(0);

  useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        const s = JSON.parse(localStorage.getItem(KEY) ?? "null");
        if (s) setProfile({ ...EMPTY, ...s, best: { ...EMPTY.best, ...(s.best ?? {}) } });
      } catch {}
      setReady(true);
    }, 0);
    return () => window.clearTimeout(id);
  }, []);
  useEffect(() => {
    prof.current = profile;
    if (!ready) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(profile));
    } catch {}
  }, [profile, ready]);

  const toast = useCallback((t: Omit<Toast, "id">) => {
    const id = ++tid.current;
    setToasts((ts) => [...ts.slice(-2), { ...t, id }]);
    window.setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), 3200);
  }, []);

  const sfx = useCallback((s: Sfx, step = 0) => {
    if (prof.current.muted || typeof window === "undefined") return;
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      audio.current ??= new AC();
      const ac = audio.current;
      if (ac.state === "suspended") void ac.resume();
      const t0 = ac.currentTime;
      const tone = (freq: number, at: number, dur: number, type: OscillatorType = "sine", vol = 0.06, to?: number) => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = type;
        o.frequency.setValueAtTime(freq, t0 + at);
        if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + at + dur);
        g.gain.setValueAtTime(0.0001, t0 + at);
        g.gain.exponentialRampToValueAtTime(vol, t0 + at + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
        o.connect(g).connect(ac.destination);
        o.start(t0 + at);
        o.stop(t0 + at + dur + 0.02);
      };
      if (s === "tap") tone(520, 0, 0.06, "triangle", 0.05);
      if (s === "tick") tone(1200, 0, 0.03, "square", 0.015);
      if (s === "good") {
        tone(660, 0, 0.09, "triangle");
        tone(990, 0.07, 0.14, "triangle");
      }
      if (s === "orb") tone(880 + step * 40, 0, 0.12, "sine", 0.05, 1760 + step * 40);
      if (s === "combo") [0, 4, 7, 12].slice(0, 2 + Math.min(2, step)).forEach((n, i) => tone(523 * 2 ** ((n + step) / 12), i * 0.05, 0.1, "triangle", 0.05));
      if (s === "bad") tone(220, 0, 0.22, "sawtooth", 0.04, 110);
      if (s === "hit") {
        tone(140, 0, 0.35, "sawtooth", 0.07, 40);
        tone(90, 0.02, 0.4, "square", 0.04, 30);
      }
      if (s === "level") [0, 4, 7, 12, 16].forEach((n, i) => tone(523 * 2 ** (n / 12), i * 0.07, 0.18, "triangle", 0.06));
    } catch {}
  }, []);

  const unlock = useCallback(
    (id: string) => {
      if (prof.current.badges.includes(id)) return;
      const b = BADGES.find((x) => x.id === id);
      if (!b) return;
      prof.current = { ...prof.current, badges: [...prof.current.badges, id] };
      setProfile(prof.current);
      toast({ kind: "badge", title: `Badge unlocked: ${b.name}`, sub: b.how });
    },
    [toast],
  );

  const award = useCallback(
    (xp: number) => {
      if (xp <= 0) return;
      const before = levelOf(prof.current.xp).level;
      prof.current = { ...prof.current, xp: prof.current.xp + Math.round(xp) };
      setProfile(prof.current);
      const after = levelOf(prof.current.xp).level;
      if (after > before) {
        toast({ kind: "level", title: `Level ${after}`, sub: "Keep the streak going" });
        sfx("level");
        if (after >= 5) unlock("lvl5");
      }
    },
    [toast, sfx, unlock],
  );

  const finish = useCallback(
    (game: GameId, score: number, higherIsBetter = true) => {
      const p = prof.current;
      const d = today();
      const streak = p.lastDay === d ? p.streak : p.lastDay === yesterday() ? p.streak + 1 : 1;
      const old = p.best[game];
      const isBest = score > 0 && (old === 0 || (higherIsBetter ? score > old : score < old));
      prof.current = { ...p, plays: p.plays + 1, lastDay: d, streak, best: isBest ? { ...p.best, [game]: score } : p.best };
      setProfile(prof.current);
      unlock("first");
      if (streak >= 3) unlock("streak3");
      if (isBest && old > 0) toast({ kind: "best", title: "New personal best!", sub: `${score.toLocaleString()} beats ${old.toLocaleString()}` });
      return isBest;
    },
    [unlock, toast],
  );

  const patch = useCallback((f: (p: Profile) => Profile) => {
    prof.current = f(prof.current);
    setProfile(prof.current);
  }, []);
  const setMuted = useCallback((m: boolean) => patch((p) => ({ ...p, muted: m })), [patch]);

  const value = useMemo<Ctx>(() => ({ profile, ready, award, unlock, finish, patch, sfx, shake: (p = 1) => onShake(p), toasts, setMuted }), [profile, ready, award, unlock, finish, patch, sfx, onShake, toasts, setMuted]);
  return <ArcadeCtx.Provider value={value}>{children}</ArcadeCtx.Provider>;
}
