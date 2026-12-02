// Tiny WebAudio sound effects for the tutorial. Created on first use (after a user gesture).
let ctx: AudioContext | null = null;
let muted = false;

export function setMuted(m: boolean) {
  muted = m;
}

function ac() {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const A = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!A) return null;
    ctx = new A();
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

function tone(freq: number, at: number, dur: number, type: OscillatorType = "sine", gain = 0.12) {
  const c = ac();
  if (!c || muted) return;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, c.currentTime + at);
  g.gain.setValueAtTime(0, c.currentTime + at);
  g.gain.linearRampToValueAtTime(gain, c.currentTime + at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + at + dur);
  o.connect(g).connect(c.destination);
  o.start(c.currentTime + at);
  o.stop(c.currentTime + at + dur + 0.02);
}

export const sfx = {
  tap: () => tone(660, 0, 0.05, "triangle", 0.05),
  correct: () => {
    tone(784, 0, 0.12, "sine", 0.14);
    tone(1175, 0.09, 0.22, "sine", 0.14);
  },
  wrong: () => {
    tone(196, 0, 0.18, "square", 0.05);
    tone(147, 0.12, 0.26, "square", 0.05);
  },
  combo: () => [880, 1109, 1319, 1760].forEach((f, i) => tone(f, i * 0.06, 0.14, "triangle", 0.09)),
  complete: () => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, i * 0.1, 0.3, "triangle", 0.1)),
  match: () => tone(988, 0, 0.09, "sine", 0.1),
};
