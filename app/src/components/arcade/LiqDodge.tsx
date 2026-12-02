"use client";
// Liq Dodge: you're a position riding the seismograph. Steer through the gaps in the red
// liquidation candles, grab lime funding orbs, and scrape past walls for near-miss bonuses.
// It speeds up the longer you survive. One touch and you're liquidated.
import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useArcade } from "./meta";
import { BigBtn, Float, gradeOf, Stat, Summary, type Grade } from "./ui";

type Wall = { x: number; gapY: number; gapH: number; w: number; passed: boolean };
type Orb = { x: number; y: number; taken: boolean; t: number };
type Part = { x: number; y: number; vx: number; vy: number; life: number; c: string };

const R = 6;

function burst(parts: Part[], x: number, y: number, c: string, n: number, sp: number) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = sp * (0.4 + Math.random());
    parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, c });
  }
}

export function LiqDodge() {
  const { award, unlock, finish, sfx, shake, profile } = useArcade();
  const cv = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<"idle" | "run" | "done">("idle");
  const [hud, setHud] = useState({ score: 0, secs: 0, orbs: 0, near: 0 });
  const [pop, setPop] = useState<{ n: number; text: string; tone: "signal" | "bone" } | null>(null);
  const [end, setEnd] = useState<{ grade: Grade; best: boolean; xp: number; score: number; secs: number; orbs: number; near: number } | null>(null);
  const g = useRef({ y: 0.5, ty: 0.5, key: 0, t: 0, dist: 0, nextWall: 0, walls: [] as Wall[], orbs: [] as Orb[], parts: [] as Part[], trail: [] as number[], orbN: 0, near: 0, bonus: 0, dead: false, shakeT: 0, last: 0 });
  const reduce = useRef(false);

  useEffect(() => {
    reduce.current = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  }, []);

  const start = useCallback(() => {
    Object.assign(g.current, { y: 0.5, ty: 0.5, key: 0, t: 0, dist: 0, nextWall: 260, walls: [], orbs: [], parts: [], trail: [], orbN: 0, near: 0, bonus: 0, dead: false, shakeT: 0, last: performance.now() });
    setHud({ score: 0, secs: 0, orbs: 0, near: 0 });
    setPop(null);
    setEnd(null);
    setPhase("run");
    sfx("tap");
  }, [sfx]);

  const die = useCallback(() => {
    const s = g.current;
    const score = Math.round(s.dist / 10 + s.bonus);
    const secs = Math.floor(s.t);
    const grade = gradeOf(score, [1400, 800, 350]);
    const xp = Math.round(score / 12) + s.orbN * 2;
    const best = finish("dodge", score);
    award(xp);
    if (s.t >= 30) unlock("dodge30");
    window.setTimeout(() => {
      setEnd({ grade, best, xp, score, secs, orbs: s.orbN, near: s.near });
      setPhase("done");
    }, 750);
  }, [award, finish, unlock]);

  // Keys: ↑/↓ or W/S to steer, Space/↑ to start.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement | null;
      if (tgt && ["INPUT", "TEXTAREA", "SELECT"].includes(tgt.tagName)) return;
      const up = e.code === "ArrowUp" || e.code === "KeyW", dn = e.code === "ArrowDown" || e.code === "KeyS";
      if (phase !== "run") {
        if ((up || e.code === "Space") && phase === "idle") {
          e.preventDefault();
          start();
        }
        return;
      }
      if (up || dn) {
        e.preventDefault();
        g.current.key = up ? -1 : 1;
      }
    };
    const upk = (e: KeyboardEvent) => {
      if (["ArrowUp", "KeyW", "ArrowDown", "KeyS"].includes(e.code)) g.current.key = 0;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", upk);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", upk);
    };
  }, [phase, start]);

  useEffect(() => {
    const c = cv.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    let raf = 0, hudTick = 0;
    const s = g.current;
    s.last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - s.last) / 1000);
      s.last = now;
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth, h = c.clientHeight;
      if (c.width !== Math.round(w * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      const px = w * 0.24;
      const running = phase === "run" && !s.dead;
      const speed = 150 + Math.min(270, s.t * 7);

      if (running) {
        s.t += dt;
        s.dist += speed * dt;
        if (s.key) s.ty = Math.min(0.96, Math.max(0.04, s.ty + s.key * dt * 1.5));
        s.y += (s.ty - s.y) * Math.min(1, dt * 14);
        // Spawn walls by distance; gaps shrink as you go.
        s.nextWall -= speed * dt;
        if (s.nextWall <= 0) {
          const gapH = Math.max(0.24, 0.48 - s.t * 0.006) * h;
          const lastGap = s.walls.length ? s.walls[s.walls.length - 1].gapY : h / 2;
          const reach = Math.min(h * 0.38, 90 + s.t * 2);
          const gapY = Math.min(h - gapH / 2 - 8, Math.max(gapH / 2 + 8, lastGap + (Math.random() - 0.5) * 2 * reach));
          s.walls.push({ x: w + 30, gapY, gapH, w: 16 + Math.random() * 10, passed: false });
          if (Math.random() < 0.6) s.orbs.push({ x: w + 30 + 110 + Math.random() * 40, y: Math.min(h - 14, Math.max(14, gapY + (Math.random() - 0.5) * gapH * 0.8)), taken: false, t: 0 });
          s.nextWall = Math.max(170, 280 - s.t * 2.5) + Math.random() * 70;
        }
      }
      const move = running ? speed * dt : 0;
      for (const wl of s.walls) wl.x -= move;
      for (const o of s.orbs) {
        o.x -= move;
        o.t += dt;
      }
      s.walls = s.walls.filter((wl) => wl.x > -40);
      s.orbs = s.orbs.filter((o) => o.x > -20 && !(o.taken && o.t > 0.4));
      const py = s.y * h;
      if (running) {
        s.trail.push(py);
        if (s.trail.length > Math.ceil(px / 2)) s.trail.shift();
      }

      if (running) {
        for (const wl of s.walls) {
          const inX = px + R > wl.x && px - R < wl.x + wl.w;
          const top = wl.gapY - wl.gapH / 2, bot = wl.gapY + wl.gapH / 2;
          if (inX && (py - R < top || py + R > bot)) {
            s.dead = true;
            s.shakeT = reduce.current ? 0 : 0.35;
            burst(s.parts, px, py, "#FF4D4D", 40, 220);
            burst(s.parts, px, py, "#F2F0EA", 14, 140);
            sfx("hit");
            shake(1.6);
            die();
            break;
          }
          if (!wl.passed && wl.x + wl.w < px - R) {
            wl.passed = true;
            const edge = Math.min(Math.abs(py - top), Math.abs(bot - py));
            if (edge < 16) {
              s.near++;
              s.bonus += 15;
              setPop({ n: now, text: "NEAR MISS +15", tone: "bone" });
              sfx("tick");
            }
          }
        }
        for (const o of s.orbs) {
          if (!o.taken && Math.hypot(o.x - px, o.y - py) < R + 9) {
            o.taken = true;
            o.t = 0;
            s.orbN++;
            s.bonus += 25;
            burst(s.parts, o.x, o.y, "#C6F432", 14, 120);
            sfx("orb", Math.min(12, s.orbN));
            setPop({ n: now, text: `FUNDING +25`, tone: "signal" });
            if (s.orbN >= 15) unlock("orbs");
          }
        }
      }
      for (const p of s.parts) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 300 * dt;
        p.life -= dt * 1.4;
      }
      s.parts = s.parts.filter((p) => p.life > 0);
      if (s.shakeT > 0) s.shakeT -= dt;

      // ---- draw
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (s.shakeT > 0) ctx.translate((Math.random() - 0.5) * 10 * s.shakeT * 3, (Math.random() - 0.5) * 10 * s.shakeT * 3);
      const off = (s.dist * 0.5) % 22;
      ctx.strokeStyle = "rgba(242,240,234,0.045)";
      ctx.lineWidth = 1;
      for (let gx = -off; gx < w; gx += 22) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, h);
        ctx.stroke();
      }
      for (let gy = 0; gy < h; gy += 22) {
        ctx.beginPath();
        ctx.moveTo(0, gy + 0.5);
        ctx.lineTo(w, gy + 0.5);
        ctx.stroke();
      }
      for (const wl of s.walls) {
        const top = wl.gapY - wl.gapH / 2, bot = wl.gapY + wl.gapH / 2;
        const cx = wl.x + wl.w / 2;
        ctx.strokeStyle = "rgba(255,77,77,0.55)";
        ctx.beginPath();
        ctx.moveTo(cx, top);
        ctx.lineTo(cx, top + 10);
        ctx.moveTo(cx, bot);
        ctx.lineTo(cx, bot - 10);
        ctx.stroke();
        ctx.shadowColor = "#FF4D4D";
        ctx.shadowBlur = 10;
        ctx.fillStyle = "#FF4D4D";
        ctx.fillRect(wl.x, -2, wl.w, top + 2);
        ctx.fillRect(wl.x, bot, wl.w, h - bot + 2);
        ctx.shadowBlur = 0;
        ctx.fillStyle = "rgba(11,11,15,0.35)";
        ctx.fillRect(wl.x + wl.w * 0.55, -2, wl.w * 0.45, top + 2);
        ctx.fillRect(wl.x + wl.w * 0.55, bot, wl.w * 0.45, h - bot + 2);
      }
      for (const o of s.orbs) {
        const a = o.taken ? Math.max(0, 1 - o.t / 0.4) : 1;
        const r = 6 + Math.sin(o.t * 6) * 1.2 + (o.taken ? o.t * 30 : 0);
        ctx.globalAlpha = a;
        ctx.shadowColor = "#C6F432";
        ctx.shadowBlur = 14;
        ctx.fillStyle = "#C6F432";
        ctx.beginPath();
        ctx.arc(o.x, o.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
      }
      // Seismograph trail behind the player.
      if (s.trail.length > 1) {
        ctx.strokeStyle = s.dead ? "#FF4D4D" : "#C6F432";
        ctx.lineWidth = 2;
        ctx.shadowColor = "#C6F432";
        ctx.shadowBlur = s.dead ? 0 : 8;
        ctx.beginPath();
        const n = s.trail.length;
        s.trail.forEach((ty, i) => {
          const x = px - (n - 1 - i) * 2;
          const jitter = (Math.sin(i * 1.7 + s.dist * 0.05) * 1.5);
          if (i) ctx.lineTo(x, ty + jitter);
          else ctx.moveTo(x, ty + jitter);
        });
        ctx.stroke();
        ctx.shadowBlur = 0;
      }
      if (!s.dead) {
        ctx.fillStyle = "#0B0B0F";
        ctx.strokeStyle = "#C6F432";
        ctx.lineWidth = 2.5;
        ctx.shadowColor = "#C6F432";
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.arc(px, py, R, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.shadowBlur = 0;
      }
      for (const p of s.parts) {
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = p.c;
        ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
      }
      ctx.globalAlpha = 1;

      if (running && now - hudTick > 100) {
        hudTick = now;
        setHud({ score: Math.round(s.dist / 10 + s.bonus), secs: Math.floor(s.t), orbs: s.orbN, near: s.near });
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [phase, die, sfx, shake, unlock]);

  if (phase === "done" && end) {
    return (
      <Summary
        title="Liq Dodge · liquidated"
        grade={end.grade}
        score={end.score.toLocaleString()}
        isBest={end.best}
        xp={end.xp}
        onAgain={start}
        verdict={end.grade === "S" ? "Untouchable. The insurance fund salutes you." : end.secs < 10 ? "Liquidated early. Stay in the middle of the gaps." : "Grab funding orbs and scrape walls for bonus points."}
        stats={[
          ["Survived", `${end.secs}s`],
          ["Funding orbs", String(end.orbs)],
          ["Near misses", String(end.near)],
        ]}
      />
    );
  }

  return (
    <div className="relative flex h-full flex-col">
      <div
        onPointerDown={(e) => {
          if (phase === "idle") start();
          (e.currentTarget as HTMLDivElement).setPointerCapture?.(e.pointerId);
          const r = e.currentTarget.getBoundingClientRect();
          g.current.ty = Math.min(0.96, Math.max(0.04, (e.clientY - r.top) / r.height));
        }}
        onPointerMove={(e) => {
          if (e.pointerType !== "mouse" && e.buttons === 0) return;
          const r = e.currentTarget.getBoundingClientRect();
          g.current.ty = Math.min(0.96, Math.max(0.04, (e.clientY - r.top) / r.height));
        }}
        role="application"
        aria-label="Liq Dodge game area. Move the pointer or use the up and down keys."
        className="relative mt-1 h-64 w-full cursor-none touch-none overflow-hidden rounded-lg border border-graphite bg-panel"
      >
        <canvas ref={cv} className="absolute inset-0 size-full" />
        {phase === "idle" && (
          <div className="absolute inset-0 grid cursor-pointer place-items-center bg-ink/55 px-6 text-center backdrop-blur-[1px]">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-signal">Dodge the liquidation candles</p>
              <p className="mt-1.5 text-[12px] text-muted">Move your mouse or finger, or use ↑ ↓ / W S. Grab lime funding orbs. Click or press Space to start.</p>
            </div>
          </div>
        )}
        <div className="pointer-events-none absolute left-2 top-2 flex gap-1.5">
          <span className="num rounded bg-ink/80 px-1.5 py-0.5 text-[11px] text-bone">{hud.score.toLocaleString()}</span>
          {phase === "run" && <span className="num rounded bg-ink/80 px-1.5 py-0.5 text-[11px] text-faint">{hud.secs}s</span>}
        </div>
        <AnimatePresence>{pop && phase === "run" && <Float key={pop.n} text={pop.text} tone={pop.tone} x="60%" y="20%" />}</AnimatePresence>
      </div>
      <div className="mt-3 flex flex-1 flex-col justify-center">
        {phase === "run" ? (
          <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-center text-[12.5px] text-muted">
            Speed rises every second. Near misses score +15.
          </motion.p>
        ) : (
          <BigBtn onClick={start}>Start run</BigBtn>
        )}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <Stat k="Score" v={hud.score.toLocaleString()} hi={phase === "run"} />
        <Stat k="Orbs" v={hud.orbs} pop={hud.orbs} hi={hud.orbs > 0} />
        <Stat k="Best" v={profile.best.dodge.toLocaleString()} />
      </div>
    </div>
  );
}
