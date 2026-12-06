import { useEffect, useRef, useState } from "react";

/** One `aya open` for `dir`; its identity tells a request still at the head after it ran from the next one for the same directory. */
type OpenRequest = { dir: string };

export function useOpenQueue(didBootstrap: boolean) {
  // Handle "open this directory" requests from main — fired by `aya <dir>`
  // CLI invocations and the initial argv. Subscribed once; uses a ref to
  // always see the latest projects + handlers without resubscribing. The
  // preload holds opens sent before this subscribes and hands them over here.
  //
  // The IPC can arrive on `did-finish-load`, which is BEFORE the bootstrap
  // useEffect has populated projects state. If we processed it then, the
  // "find by directory" check sees an empty list and falls through to
  // auto-create — producing a duplicate next to whatever bootstrap loads.
  // So requests queue until bootstrap signals ready, then run one at a time.
  const openProjectRef = useRef<(dir: string) => Promise<void>>(async () => {});
  const [openQueue, setOpenQueue] = useState<OpenRequest[]>([]);
  const startedOpenRef = useRef<OpenRequest | null>(null);
  // Opens the page finished but whose project state the writer below has not saved:
  // main sends them again after a reload until this page says they are on disk.
  const unsavedOpensRef = useRef<string[]>([]);
  const [unsavedOpensTick, setUnsavedOpensTick] = useState(0);
  useEffect(() => {
    return window.aya.onOpenProject((dir) => {
      setOpenQueue((queue) => [...queue, { dir }]);
    });
  }, []);

  // Drain the open-project queue once bootstrap commits. Running this in a
  // useEffect (not inline after setDidBootstrap) guarantees React has flushed
  // setProjects → projectsRef.current before the handler tries to match by
  // directory. Without this gate the drain raced the commit and "aya <known
  // project path>" auto-created a duplicate, hitting the slug-collision error.
  // One open per commit for the same reason: two concurrent opens each built on
  // the same stale project list, and the second dropped the first. The head stays
  // in the queue until it is done, so a commit made before then (its effect can
  // run after the open finished) must not start it again: each run removes a head.
  useEffect(() => {
    const head = openQueue[0];
    if (!didBootstrap || !head || startedOpenRef.current === head) return;
    startedOpenRef.current = head;
    const { dir } = head;
    // Only a finished open is confirmed to main: a failed one is sent again after a reload.
    void openProjectRef.current(dir).then(() => {
      unsavedOpensRef.current.push(dir);
      setUnsavedOpensTick((tick) => tick + 1);
    }, (err) => {
      console.warn(`[aya] could not open ${dir}:`, err);
      window.aya.openProjectFailed(dir);
    }).finally(() => {
      setOpenQueue((queue) => queue.slice(1));
    });
  }, [didBootstrap, openQueue]);

  return { openProjectRef, unsavedOpensRef, unsavedOpensTick };
}
