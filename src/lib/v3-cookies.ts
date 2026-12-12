import type { HostBindings } from '@nekori/api';

import {
  type CookiesSetDetails,
  parseSetCookie,
} from '../../electron/lib/parse-cookie';

type Modules = Extract<HostBindings['modules'], (...args: never[]) => unknown>;
type CookieBindings = Parameters<Parameters<Modules>[0]['createCookies']>[0];

function prepare(details: CookiesSetDetails) {
  const { url, domain, path = '/' } = details;
  if (!details.name || !path.startsWith('/')) throw new Error('Invalid cookie');
  return {
    url,
    domain: domain ?? new URL(url).hostname,
    hostOnly: domain === undefined,
    path,
    header: JSON.stringify({ ...details, path }),
  };
}

export const cookieBindings: CookieBindings = {
  readArray: url => window.electronAPI!.invoke('cookie:get', url),
  async prepareSet(url, cookie) {
    const {
      name,
      value,
      path,
      secure,
      httpOnly,
      domain,
      sameSite,
      maxAge,
      expires,
    } = cookie;
    return prepare({
      url,
      name,
      value,
      path,
      secure,
      httpOnly,
      domain,
      sameSite: sameSite === 'none' ? 'no_restriction' : sameSite,
      expirationDate:
        maxAge !== undefined
          ? Date.now() / 1000 + maxAge
          : expires
            ? Date.parse(expires) / 1000
            : undefined,
    });
  },
  async prepareSetFromResponse(url, header) {
    if (header.indexOf('=') <= 0 || /[\r\n]/.test(header))
      throw new Error('Invalid cookie');
    return prepare(parseSetCookie(header, url));
  },
  commit: prepared =>
    window.electronAPI!.invoke('cookie:set', JSON.parse(prepared.header)),
  flush: () => window.electronAPI!.invoke('cookie:flush'),
};
