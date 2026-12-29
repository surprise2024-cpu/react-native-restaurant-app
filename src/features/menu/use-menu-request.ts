import { useEffect, useState } from "react";
import { MenuResponseError } from "./menu.service";

type Result<T> = { data: T; error?: never } | { data?: never; error: string };
const requestTimeoutMs = 15_000;

export function useMenuRequest<T>(load: (signal: AbortSignal) => Promise<T>, delay = 0) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ load: typeof load; attempt: number; result: Result<T> }>();
  useEffect(() => {
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(async () => {
      timeout = setTimeout(() => {
        controller.abort();
        setState({ load, attempt, result: { error: "The menu request timed out. Try again." } });
      }, requestTimeoutMs);
      try {
        const data = await load(controller.signal);
        if (!controller.signal.aborted) setState({ load, attempt, result: { data } });
      } catch (error: unknown) {
        if (!controller.signal.aborted) {
          const message = error instanceof MenuResponseError
            ? error.message : "The menu could not be loaded.";
          setState({ load, attempt, result: { error: message } });
        }
      } finally {
        clearTimeout(timeout);
      }
    }, delay);
    return () => {
      clearTimeout(timer);
      clearTimeout(timeout);
      controller.abort();
    };
  }, [load, delay, attempt]);
  const result = state?.load === load && state.attempt === attempt ? state.result : undefined;
  return { data: result?.data, error: result?.error, loading: !result, retry: () => setAttempt((value) => value + 1) };
}
