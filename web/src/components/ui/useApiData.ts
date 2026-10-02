import { useCallback, useEffect, useState } from 'react';

export interface ApiData<T> {
  data: T | null;
  loading: boolean;
  error: unknown;
  /** Re-run the fetcher. */
  reload: () => void;
  /** Replace data locally (e.g. after a mutation returns the updated row). */
  setData: (d: T | null) => void;
}

/**
 * Fetch on mount and whenever `deps` change. Pass `null` as fetcher to skip fetching.
 * Example: const { data, loading, error, reload } = useApiData(() => api.get<X[]>(`/x?s=${s}`), [s]);
 */
export function useApiData<T>(fetcher: (() => Promise<T>) | null, deps: readonly unknown[] = []): ApiData<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState<boolean>(fetcher !== null);
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  const enabled = fetcher !== null;

  useEffect(() => {
    if (!fetcher) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetcher()
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // fetcher identity changes every render; deps + tick + enabled drive refetching.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick, enabled]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, loading, error, reload, setData };
}
