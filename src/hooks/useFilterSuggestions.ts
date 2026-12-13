import type { Option as FilterOption, Values } from '@nekori/api/plugin';
import { useEffect, useRef, useState } from 'react';

import type { DevSource } from '@/lib/v3-host';

const DEBOUNCE_MS = 250;
const TIMEOUT_MS = 5_000;
const MAX_CACHE_ENTRIES = 50;
const BACKOFF_MS = [0, 2_000, 5_000, 10_000, 30_000];

type UseFilterSuggestionsArgs = {
  plugin: DevSource;
  kind: 'filter' | 'setting';
  values: Values;
  filterKey: string;
  query: string;
  enabled: boolean;
};

export function useFilterSuggestions({
  plugin,
  filterKey,
  kind,
  values,
  query,
  enabled,
}: UseFilterSuggestionsArgs) {
  const [suggestions, setSuggestions] = useState<readonly FilterOption[]>([]);
  const [loading, setLoading] = useState(false);

  const cacheRef = useRef<Map<string, readonly FilterOption[]>>(new Map());
  const requestIdRef = useRef(0);
  const failureCountRef = useRef(0);
  const blockedUntilRef = useRef(0);

  useEffect(() => {
    failureCountRef.current = 0;
    blockedUntilRef.current = 0;
  }, [plugin, filterKey, kind]);

  useEffect(() => {
    // Values from other fields may change which options a query returns.
    cacheRef.current.clear();
    setSuggestions([]);
    setLoading(false);
  }, [plugin, filterKey, kind, values]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!enabled || !trimmed) {
      requestIdRef.current += 1;
      setSuggestions([]);
      setLoading(false);
      return;
    }

    const cacheKey = trimmed;
    const cached = cacheRef.current.get(cacheKey);
    if (cached) {
      setSuggestions(cached);
      setLoading(false);
      return;
    }

    if (Date.now() < blockedUntilRef.current) {
      setSuggestions([]);
      setLoading(false);
      return;
    }

    const reqId = ++requestIdRef.current;
    let active = true;
    const timer = window.setTimeout(async () => {
      if (!active || requestIdRef.current !== reqId) return;
      setLoading(true);
      let timeoutId: number | undefined;
      try {
        const timeout = new Promise<never>((_, reject) => {
          timeoutId = window.setTimeout(
            () => reject(new Error('Suggestion request timed out')),
            TIMEOUT_MS,
          );
        });
        const raw = await Promise.race([
          plugin.filterSuggestions({ kind, filterKey, query: trimmed, values }),
          timeout,
        ]);
        if (!active || requestIdRef.current !== reqId) return;
        const normalized = raw.suggestions;
        failureCountRef.current = 0;
        blockedUntilRef.current = 0;
        if (cacheRef.current.size >= MAX_CACHE_ENTRIES) {
          const oldestKey = cacheRef.current.keys().next().value;
          if (oldestKey !== undefined) cacheRef.current.delete(oldestKey);
        }
        cacheRef.current.set(cacheKey, normalized);
        setSuggestions(normalized);
      } catch {
        if (!active || requestIdRef.current !== reqId) return;
        failureCountRef.current += 1;
        const backoff =
          BACKOFF_MS[Math.min(failureCountRef.current, BACKOFF_MS.length - 1)];
        blockedUntilRef.current = Date.now() + backoff;
        setSuggestions([]);
      } finally {
        if (timeoutId !== undefined) window.clearTimeout(timeoutId);
        if (active && requestIdRef.current === reqId) {
          setLoading(false);
        }
      }
    }, DEBOUNCE_MS);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [plugin, filterKey, query, enabled, kind, values]);

  return { suggestions, loading };
}
