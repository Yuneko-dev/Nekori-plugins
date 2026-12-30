import { b64urlDecode, descramble, stringUnshuffle } from './crypto';
import type { ResolvedMedia } from './types';
import { debugLog } from './utils';

/**
 * Decrypt googleapiscdn player playlists into playable HLS sources.
 *
 * 1) Join split avsToken string literals on the player page
 * 2) GET the player HTML + encrypted playlist
 * 3) AES-GCM decrypt the concatenated `_t` fragments (envelope cn/sk/ts/uid)
 * 4) url-cipher AES-CTR on `/hls/?e=` → real http segment URLs
 *    (lh3.googleusercontent PNG files; AES-128 TS at #EXT-X-BYTERANGE offset)
 * 5) Inline seg-key URIs, build a data: m3u8 keeping KEY/BYTERANGE/EXTINF
 *
 * Two endpoints need the host proxy (`window.nekori.fetch`):
 *  - the player page, which only renders for sub-frame navigations
 *    (`Sec-Fetch-Mode: navigate` + `Sec-Fetch-Dest: iframe`), both forbidden
 *    headers for browser `fetch`;
 *  - `/seg-key/`, Cloudflare-challenged for every non-browser client and
 *    served without CORS headers.
 * The playlist itself is fetched from the WebView with `credentials: 'omit'`:
 * the CDN sends no `Access-Control-Allow-Credentials`, so `include` fails CORS.
 */

function bypassHeaders(referer?: string): Record<string, string> {
  const h: Record<string, string> = {
    Accept:
      'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'vi,en-US;q=0.9,en;q=0.8',
  };
  if (referer) h.Referer = referer;
  return h;
}

/**
 * The player page only renders inside a frame. It answers
 * `403 Video chỉ có thể phát trong iframe.` unless the request looks like a
 * sub-frame navigation, i.e. `Sec-Fetch-Mode: navigate` AND
 * `Sec-Fetch-Dest` in {iframe, embed, object}. A top-level navigation
 * (`Sec-Fetch-Dest: document`, what `window.open` sends) is rejected too.
 *
 * Both headers are forbidden for browser `fetch` (always `cors`/`empty`), so
 * the page has to go through the host proxy, which can set them. The
 * User-Agent is NOT part of the gate — overriding it would only break the
 * `cf_clearance` cookie, which is bound to the UA that solved the challenge.
 */
function playerHeaders(referer?: string): Record<string, string> {
  const h = bypassHeaders(referer);
  h['Sec-Fetch-Mode'] = 'navigate';
  h['Sec-Fetch-Dest'] = 'iframe';
  h['Sec-Fetch-Site'] = 'cross-site';
  h['Upgrade-Insecure-Requests'] = '1';
  return h;
}

/**
 * Fetch the player page. It is gated on `Sec-Fetch-Mode: navigate`, which only
 * the host proxy can send, so the proxy is tried first. If that still fails,
 * retry through the proxy without the navigation headers so the app's
 * `CloudflareInterceptor` can solve a managed challenge with its own WebView
 * UA, then fall back to a direct WebView fetch.
 */
async function fetchPlayerPage(
  url: string,
): Promise<{ status: number; text: string; headers: Record<string, string> }> {
  const n = window.nekori;
  if (n && n.fetch) {
    const attempts: { name: string; headers: Record<string, string> }[] = [
      { name: 'proxy', headers: playerHeaders(url) },
      { name: 'proxy-no-nav', headers: bypassHeaders(url) },
    ];
    for (const attempt of attempts) {
      try {
        const r = await n.fetch(url, {
          credentials: 'include',
          headers: attempt.headers,
        });
        const h: Record<string, string> = {};
        r.headers.forEach((v, k) => {
          h[k.toLowerCase()] = v;
        });
        const text = await r.text();
        debugLog(
          'player[' +
            attempt.name +
            '] → ' +
            r.status +
            ' len=' +
            text.length +
            (h['cf-mitigated'] ? ' cf=' + h['cf-mitigated'] : ''),
        );
        if (r.status === 200 && text.indexOf('avsToken') !== -1) {
          return { status: r.status, text, headers: h };
        }
      } catch (e) {
        debugLog(
          'player[' +
            attempt.name +
            '] THREW ' +
            ((e as Error).message || String(e)) +
            ' url=' +
            url.slice(0, 90),
        );
      }
    }
  }
  // A direct WebView fetch cannot set `Sec-Fetch-Mode: navigate`, so this only
  // works if the gate is relaxed; keep it as a last resort.
  return cdnFetch(url, playerHeaders(url));
}

/**
 * Fetch through the WebView network stack without cookies (see file header).
 * Falls back to credentialed and then proxied requests so a single blocked
 * strategy does not kill playback; every attempt is logged.
 */
async function cdnFetch(
  url: string,
  headers?: Record<string, string>,
): Promise<{ status: number; text: string; headers: Record<string, string> }> {
  const label = url.slice(0, 110);
  const origin = typeof location !== 'undefined' ? location.origin : '?';
  const strategies: { name: string; run: () => Promise<Response> }[] = [
    {
      name: 'omit',
      run: () => fetch(url, { credentials: 'omit', headers }),
    },
    {
      name: 'include',
      run: () => fetch(url, { credentials: 'include', headers }),
    },
    {
      name: 'proxy',
      run: () => {
        const n = window.nekori;
        if (!n || !n.fetch) throw new Error('proxy unavailable');
        return n.fetch(url, { credentials: 'include', headers });
      },
    },
  ];

  let lastError = '';
  for (const strategy of strategies) {
    let r: Response;
    try {
      r = await strategy.run();
    } catch (e) {
      const err = e as Error;
      lastError = (err && err.message) || String(e);
      debugLog(
        'fetch[' +
          strategy.name +
          '] THREW ' +
          ((err && err.name) || 'Error') +
          ': ' +
          lastError +
          ' url=' +
          label +
          ' origin=' +
          origin,
      );
      continue;
    }
    const h: Record<string, string> = {};
    r.headers.forEach((v, k) => {
      h[k.toLowerCase()] = v;
    });
    const text = await r.text();
    debugLog(
      'fetch[' +
        strategy.name +
        '] ' +
        label +
        ' → ' +
        r.status +
        ' len=' +
        text.length +
        ' ct=' +
        (h['content-type'] || '-') +
        (h['cf-mitigated'] ? ' cf=' + h['cf-mitigated'] : '') +
        (r.status >= 400
          ? ' body=' + text.slice(0, 120).replace(/\s+/g, ' ')
          : ''),
    );
    // A challenge page or an empty body is not a usable answer; try the next
    // strategy instead of returning it.
    if (r.status >= 400 && strategy.name !== 'proxy') continue;
    return { status: r.status, text, headers: h };
  }

  throw new Error(
    'Không gọi được ' +
      new URL(url).host +
      ' (' +
      (lastError || 'mọi cách đều thất bại') +
      '). origin=' +
      origin,
  );
}

/** Join all `"…"` chunks after `avsToken =` into one JWT. */
export function extractAvsToken(html: string): string | null {
  const decl = html.match(
    /(?:const|var|let)\s+avsToken\s*=\s*((?:"(?:[^"\\]|\\.)*"\s*\+?\s*)+)\s*;/,
  );
  if (decl && decl[1]) {
    const parts = decl[1].match(/"((?:[^"\\]|\\.)*)"/g);
    if (parts && parts.length) {
      const joined = parts.map(p => p.slice(1, -1)).join('');
      if (joined) {
        debugLog(
          'avsToken concat parts=' +
            parts.length +
            ' lens=' +
            parts.map(p => p.length - 2).join(',') +
            ' joined=' +
            joined.length,
        );
        return joined;
      }
    }
  }
  const single = html.match(/(?:const|var|let)\s+avsToken\s*=\s*"([^"]+)"/);
  if (single && single[1]) return single[1];
  return null;
}

let lastPlayerUrl = '';

/** Player page URL of the last resolved stream. */
export function getAvsPlayerUrl(): string {
  return lastPlayerUrl;
}

/**
 * `window._avsKw` — the per-page key-wrap secret the player page assigns next
 * to `window._avsSk`. `avs-loader.min.js` uses it to sign every `/seg-key/`
 * request (`X-Seg-Proof`) and to unwrap the key the CDN returns.
 */
export function extractAvsKw(html: string): string {
  const m = html.match(/_avsKw\s*=\s*"([0-9a-fA-F]{16,64})"/);
  return m ? m[1] : '';
}

type AvsKeyWrapTime = {
  serverTime: number;
  clientTime: number;
};

/** Server epoch paired with Date.now() in the player page; keys use v2 when present. */
export function extractAvsKeyWrapTime(html: string): AvsKeyWrapTime | null {
  const m = html.match(/_avsKwT\s*=\s*\[\s*(\d+)\s*,\s*Date\.now\(\s*\)\s*\]/);
  if (!m) return null;
  const serverTime = Number(m[1]);
  return Number.isFinite(serverTime)
    ? { serverTime, clientTime: Date.now() }
    : null;
}

function toB64url(bytes: Uint8Array, len: number): string {
  let s = '';
  for (let i = 0; i < len; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmacSha256(
  key: Uint8Array,
  message: string,
): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey(
    'raw',
    key as never,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    k,
    new TextEncoder().encode(message) as never,
  );
  return new Uint8Array(sig);
}

/**
 * Build the `X-Seg-Proof` header for one `/seg-key/<id>` request.
 *
 * Mirrors `_avsKeyWrapArm`: v2 is used when `_avsKwT` is present.
 *   aS = b64url(random 16 bytes) // 22 chars
 *   v1 signs kwh1|<id>|<aS>; v2 signs kwh2|<id>|<epoch36>|<aS>
 *   v2 proof = 2.<epoch36>.<aS>.<tag>; both tags use 12 HMAC bytes
 *
 * The proof is bound to the key id, so it cannot be reused across segments.
 */
async function buildSegProof(
  kw: string,
  keyId: string,
  kwTime: AvsKeyWrapTime | null,
): Promise<{ proof: string; aS: string; time: string }> {
  const rand = new Uint8Array(16);
  crypto.getRandomValues(rand);
  const aS = toB64url(rand, 16);
  const time = kwTime
    ? (
        kwTime.serverTime + Math.floor((Date.now() - kwTime.clientTime) / 1000)
      ).toString(36)
    : '';
  const prefix = time ? 'kwh2|' + keyId + '|' + time : 'kwh1|' + keyId;
  const mac = await hmacSha256(new TextEncoder().encode(kw), prefix + '|' + aS);
  const encodedMac = toB64url(mac, 12);
  return {
    proof: time
      ? '2.' + time + '.' + aS + '.' + encodedMac
      : aS + '.' + encodedMac,
    aS,
    time,
  };
}

/**
 * Unwrap the `/seg-key/` response.
 *
 * The CDN answers with a version byte followed by 16 masked AES-128 key bytes.
 * v1 masks with kwm1|<id>|<aS>; v2 inserts the epoch and uses kwm2.
 * Bare 16-byte keys from older hosts are also accepted.
 */
async function unwrapSegKey(
  kw: string,
  keyId: string,
  aS: string,
  bytes: Uint8Array,
  time: string,
): Promise<Uint8Array | null> {
  if (bytes.length === 16) return bytes;
  if (bytes.length !== 17) return null;
  const isV2 = bytes[0] === 2;
  if (isV2 && !time) return null;
  const mask = await hmacSha256(
    new TextEncoder().encode(kw),
    isV2 ? 'kwm2|' + keyId + '|' + time + '|' + aS : 'kwm1|' + keyId + '|' + aS,
  );
  const key = new Uint8Array(16);
  for (let i = 0; i < 16; i++) key[i] = bytes[i + 1] ^ mask[i];
  return key;
}

/**
 * Fetch bytes through the host proxy only.
 *
 * `/seg-key/` is gated on `Sec-Fetch-Site: same-origin` + `Origin`, which a
 * cross-origin WebView `fetch` cannot send (the browser always reports
 * `cross-site` and forbids `Origin` overrides). The proxy's OkHttp client can
 * set both, and it also carries the app's `CloudflareInterceptor`, which solves
 * the challenge in a WebView and stores `cf_clearance` in the shared cookie
 * jar. That cookie is bound to the UA that solved it, so no UA override is sent.
 */
async function proxyFetchBytes(
  url: string,
  headers?: Record<string, string>,
): Promise<{ status: number; bytes: Uint8Array }> {
  const n = window.nekori;
  if (!n || !n.fetch) throw new Error('proxy unavailable');
  const r = await n.fetch(url, { credentials: 'include', headers });
  const bytes = new Uint8Array(await r.arrayBuffer());
  debugLog(
    'proxyBytes ' +
      url.slice(0, 90) +
      ' → ' +
      r.status +
      ' bytes=' +
      bytes.length,
  );
  return { status: r.status, bytes };
}

/** Fetch one `/seg-key/<id>` URI with a freshly derived proof and unwrap it. */
async function fetchSegKey(
  uri: string,
  kw: string,
  playerUrl: string,
  kwTime: AvsKeyWrapTime | null,
): Promise<Uint8Array | null> {
  const keyId = (uri.match(/\/seg-key\/([A-Za-z0-9_-]{32,44})/) || [])[1];
  if (!keyId) {
    debugLog('seg-key no id in ' + uri.slice(0, 90));
    return null;
  }
  const headers: Record<string, string> = { Referer: playerUrl };
  if (!kw) {
    // Older hosts served the bare 16-byte key without a proof header.
    const plain = await proxyFetchBytes(uri, headers);
    debugLog(
      'seg-key[plain] HTTP=' + plain.status + ' len=' + plain.bytes.length,
    );
    return plain.status === 200 && plain.bytes.length === 16
      ? plain.bytes
      : null;
  }
  const { proof, aS, time } = await buildSegProof(kw, keyId, kwTime);
  headers['X-Seg-Proof'] = proof;
  // The CDN only serves the key to a same-origin CORS request, so the proxy
  // has to impersonate the player page's own fetch.
  headers['Sec-Fetch-Site'] = 'same-origin';
  headers['Sec-Fetch-Mode'] = 'cors';
  headers['Sec-Fetch-Dest'] = 'empty';
  headers.Accept = '*/*';
  headers.Origin = (uri.match(/^(https?:\/\/[^/]+)/) || [])[1] || '';
  const res = await proxyFetchBytes(uri, headers);
  if (res.status !== 200) {
    debugLog('seg-key HTTP=' + res.status + ' len=' + res.bytes.length);
    return null;
  }
  const key = await unwrapSegKey(kw, keyId, aS, res.bytes, time);
  if (!key) {
    debugLog('seg-key unexpected length ' + res.bytes.length);
    return null;
  }
  debugLog('seg-key ok id=' + keyId.slice(0, 10) + '… len=' + res.bytes.length);
  return key;
}

/**
 * Compute the `pv` fingerprint and the session token the playlist endpoint
 * requires. The player page ships one self-contained script that builds a
 * detached DOM tree, folds it into `window._avsPv`, and re-encrypts the
 * `avsToken` literal into `window._avsSk`. The literal in the HTML is a decoy:
 * the playlist rejects it with `Invalid session`, so both values must come from
 * running that script.
 */
export function computeAvsPv(html: string): { pv: string; sk: string } {
  const marker = html.indexOf('_avsPv');
  if (marker < 0) return { pv: '', sk: '' };
  const start = html.lastIndexOf('<script', marker);
  const end = html.indexOf('</script>', marker);
  if (start < 0 || end < 0) return { pv: '', sk: '' };
  const open = html.indexOf('>', start);
  if (open < 0 || open > end) return { pv: '', sk: '' };
  const script = html.slice(open + 1, end).trim();
  if (!script) return { pv: '', sk: '' };

  const w = window as unknown as Record<string, unknown>;
  const previousPv = w._avsPv;
  const previousSk = w._avsSk;
  const previousToken = w.avsToken;
  try {
    // The script reads the page-scoped `avsToken` binding; expose the literal
    // so it can re-encrypt it.
    w.avsToken = extractAvsToken(html) || '';
    // eslint-disable-next-line no-new-func
    new Function(script)();
    const pv = typeof w._avsPv === 'string' ? (w._avsPv as string) : '';
    const sk = typeof w._avsSk === 'string' ? (w._avsSk as string) : '';
    debugLog('pv=' + pv + ' sk=' + (sk ? sk.length + 'ch' : 'none'));
    return { pv, sk };
  } catch (e) {
    debugLog('pv compute failed: ' + (e instanceof Error ? e.message : e));
    return { pv: '', sk: '' };
  } finally {
    restore(w, '_avsPv', previousPv);
    restore(w, '_avsSk', previousSk);
    restore(w, 'avsToken', previousToken);
  }
}

function restore(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  if (value === undefined) {
    try {
      delete target[key];
    } catch {
      //
    }
  } else {
    target[key] = value;
  }
}

function b64urlToString(b64: string): string {
  let s = b64.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4 !== 0) s += '=';
  return atob(s);
}

function parseEnvelope(
  envB64: string,
): { cn: string; sk: string; ts: string; uid: string } | null {
  try {
    const bytes = b64urlDecode(envB64);
    if (bytes.length < 11) return null;
    if (
      bytes[0] !== 85 ||
      bytes[1] !== 83 ||
      bytes[2] !== 68 ||
      bytes[3] !== 75
    ) {
      return null;
    }
    if (bytes[4] !== 1) return null;
    const payloadLen = ((bytes[5] & 0xff) << 8) | (bytes[6] & 0xff);
    if (bytes.length < 7 + payloadLen + 4) return null;
    const payload = bytes.subarray(7, 7 + payloadLen);
    let iso = '';
    for (const b of payload) iso += String.fromCharCode(b);
    const decoded = decodeURIComponent(iso);
    return JSON.parse(decoded);
  } catch {
    return null;
  }
}

function buildM3u8DataUri(m3u8Text: string): string {
  const lines = m3u8Text
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);
  const headerTag =
    /^#EXT-X-(VERSION|TARGETDURATION|MEDIA-SEQUENCE|PLAYLIST-TYPE)/i;
  // KEY/BYTERANGE must stay in order: segments are AES-128 ranges inside a PNG file.
  const mediaTag = /^#(EXTINF:|EXT-X-(KEY|BYTERANGE|DISCONTINUITY)\b)/i;
  const headers: string[] = [];
  const media: string[] = [];
  let hasExtinf = false;
  for (const line of lines) {
    if (/urn:avs:shield/i.test(line)) continue;
    if (/\/hls\/[0-9a-f]{24}\.ts/i.test(line)) continue;
    if (line.startsWith('#')) {
      if (headerTag.test(line)) {
        const name = line.split(':')[0].toUpperCase();
        if (!headers.some(h => h.split(':')[0].toUpperCase() === name)) {
          headers.push(line);
        }
      } else if (mediaTag.test(line)) {
        if (/^#EXTINF:/i.test(line)) hasExtinf = true;
        media.push(line);
      }
      continue;
    }
    if (/^https?:\/\//i.test(line)) {
      if (!hasExtinf) media.push('#EXTINF:10.0,');
      media.push(line);
      hasExtinf = false;
    }
  }

  // Nekori/hls.js require the format identifier as the first line.
  const out: string[] = ['#EXTM3U', ...headers, ...media, '#EXT-X-ENDLIST'];
  const body = out.join('\n');
  const segs = out.filter(l => /^https?:/i.test(l)).length;
  debugLog(
    'm3u8 data uri segs=' +
      segs +
      ' extinf=' +
      out.filter(l => /^#EXTINF:/i.test(l)).length +
      ' keys=' +
      out.filter(l => /^#EXT-X-KEY/i.test(l)).length +
      ' ranges=' +
      out.filter(l => /^#EXT-X-BYTERANGE/i.test(l)).length +
      ' bodyLen=' +
      body.length +
      ' head=' +
      out[0] +
      ' first=' +
      (out.find(l => /^https?:/i.test(l)) || '').slice(0, 70),
  );
  return (
    'data:application/vnd.apple.mpegurl;charset=utf-8,' +
    encodeURIComponent(body)
  );
}

/** Inline `#EXT-X-KEY` seg-key URIs as data URIs, like the site's init.min.js does. */
async function inlineSegmentKeys(
  m3u8Text: string,
  playerUrl: string,
  kw: string,
  kwTime: AvsKeyWrapTime | null,
): Promise<string> {
  const uris: string[] = [];
  const re = /#EXT-X-KEY:[^\r\n]*?URI="(https?:[^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(m3u8Text)) !== null) {
    if (uris.indexOf(m[1]) === -1) uris.push(m[1]);
  }
  if (!uris.length) return m3u8Text;

  let out = m3u8Text;
  let inlined = 0;
  await Promise.all(
    uris.map(async uri => {
      try {
        const key = await fetchSegKey(uri, kw, playerUrl, kwTime);
        if (!key) return;
        let bin = '';
        for (const b of key) bin += String.fromCharCode(b);
        out = out
          .split('"' + uri + '"')
          .join('"data:application/octet-stream;base64,' + btoa(bin) + '"');
        inlined++;
      } catch (e) {
        debugLog('seg-key error: ' + (e instanceof Error ? e.message : e));
      }
    }),
  );
  debugLog('seg-key inlined ' + inlined + '/' + uris.length);
  if (inlined < uris.length) {
    throw new Error('Không tải được khóa AES-128 của segment.');
  }
  return out;
}

/** Rewrite `/hls/<fileId>.ts?e=` lines to http URLs via HMAC(jtiOdd)+AES-CTR; keep #EXTINF. */
async function decryptM3u8SegmentUrls(
  intermediateM3u8: string,
  jtiOdd: string,
): Promise<string> {
  const lines = intermediateM3u8.split('\n');
  const outLines = lines.slice();
  const hlsRe = /\/hls\/([0-9a-f]{24})\.ts/i;
  let replaced = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(hlsRe);
    if (!m) continue;
    try {
      const fileId = m[1];
      const qIdx = line.indexOf('?');
      const params: Record<string, string> = {};
      if (qIdx >= 0) {
        for (const p of line.slice(qIdx + 1).split('&')) {
          const eq = p.indexOf('=');
          if (eq >= 0) params[p.slice(0, eq)] = p.slice(eq + 1);
        }
      }
      const eParam = params.e || '';
      const iParam = parseInt(params.i || '0', 10) || 0;
      if (!eParam) continue;

      const hmacKey = new TextEncoder().encode(jtiOdd);
      const k = await crypto.subtle.importKey(
        'raw',
        hmacKey as never,
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      );
      const aesKeyRaw = await crypto.subtle.sign(
        'HMAC',
        k,
        new TextEncoder().encode('url-cipher|' + fileId) as never,
      );
      const ctrKey = await crypto.subtle.importKey(
        'raw',
        aesKeyRaw as never,
        { name: 'AES-CTR' },
        false,
        ['decrypt'],
      );
      const counter = new Uint8Array(16);
      counter[12] = (iParam >>> 24) & 0xff;
      counter[13] = (iParam >>> 16) & 0xff;
      counter[14] = (iParam >>> 8) & 0xff;
      counter[15] = iParam & 0xff;
      const dec = await crypto.subtle.decrypt(
        { name: 'AES-CTR', counter: counter as never, length: 64 },
        ctrKey,
        b64urlDecode(eParam) as never,
      );
      const url = new TextDecoder().decode(dec);
      if (/^https?:\/\//i.test(url)) {
        outLines[i] = url;
        replaced++;
      }
    } catch {
      //
    }
  }

  const clean = outLines.filter(
    l =>
      l && !l.includes('urn:avs:shield') && !/\/hls\/[0-9a-f]{24}\.ts/i.test(l),
  );
  debugLog(
    'decryptM3u8SegmentUrls replaced=' + replaced + ' lines=' + clean.length,
  );
  return clean.join('\n');
}

/** Decrypt an encrypted server playlist using envelope headers + `_t` GCM blob. */
async function processEncryptedM3u8(
  m3u8Text: string,
  m3u8Headers: Record<string, string>,
  avsToken: string,
): Promise<string | null> {
  const jwtParts = avsToken.split('.');
  if (jwtParts.length < 2) return null;

  let jti = '';
  try {
    const payload = JSON.parse(b64urlToString(jwtParts[1]));
    jti = String(payload.jti || '');
  } catch {
    debugLog('JWT payload parse fail');
  }
  if (!jti) return null;

  let jtiOdd = '';
  for (let i = 0; i < jti.length; i++) {
    if (i % 2 === 1) jtiOdd += jti[i];
  }
  debugLog('jtiOdd len=' + jtiOdd.length);

  let cn = '';
  let sk = '';
  let ts = '0';
  let uid = 'anon';

  const envHeader =
    m3u8Headers['x-envelope'] ||
    m3u8Headers['x-avs-envelope'] ||
    m3u8Headers['x-stream-envelope'] ||
    '';
  if (envHeader) {
    const envJson = parseEnvelope(envHeader);
    if (envJson) {
      cn = envJson.cn || '';
      sk = envJson.sk || '';
      ts = envJson.ts || '0';
      uid = envJson.uid || 'anon';
      debugLog('envelope ok cn=' + cn.slice(0, 12));
    }
  }
  if (!cn) cn = m3u8Headers['x-edge-tag'] || '';
  if (!sk) sk = m3u8Headers['x-cache-node'] || '';
  if (!ts || ts === '0') ts = m3u8Headers['x-request-trace'] || '0';
  if (uid === 'anon') {
    const pd = m3u8Headers['x-proxy-digest'];
    if (pd) {
      try {
        uid = decodeURIComponent(pd);
      } catch {
        uid = pd;
      }
    }
  }
  if (!cn || !sk) {
    debugLog('missing cn/sk');
    return null;
  }

  const lines = m3u8Text.split('\n');
  const tValues: string[] = [];
  const headerLines: string[] = [];
  for (const rawLine of lines) {
    const line = rawLine;
    if (line.startsWith('#') || line.trim() === '') {
      if (
        !/^#EXTINF:/i.test(line) &&
        !/^#EXT-X-ENDLIST/i.test(line) &&
        !/^#EXT-X-KEY/i.test(line)
      ) {
        headerLines.push(line);
      }
    } else {
      const tm = line.match(/[?&]_t=([^&\s]+)/);
      if (tm) tValues.push(tm[1]);
    }
  }
  if (!tValues.length) {
    debugLog('no _t values');
    return null;
  }
  debugLog(
    '_t count=' +
      tValues.length +
      ' cn=' +
      cn.slice(0, 10) +
      ' sk=' +
      sk.slice(0, 10),
  );

  const concatenated = tValues.join('');
  const cnBytes = b64urlDecode(cn);
  const iv = cnBytes.slice(0, Math.min(12, cnBytes.length));

  const unshuffleFns: ((s: string) => string)[] = [
    s => stringUnshuffle(s, sk),
    s => s,
  ];
  const hmacFormats = [
    uid + ':' + ts + ':' + sk + ':0',
    uid + ':' + ts + ':' + sk,
  ];

  for (const unshuffleFn of unshuffleFns) {
    for (const hmacData of hmacFormats) {
      try {
        const unshuffled = unshuffleFn(concatenated);
        const encryptedBlob = b64urlDecode(unshuffled);
        const macKey = await crypto.subtle.importKey(
          'raw',
          cnBytes as never,
          { name: 'HMAC', hash: 'SHA-256' },
          false,
          ['sign'],
        );
        const gcmKeyRaw = await crypto.subtle.sign(
          'HMAC',
          macKey,
          new TextEncoder().encode(hmacData) as never,
        );
        const gcmKey = await crypto.subtle.importKey(
          'raw',
          gcmKeyRaw as never,
          { name: 'AES-GCM' },
          false,
          ['decrypt'],
        );
        const rawResult = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: iv as never, tagLength: 128 },
          gcmKey,
          encryptedBlob as never,
        );
        const rawBytes = new Uint8Array(rawResult);
        let m3u8Body = new TextDecoder().decode(rawBytes);
        if (!m3u8Body.includes('#EXTINF') && !m3u8Body.includes('/hls/')) {
          m3u8Body = new TextDecoder().decode(descramble(rawBytes, sk, ts));
        }

        let fullM3u8Text = headerLines.join('\n') + '\n' + m3u8Body;
        if (!/^#EXTM3U/m.test(fullM3u8Text.trimStart())) {
          fullM3u8Text =
            '#EXTM3U\n' + fullM3u8Text.replace(/^#EXTM3U[^\n]*\n?/i, '');
        }
        if (!fullM3u8Text.includes('#EXT-X-ENDLIST')) {
          fullM3u8Text += '\n#EXT-X-ENDLIST';
        }

        if (/\/hls\/[0-9a-f]{24}\.ts\?e=/i.test(fullM3u8Text) && jtiOdd) {
          debugLog('GCM ok → url-cipher path');
          return await decryptM3u8SegmentUrls(fullM3u8Text, jtiOdd);
        }
        if (m3u8Body.includes('#EXTINF')) {
          debugLog('GCM ok → plaintext m3u8 body');
          return fullM3u8Text;
        }
      } catch {
        // next unshuffle / hmac combo
      }
    }
  }

  debugLog('GCM decrypt failed all combos');
  return null;
}

export async function resolveGoogleApisCdn(
  playerUrl: string,
): Promise<ResolvedMedia> {
  return decryptGoogleApisCdn(playerUrl);
}

/** Fetch player page + playlist, then decrypt it. */
async function decryptGoogleApisCdn(playerUrl: string): Promise<ResolvedMedia> {
  const videoHash = (playerUrl.match(/\/player\/([0-9a-f]+)/) || [])[1];
  const baseUrl = (playerUrl.match(/^(https?:\/\/[^/]+)/) || [])[1];
  if (!videoHash || !baseUrl) {
    throw new Error('Không tìm thấy video hash/baseUrl trong URL player.');
  }
  debugLog(
    'player hash=' +
      videoHash.slice(0, 12) +
      '… base=' +
      baseUrl +
      ' origin=' +
      (typeof location !== 'undefined' ? location.origin : '?'),
  );

  const playerRes = await fetchPlayerPage(playerUrl);
  const html = playerRes.text;
  const rawToken = extractAvsToken(html);
  if (!rawToken) {
    const idx = html.indexOf('avsToken');
    debugLog(
      'player page no avsToken HTTP=' +
        playerRes.status +
        ' html=' +
        html.length +
        ' idx=' +
        idx +
        ' decl=' +
        (idx >= 0
          ? html.slice(Math.max(0, idx - 40), idx + 90).replace(/\s+/g, ' ')
          : 'absent') +
        ' challenge=' +
        /Just a moment|Enable JavaScript and cookies|cf_chl_opt/i.test(html),
    );
    throw new Error(
      'Trang player không có avsToken (HTTP ' +
        playerRes.status +
        ', ' +
        html.length +
        ' bytes).',
    );
  }
  debugLog('token literal len=' + rawToken.length + ' html=' + html.length);

  const { pv, sk } = computeAvsPv(html);
  if (!sk) {
    throw new Error(
      'Không tính được session token (script pv không chạy được).',
    );
  }
  const kw = extractAvsKw(html);
  const kwTime = extractAvsKeyWrapTime(html);
  debugLog('kw=' + (kw ? kw.slice(0, 8) + '…' : 'none'));
  const m3u8Url =
    baseUrl +
    '/playlist/' +
    videoHash +
    '/playlist.m3u8?token=' +
    encodeURIComponent(sk) +
    '&fc=' +
    encodeURIComponent(btoa(new URL(baseUrl).hostname)) +
    '&pv=' +
    encodeURIComponent(pv);
  lastPlayerUrl = playerUrl;
  const m3u8Res = await cdnFetch(
    m3u8Url,
    Object.assign({ Referer: playerUrl }, bypassHeaders()),
  );
  const m3u8Text = m3u8Res.text;
  debugLog(
    'playlist HTTP=' +
      m3u8Res.status +
      ' size=' +
      m3u8Text.length +
      ' pv=' +
      pv +
      ' env=' +
      (m3u8Res.headers['x-envelope'] ? 'yes' : 'no') +
      ' cn=' +
      (m3u8Res.headers['x-edge-tag'] || '-').slice(0, 10),
  );
  if (m3u8Res.status !== 200) {
    throw new Error(
      'Playlist HTTP ' +
        m3u8Res.status +
        ': ' +
        m3u8Text.slice(0, 120).replace(/\s+/g, ' '),
    );
  }

  // Newer hosts (stream.googleapiscdn.com) answer with a plaintext playlist
  // whose segment URLs are already absolute; only the older storage host
  // encrypts the body into `_t` blobs.
  const isEncrypted = /[?&]_t=/.test(m3u8Text) && /[?&]_c=/.test(m3u8Text);
  if (!isEncrypted) {
    debugLog('playlist plaintext, no decrypt needed');
    const playable = await inlineSegmentKeys(m3u8Text, playerUrl, kw, kwTime);
    return {
      type: 'sources',
      sources: [{ file: buildM3u8DataUri(playable), type: 'hls' }],
    };
  }

  const decrypted = await processEncryptedM3u8(
    m3u8Text,
    m3u8Res.headers || {},
    sk,
  );
  if (!decrypted || !decrypted.trim()) {
    throw new Error('Giải mã googleapis thất bại.');
  }
  const segCount = decrypted
    .split('\n')
    .filter(l => l.trim().startsWith('http')).length;
  debugLog('decrypt OK, ' + segCount + ' segments');
  const playable = await inlineSegmentKeys(decrypted, playerUrl, kw, kwTime);
  return {
    type: 'sources',
    sources: [{ file: buildM3u8DataUri(playable), type: 'hls' }],
  };
}
