import { useCallback, useState } from 'react';

export interface RowAction {
  /** Key of the action currently in flight (e.g. `${id}:approve`), or null. */
  busyKey: string | null;
  /** Last action error, or null. */
  error: unknown;
  clearError: () => void;
  /** Run an async mutation under `key`; resolves to its result, or undefined if it threw. */
  run: <R>(key: string, fn: () => Promise<R>) => Promise<R | undefined>;
}

/** Tracks one in-flight row-level mutation (approve/deny/issue/pay…) plus its error. */
export function useRowAction(): RowAction {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const run = useCallback(async <R,>(key: string, fn: () => Promise<R>): Promise<R | undefined> => {
    setBusyKey(key);
    setError(null);
    try {
      return await fn();
    } catch (err) {
      setError(err);
      return undefined;
    } finally {
      setBusyKey(null);
    }
  }, []);

  const clearError = useCallback(() => setError(null), []);
  return { busyKey, error, clearError, run };
}
