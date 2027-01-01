import { useEffect, useRef } from "react";

export function usePolling(callback, intervalMs, enabled = true) {
  const savedCallback = useRef(callback);

  useEffect(() => {
    savedCallback.current = callback;
  }, [callback]);

  useEffect(() => {
    if (!enabled || intervalMs <= 0) return undefined;
    let active = true;
    let timerId = null;

    const run = async () => {
      if (!active) return;
      try {
        await savedCallback.current();
      } catch {
        // callers normally handle errors; swallow here to keep schedule alive
      } finally {
        if (active) {
          timerId = setTimeout(run, intervalMs);
        }
      }
    };

    run();
    return () => {
      active = false;
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [intervalMs, enabled]);
}
