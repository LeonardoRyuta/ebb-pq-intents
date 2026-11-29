import { useEffect, useRef } from "react";

/** Close a popover on an outside click or Escape. Attach the returned ref to the popover's wrapper. */
export function useDismiss(open: boolean, setOpen: (v: boolean) => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, setOpen]);
  return ref;
}

/** Popover card under a header chip. */
export const POPOVER = "rise absolute right-0 top-12 z-40 rounded-2xl bg-s2 p-4 text-[13.5px] leading-relaxed shadow-[0_12px_40px_rgba(0,0,0,.5)]";
