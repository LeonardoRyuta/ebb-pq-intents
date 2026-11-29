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

/** Popover sheet: ink border on paper, no shadow. */
export const POPOVER = "absolute right-0 top-11 z-40 border border-ink bg-sheet p-4 text-[13.5px] leading-relaxed";
