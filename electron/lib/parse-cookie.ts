// Structured-clone-safe subset consumed by both the renderer and Cookies.set.
export type CookiesSetDetails = {
  url: string;
  name: string;
  value: string;
  domain?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: 'lax' | 'strict' | 'no_restriction';
  expirationDate?: number;
};

/** Parse a raw Set-Cookie header into Electron's CookiesSetDetails. */
export function parseSetCookie(
  raw: string,
  requestUrl: string,
): CookiesSetDetails {
  const parts = raw.split(';').map(s => s.trim());
  const [nameVal, ...attrs] = parts;
  const eqIdx = nameVal.indexOf('=');

  const details: CookiesSetDetails = {
    url: requestUrl,
    name: nameVal.substring(0, eqIdx),
    value: nameVal.substring(eqIdx + 1),
  };

  for (const attr of attrs) {
    const lower = attr.toLowerCase();
    if (lower.startsWith('domain=')) {
      details.domain = attr.substring(7);
    } else if (lower.startsWith('path=')) {
      details.path = attr.substring(5);
    } else if (lower === 'secure') {
      details.secure = true;
    } else if (lower === 'httponly') {
      details.httpOnly = true;
    } else if (lower.startsWith('max-age=')) {
      const maxAge = parseInt(attr.substring(8));
      if (!isNaN(maxAge)) details.expirationDate = Date.now() / 1000 + maxAge;
    } else if (lower.startsWith('expires=')) {
      const ts = new Date(attr.substring(8)).getTime();
      if (!isNaN(ts)) details.expirationDate = ts / 1000;
    } else if (lower.startsWith('samesite=')) {
      const ss = attr.substring(9).toLowerCase();
      if (ss === 'lax' || ss === 'strict' || ss === 'no_restriction') {
        details.sameSite = ss;
      } else if (ss === 'none') {
        details.sameSite = 'no_restriction';
      }
    }
  }

  return details;
}
