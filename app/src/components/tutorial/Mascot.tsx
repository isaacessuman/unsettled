"use client";
import { motion } from "motion/react";

export type Mood = "happy" | "think" | "sad" | "cheer" | "wave";

/**
 * Tremor, the tutorial guide: a little lime pebble with a seismograph antenna.
 * Original character; moods change the eyes, mouth and the antenna trace.
 */
export function Mascot({ mood = "happy", size = 96, className = "" }: { mood?: Mood; size?: number; className?: string }) {
  const eyeY = mood === "sad" ? 54 : 50;
  const bob = mood === "cheer" ? { y: [0, -10, 0], rotate: [0, -4, 4, 0] } : { y: [0, -3, 0] };
  return (
    <motion.svg
      viewBox="0 0 120 120"
      width={size}
      height={size}
      className={className}
      animate={bob}
      transition={{ duration: mood === "cheer" ? 0.7 : 2.6, repeat: Infinity, ease: "easeInOut" }}
      aria-hidden="true"
    >
      {/* shadow */}
      <ellipse cx="60" cy="112" rx="30" ry="5" fill="#000" opacity="0.35" />
      {/* antenna with a little quake trace */}
      <path d="M60 22 V10" stroke="#9FCC1F" strokeWidth="3" strokeLinecap="round" />
      <motion.path
        d={mood === "cheer" ? "M44 10 h8 l3 -8 l5 16 l4 -12 l3 4 h9" : mood === "sad" ? "M44 10 h32" : "M44 10 h10 l3 -4 l3 8 l3 -4 h13"}
        fill="none"
        stroke="#C6F432"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* body */}
      <path d="M60 22c26 0 42 18 42 44 0 24-17 40-42 40S18 90 18 66c0-26 16-44 42-44z" fill="#C6F432" />
      <path d="M60 22c26 0 42 18 42 44 0 24-17 40-42 40S18 90 18 66c0-26 16-44 42-44z" fill="url(#tremor-shade)" />
      <defs>
        <radialGradient id="tremor-shade" cx="0.35" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#fff" stopOpacity="0.28" />
          <stop offset="0.55" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#3d5200" stopOpacity="0.35" />
        </radialGradient>
      </defs>
      {/* belly crack */}
      <path d="M50 92 l5 -6 l4 5 l5 -7 l5 6" fill="none" stroke="#7FA30F" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" opacity="0.7" />
      {/* eyes */}
      {mood === "cheer" ? (
        <>
          <path d="M38 52 q7 -9 14 0" fill="none" stroke="#0B0B0F" strokeWidth="4" strokeLinecap="round" />
          <path d="M68 52 q7 -9 14 0" fill="none" stroke="#0B0B0F" strokeWidth="4" strokeLinecap="round" />
        </>
      ) : (
        <motion.g animate={{ scaleY: [1, 1, 0.1, 1] }} transition={{ duration: 4, times: [0, 0.92, 0.96, 1], repeat: Infinity }} style={{ transformOrigin: `60px ${eyeY}px` }}>
          <circle cx="45" cy={eyeY} r="10" fill="#F2F0EA" />
          <circle cx="75" cy={eyeY} r="10" fill="#F2F0EA" />
          <circle cx={mood === "think" ? 49 : 47} cy={mood === "think" ? eyeY - 3 : eyeY + 1} r="5" fill="#0B0B0F" />
          <circle cx={mood === "think" ? 79 : 77} cy={mood === "think" ? eyeY - 3 : eyeY + 1} r="5" fill="#0B0B0F" />
          <circle cx="49" cy={eyeY - 2} r="1.6" fill="#fff" />
          <circle cx="79" cy={eyeY - 2} r="1.6" fill="#fff" />
        </motion.g>
      )}
      {mood === "sad" && (
        <>
          <path d="M36 40 l12 4" stroke="#0B0B0F" strokeWidth="3" strokeLinecap="round" />
          <path d="M84 40 l-12 4" stroke="#0B0B0F" strokeWidth="3" strokeLinecap="round" />
        </>
      )}
      {/* mouth */}
      {mood === "sad" ? (
        <path d="M50 76 q10 -8 20 0" fill="none" stroke="#0B0B0F" strokeWidth="3.5" strokeLinecap="round" />
      ) : mood === "think" ? (
        <path d="M54 74 h12" stroke="#0B0B0F" strokeWidth="3.5" strokeLinecap="round" />
      ) : (
        <path d="M46 70 q14 16 28 0 z" fill="#0B0B0F" />
      )}
      {mood !== "sad" && mood !== "think" && <path d="M54 76 q6 4 12 0" fill="#FF7A7A" />}
      {/* cheeks */}
      <circle cx="34" cy="66" r="5" fill="#FF7A7A" opacity="0.35" />
      <circle cx="86" cy="66" r="5" fill="#FF7A7A" opacity="0.35" />
      {/* wave arm */}
      {mood === "wave" && (
        <motion.path d="M100 62 q12 -6 10 -20" stroke="#C6F432" strokeWidth="8" strokeLinecap="round" fill="none" animate={{ rotate: [0, 18, 0, 18, 0] }} transition={{ duration: 1.4, repeat: Infinity, repeatDelay: 1 }} style={{ transformOrigin: "100px 62px" }} />
      )}
    </motion.svg>
  );
}

/** Speech bubble next to Tremor. */
export function Bubble({ children, side = "right" }: { children: React.ReactNode; side?: "left" | "right" }) {
  return (
    <div className={`relative rounded-2xl border-2 border-graphite bg-panel px-4 py-3 text-[15px] leading-snug text-bone ${side === "right" ? "ml-2" : "mr-2"}`}>
      <span className={`absolute top-1/2 size-3 -translate-y-1/2 rotate-45 border-graphite bg-panel ${side === "right" ? "-left-[8px] border-b-2 border-l-2" : "-right-[8px] border-r-2 border-t-2"}`} />
      {children}
    </div>
  );
}
