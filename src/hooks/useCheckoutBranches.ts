import { useEffect, useRef, useState } from "react";
import type { CheckoutBranch } from "../../shared/ipc-types";
import { pollVisible } from "../poll-visible";

/** How often the project tree re-reads its terminals' branches (a checkout or a cd shows up within this). */
export const CHECKOUT_BRANCH_POLL_MS = 10_000;

/** The branch of each directory, re-read while the window is visible. Directories are local paths; a list that
 *  only changes order reuses the running poll. */
export function useCheckoutBranches(directories: readonly string[], enabled: boolean): Record<string, CheckoutBranch> {
  const [branches, setBranches] = useState<Record<string, CheckoutBranch>>({});
  const key = enabled ? [...new Set(directories)].sort().join("\n") : "";
  const keyRef = useRef(key);
  keyRef.current = key;
  useEffect(() => {
    if (!key) { setBranches({}); return; }
    const list = key.split("\n");
    let live = true;
    const stop = pollVisible(() => {
      void window.aya.getCheckoutBranches(list).then(next => {
        if (!live || keyRef.current !== key) return;
        setBranches(prev => JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
      }).catch(() => {});
    }, CHECKOUT_BRANCH_POLL_MS, { aligned: true });
    return () => { live = false; stop(); };
  }, [key]);
  return branches;
}
