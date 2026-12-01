"use client";
import { useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Small info tooltip. Rendered in a portal with fixed positioning so it isn't
 * clipped by scrolling containers; opens on hover and on keyboard focus.
 */
export function Tooltip({ text, children }: { text: string; children?: ReactNode }) {
  const id = useId();
  const ref = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number; below: boolean } | null>(null);

  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const below = r.top < 90;
    const x = Math.min(Math.max(r.left + r.width / 2, 132), window.innerWidth - 132);
    setPos({ x, y: below ? r.bottom + 8 : r.top - 8, below });
  };
  const hide = () => setPos(null);

  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-describedby={pos ? id : undefined}
        aria-label={children ? undefined : "More info"}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={(e) => {
          e.preventDefault();
          if (pos) hide();
          else show();
        }}
        className="inline-flex cursor-help items-center text-faint transition hover:text-muted"
      >
        {children ?? (
          <svg viewBox="0 0 16 16" className="size-3" aria-hidden="true">
            <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
            <path d="M8 7.2v4M8 4.9v.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        )}
      </button>
      {pos &&
        createPortal(
          <div
            id={id}
            role="tooltip"
            style={{ left: pos.x, top: pos.y, transform: `translate(-50%, ${pos.below ? "0" : "-100%"})` }}
            className="pointer-events-none fixed z-[60] w-max max-w-60 rounded-lg border border-graphite bg-raise px-2.5 py-1.5 text-[12px] font-normal normal-case leading-snug tracking-normal text-bone shadow-xl shadow-black/40"
          >
            {text}
          </div>,
          document.body,
        )}
    </>
  );
}
