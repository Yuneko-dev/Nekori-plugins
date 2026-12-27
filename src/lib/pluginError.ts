import { PluginError } from '@/types/constants';

export { PluginError };

/** LNReader compatibility API. Not recommended for new Nekori V3 plugins. */
export type PluginErrorCode = PluginError;

/** LNReader compatibility API. Not recommended for new Nekori V3 plugins. */
export type PluginErrorOptions = {
  status?: number;
  message?: string;
  url?: string;
};

/** LNReader compatibility API. Not recommended for new Nekori V3 plugins. */
export type PluginErrorInstance = Error & {
  code: PluginErrorCode;
  status?: number;
  url?: string;
};

/** LNReader compatibility API. Not recommended for new Nekori V3 plugins. */
export type CheckResponseOptions = {
  search?: boolean;
  notFoundCode?: PluginErrorCode;
  message?: string;
};

const PLUGIN_ERROR_CODES: readonly string[] = Object.values(PluginError);

const STATUS_TO_CODE: Record<number, PluginErrorCode> = {
  401: PluginError.AuthRequired,
  403: PluginError.Cloudflare,
  404: PluginError.NotFound,
  429: PluginError.RateLimited,
  503: PluginError.Cloudflare,
};

const CHALLENGE_TITLES = [
  'bot verification',
  'you are being redirected...',
  'un instant...',
  'one moment...',
  'just a moment...',
  'redirecting...',
  'attention required! | cloudflare',
];

function getHostnameBase(url: string): string {
  const match = url.match(/^https?:\/\/([^/?#]+)/i);
  const host = (match ? match[1] : '').toLowerCase().replace(/^www\./, '');
  if (!host) {
    return '';
  }
  const parts = host.split('.');
  if (parts.length > 1) {
    parts.pop();
  }
  return parts.join('.');
}

/** LNReader compatibility API. Not recommended for new Nekori V3 plugins. */
export function createPluginError(
  code: PluginErrorCode,
  options?: PluginErrorOptions,
): PluginErrorInstance {
  const message = options?.message || code;
  const error = new Error(message) as PluginErrorInstance;
  error.name = 'PluginError';
  error.code = code;
  if (options?.status !== undefined) {
    error.status = options.status;
  }
  if (options?.url) {
    error.url = options.url;
  }
  return error;
}

/** LNReader compatibility API. Not recommended for new Nekori V3 plugins. */
export function httpError(
  status: number,
  message?: string,
  url?: string,
): PluginErrorInstance {
  const code = STATUS_TO_CODE[status] ?? PluginError.NetworkError;
  const fallbackMessage =
    code === PluginError.NetworkError && status
      ? `Could not reach site (${status}), please try to open in webview.`
      : code;
  return createPluginError(code, {
    status,
    message: message || fallbackMessage,
    url,
  });
}

/** LNReader compatibility API. Not recommended for new Nekori V3 plugins. */
export function checkResponse(
  response: Response,
  options?: CheckResponseOptions,
): Response {
  if (response.ok || (options?.search && response.status === 404)) {
    return response;
  }
  if (response.status === 404 && options?.notFoundCode) {
    throw createPluginError(options.notFoundCode, {
      status: response.status,
      message: options.message,
      url: response.url || undefined,
    });
  }
  throw httpError(response.status, options?.message, response.url || undefined);
}

/**
 * LNReader challenge heuristic, retained for compatibility. Not recommended for new V3 plugins.
 * A legitimate redirect to another subdomain can be classified as a challenge.
 */
export function isChallengeHtml(
  html: string,
  requestUrl?: string,
  responseUrl?: string,
): boolean {
  if (requestUrl && responseUrl) {
    const reqHost = getHostnameBase(requestUrl);
    const resHost = getHostnameBase(responseUrl);
    if (reqHost && resHost && reqHost !== resHost) {
      return true;
    }
  }
  const titleMatch = html.match(/<title[^>]*>([^<]*)<\/title>/i);
  const title = titleMatch ? titleMatch[1].trim().toLowerCase() : '';
  if (!title) {
    return false;
  }
  return (
    CHALLENGE_TITLES.indexOf(title) !== -1 || /\bcloudflare\b/i.test(title)
  );
}

/**
 * LNReader challenge heuristic, retained for compatibility. Not recommended for new V3 plugins.
 * A legitimate redirect to another subdomain can be classified as a challenge.
 */
export function assertNoChallenge(
  html: string,
  requestUrl?: string,
  responseUrl?: string,
  message?: string,
): void {
  if (isChallengeHtml(html, requestUrl, responseUrl)) {
    throw createPluginError(PluginError.Captcha, {
      status: 403,
      message,
      url: responseUrl || requestUrl,
    });
  }
}

/** LNReader compatibility API. Not recommended for new Nekori V3 plugins. */
export function isPluginError(error: unknown): error is PluginErrorInstance {
  if (!(error instanceof Error)) {
    return false;
  }
  const code = (error as Partial<PluginErrorInstance>).code;
  return typeof code === 'string' && PLUGIN_ERROR_CODES.indexOf(code) !== -1;
}
