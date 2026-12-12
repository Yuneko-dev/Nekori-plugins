import { ipcMain, net } from 'electron';
import { parseSetCookie } from '../../lib/parse-cookie';
import { getEffectiveUserAgent } from './settings-handler';
import { customSession } from '../main';

const REQUEST_TIMEOUT_MS = 30_000;

export async function performNetRequest(
  url: string,
  init?: any,
  signal?: AbortSignal,
) {
  const incomingHeaders = init?.headers || {};

  // Build merged headers from defaults + plugin-provided (Cookie handled separately)
  const headerEntries: Record<string, string> = {
    'Connection': 'keep-alive',
    'Accept': '*/*',
    'Accept-Language': '*',
    'Accept-Encoding': 'gzip, deflate',
  };

  if (incomingHeaders instanceof Headers) {
    for (const [k, v] of incomingHeaders.entries()) {
      if (k.toLowerCase() !== 'cookie') headerEntries[k] = v;
    }
  } else {
    for (const [k, v] of Object.entries(incomingHeaders)) {
      if (k.toLowerCase() !== 'cookie' && v != null)
        headerEntries[k] = String(v);
    }
  }

  // Same UA used by both fetch-handler and @libs/utils getUserAgent()
  headerEntries['User-Agent'] = getEffectiveUserAgent();

  // Build Cookie header: session cookies + any plugin-injected cookies
  const urlObj = new URL(url);
  const [urlCookies, domainCookies] = await Promise.all([
    customSession.cookies.get({ url }),
    customSession.cookies.get({ domain: urlObj.hostname }),
  ]);

  const cookieMap = new Map<string, string>();
  for (const c of [...urlCookies, ...domainCookies]) {
    if (c.secure && !url.startsWith('https://')) continue;
    cookieMap.set(c.name, c.value);
  }

  const pluginCookieHeader =
    incomingHeaders instanceof Headers
      ? incomingHeaders.get('cookie')
      : incomingHeaders['Cookie'] || incomingHeaders['cookie'];
  if (pluginCookieHeader) {
    for (const pair of String(pluginCookieHeader).split(';')) {
      const eqIdx = pair.indexOf('=');
      if (eqIdx > 0) {
        cookieMap.set(
          pair.substring(0, eqIdx).trim(),
          pair.substring(eqIdx + 1).trim(),
        );
      }
    }
  }

  const cookieString = Array.from(cookieMap.entries())
    .map(([n, v]) => `${n}=${v}`)
    .join('; ');

  // net.request() instead of session.fetch() — the latter strips Cookie & User-Agent
  return new Promise<{
    statusCode: number;
    statusMessage: string;
    headers: Record<string, string>;
    stream: Electron.IncomingMessage;
    finalUrl: string;
    redirects: {
      from: string;
      to: string;
      statusCode: number;
      method: string;
    }[];
  }>((resolve, reject) => {
    let finalUrl = url;
    const redirects: {
      from: string;
      to: string;
      statusCode: number;
      method: string;
    }[] = [];
    const request = net.request({
      url,
      method: init?.method || 'GET',
      session: customSession,
      useSessionCookies: false,
      redirect: 'follow',
    });

    for (const [k, v] of Object.entries(headerEntries)) {
      try {
        request.setHeader(k, v);
      } catch {
        /* skip invalid headers */
      }
    }
    if (cookieString) {
      request.setHeader('Cookie', cookieString);
    }

    if (
      init?.body &&
      (init.body instanceof Uint8Array || Buffer.isBuffer(init.body))
    ) {
      if (!headerEntries['Content-Type'] && !headerEntries['content-type']) {
        request.setHeader('Content-Type', 'application/octet-stream');
      }
    }

    // Timeout to prevent hanging requests from leaking memory
    const timer = setTimeout(() => {
      request.abort();
      reject(
        new Error(`Request timed out after ${REQUEST_TIMEOUT_MS}ms: ${url}`),
      );
    }, REQUEST_TIMEOUT_MS);

    const cancel = () => {
      clearTimeout(timer);
      request.abort();
      reject(new Error('Request aborted'));
    };
    if (signal?.aborted) {
      cancel();
      return;
    }
    signal?.addEventListener('abort', cancel, { once: true });
    request.on('response', response => {
      clearTimeout(timer);

      const flatHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(response.headers)) {
        flatHeaders[k] = Array.isArray(v) ? v[v.length - 1] : v ?? '';
      }

      // Persist response Set-Cookie into the session jar
      const setCookies = response.headers['set-cookie'];
      if (setCookies) {
        const arr = Array.isArray(setCookies) ? setCookies : [setCookies];
        for (const raw of arr) {
          customSession.cookies
            .set(parseSetCookie(raw, finalUrl))
            .catch(() => {});
        }
      }

      resolve({
        statusCode: response.statusCode,
        statusMessage: response.statusMessage,
        headers: flatHeaders,
        stream: response,
        finalUrl,
        redirects,
      });
    });

    request.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });
    request.on('redirect', (statusCode, method, redirectUrl) => {
      const destination = new URL(redirectUrl, finalUrl).href;
      redirects.push({ from: finalUrl, to: destination, statusCode, method });
      finalUrl = destination;
      request.followRedirect();
    });

    if (init?.body) {
      const bodyData =
        init.body instanceof Uint8Array || Buffer.isBuffer(init.body)
          ? Buffer.from(init.body)
          : Buffer.from(String(init.body), 'utf-8');
      request.write(bodyData);
    }
    request.end();
  });
}

const inflight = new Map<string, AbortController>();
ipcMain.handle('fetch:abort', (event, requestId: string) => {
  inflight.get(event.sender.id + ':' + requestId)?.abort();
});

ipcMain.handle(
  'fetch:request',
  async (event, url: string, init?: any, requestId?: string) => {
    const key = event.sender.id + ':' + requestId;
    const controller = new AbortController();
    if (requestId) inflight.set(key, controller);
    try {
      const responseData = await performNetRequest(
        url,
        init,
        controller.signal,
      );

      const bodyBuffer = await new Promise<Buffer>((resolve, reject) => {
        const chunks: Buffer[] = [];
        const cancel = () => reject(new Error('Request aborted'));
        if (controller.signal.aborted) {
          cancel();
          return;
        }
        controller.signal.addEventListener('abort', cancel, { once: true });
        responseData.stream.on('data', (chunk: Buffer) => chunks.push(chunk));
        responseData.stream.on('end', () => resolve(Buffer.concat(chunks)));
        responseData.stream.on('error', reject);
      });

      return {
        status: responseData.statusCode,
        statusText: responseData.statusMessage,
        headers: responseData.headers,
        body: bodyBuffer.toString('base64'),
        url: responseData.finalUrl,
        redirects: responseData.redirects,
      };
    } finally {
      if (requestId) inflight.delete(key);
    }
  },
);
