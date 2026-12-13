/**
 * Backward compatibility for 3.0.0 - Re-exports from new location
 * TODO: Remove in 4.0.0
 */
export { fetchApi, type FetchInit, fetchProto, fetchText } from '../lib/fetch';

/** LNReader compatibility module; implementation is injected by NekoriAPI. */
export declare function fetchViaWebview(
  url: string,
  options?: {
    waitForSelector?: string;
    timeoutMs?: number;
    settleMs?: number;
    userAgent?: string;
  },
): Promise<{ ok: boolean; url: string; html: string; title: string }>;
