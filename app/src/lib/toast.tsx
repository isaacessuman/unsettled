"use client";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { explorerTx } from "./config";

type Toast = { id: number; kind: "pending" | "ok" | "error"; title: string; detail?: string; sig?: string };
type Ctx = { push: (t: Omit<Toast, "id">) => number; update: (id: number, t: Partial<Toast>) => void };
const ToastCtx = createContext<Ctx | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);
  const schedule = useCallback((id: number, kind: Toast["kind"]) => {
    if (kind !== "pending") setTimeout(() => dismiss(id), kind === "error" ? 9000 : 6000);
  }, [dismiss]);
  const push = useCallback((t: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    setToasts((ts) => [...ts.slice(-3), { ...t, id }]);
    schedule(id, t.kind);
    return id;
  }, [schedule]);
  const update = useCallback((id: number, t: Partial<Toast>) => {
    setToasts((ts) => ts.map((x) => (x.id === id ? { ...x, ...t } : x)));
    if (t.kind) schedule(id, t.kind);
  }, [schedule]);

  return (
    <ToastCtx.Provider value={{ push, update }}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4 sm:items-end sm:pr-6" aria-live="polite">
        <AnimatePresence initial={false}>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 16, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={{ type: "spring", stiffness: 420, damping: 32 }}
              className="pointer-events-auto w-full max-w-sm rounded-xl border border-graphite bg-panel/95 p-3.5 shadow-2xl shadow-black/50 backdrop-blur"
            >
              <div className="flex items-start gap-3">
                <span className="mt-1.5 flex size-2 shrink-0">
                  {t.kind === "pending" && <span className="size-2 animate-ping rounded-full bg-bone/60" />}
                  {t.kind === "ok" && <span className="size-2 rounded-full bg-signal" />}
                  {t.kind === "error" && <span className="size-2 rounded-full bg-alert" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-bone">{t.title}</p>
                  {t.detail && <p className="mt-0.5 text-xs leading-relaxed text-muted break-words">{t.detail}</p>}
                  {t.sig && (
                    <a href={explorerTx(t.sig)} target="_blank" rel="noreferrer" className="mt-1 inline-block font-mono text-xs text-signal hover:underline">
                      View transaction ↗
                    </a>
                  )}
                </div>
                <button onClick={() => dismiss(t.id)} className="text-faint hover:text-bone" aria-label="Dismiss">
                  ×
                </button>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  const c = useContext(ToastCtx);
  if (!c) throw new Error("useToast outside ToastProvider");
  return c;
}
