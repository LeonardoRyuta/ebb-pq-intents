import { useSyncExternalStore } from "react";

/** Whether the signer modal is open. The header chip and the Trade/Vault buttons both open it. */
let open = false;
const subs = new Set<() => void>();

export function setSignerModal(v: boolean) {
  if (open === v) return;
  open = v;
  for (const s of subs) s();
}

export const openSignerModal = () => setSignerModal(true);

export function useSignerModal(): boolean {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => open,
  );
}
