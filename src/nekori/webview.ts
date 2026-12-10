export type PageOptions = {
  /** Wait until an element matching this selector has content (text or an image). */
  waitForSelector?: string;
  /** Give up after this long (default 30 s, at most 120 s); the page is returned with `ok: false`. */
  timeoutMs?: number;
  /** Extra wait once the page is ready (default 300 ms, at most 5 s). */
  settleMs?: number;
  /** Defaults to the app's user agent, the one `fetchApi` sends. */
  userAgent?: string;
};

export type PageResult = {
  /** False when the time ran out before the page was ready. */
  ok: boolean;
  /** The URL the page ended on. */
  url: string;
  /** The page's HTML as it stood when it was read. */
  html: string;
  title: string;
};

/**
 * Reads a page of the plugin's own site in the app's hidden WebView, for
 * sites that build their content with JavaScript. Without `waitForSelector`
 * the page is read once it has loaded. URLs outside the plugin's site are
 * refused.
 *
 * Apps released before this was added do not provide it: check
 * `typeof fetchPage === 'function'` before calling. This tester has no hidden
 * WebView and answers `ok: false` with no HTML.
 */
export const fetchPage = async (
  url: string,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  options?: PageOptions,
): Promise<PageResult> => ({ ok: false, url, html: '', title: '' });

/**
 * Bypass Cloudflare
 * @param url URL
 * @param type `interstitial` (Interstitial Challenge Pages) | `turnstile` (Cloudflare's smart CAPTCHA alternative)
 * @returns Always false; this API is not implemented.
 * @deprecated Reserved stub in Electron and Android; no challenge UI is opened.
 */
export const solveCloudflare = async (
  url: string,
  type: 'interstitial' | 'turnstile',
): Promise<boolean> => false;

/**
 * Solve Cloudflare Turnstile CAPTCHA and return the token
 * @param url URL (used as origin)
 * @param sitekey The sitekey of the CAPTCHA widget
 * @returns Rejects with an unsupported-operation error; no token is returned.
 * @deprecated Test only
 */
export const solveCloudflareTurnstile = async (
  url: string,
  sitekey: string,
): Promise<string> => {
  throw new Error('solveCloudflareTurnstile not implemented');
};
