/* eslint-disable @typescript-eslint/no-this-alias */
import { isTextRequest, stripPngWrapper, transformMasterPlaylist } from './hls';

type PlayerSource = {
  url: string;
  label: string;
  kind: string;
};

type HlsContext = {
  url?: string;
  type?: string;
  responseType?: string;
  rangeStart?: number;
  rangeEnd?: number;
};

type HlsStats = {
  aborted: boolean;
  loaded: number;
  retry: number;
  total: number;
  chunkCount: number;
  bwEstimate: number;
  loading: { start: number; first: number; end: number };
  parsing: { start: number; end: number };
  buffering: { start: number; first: number; end: number };
};

type HlsCallbacks = {
  onSuccess: (
    response: { data: string | ArrayBuffer; url: string; code?: number },
    stats: HlsStats,
    context: HlsContext,
    networkDetails: unknown,
  ) => void;
  onError: (
    error: { code: number; text: string },
    context: HlsContext,
    networkDetails: unknown,
    stats: HlsStats,
  ) => void;
};

type LoaderInstance = {
  context: HlsContext | null;
  aborted: boolean;
  controller: AbortController | null;
  stats: HlsStats;
  destroy: () => void;
  abort: () => void;
  getCacheAge: () => null;
  getResponseHeader: () => null;
  getResponseData: (xhr: unknown) => unknown;
  load: (context: HlsContext, config: unknown, callbacks: HlsCallbacks) => void;
};

function createStats(): HlsStats {
  return {
    aborted: false,
    loaded: 0,
    retry: 0,
    total: 0,
    chunkCount: 0,
    bwEstimate: 0,
    loading: { start: 0, first: 0, end: 0 },
    parsing: { start: 0, end: 0 },
    buffering: { start: 0, first: 0, end: 0 },
  };
}

void (async () => {
  const reader = window.nekori;
  if (!reader) throw new Error('Reader is unavailable');
  await reader.ready;

  const player = reader.player;
  if (!player) throw new Error('Video player is unavailable');

  const container = document.getElementById('film4k-player');
  if (!container) throw new Error('Film4k player container missing');

  const debugEnabled = container.getAttribute('data-debug') === '1';
  const stereoOnly = container.getAttribute('data-audio') !== 'original';
  const autoViSub = container.getAttribute('data-auto-vi-sub') !== '0';
  const site = (
    container.getAttribute('data-site') || 'https://film4k.net'
  ).replace(/\/+$/, '');

  if (debugEnabled) player.setDebug(true);

  const debugLog = (message: string) => {
    try {
      player.log('[Film4k] ' + message);
    } catch {
      // ignore log errors
    }
  };

  let sources: PlayerSource[] = [];
  try {
    sources = JSON.parse(container.getAttribute('data-sources') || '[]');
  } catch (error) {
    debugLog('sources parse failed: ' + String(error));
  }
  if (!sources.length) {
    reader.error('Film4k: không có nguồn phát hợp lệ.');
    return;
  }

  let playTicket = '';
  let ticketAttempted = false;

  async function tryFetchPlayTicket(signal?: AbortSignal): Promise<string> {
    if (playTicket) return playTicket;
    if (ticketAttempted) return '';
    ticketAttempted = true;
    const ticketUrl = `${site}/api/play-ticket`;
    for (const run of [
      () =>
        fetch(ticketUrl, {
          method: 'POST',
          credentials: 'include',
          signal,
          headers: { Accept: 'application/json' },
        }),
      () =>
        reader.fetch(ticketUrl, {
          method: 'POST',
          signal,
          headers: { Accept: 'application/json', Referer: `${site}/` },
        }),
    ]) {
      try {
        const res = await run();
        if (!res.ok) continue;
        const json = (await res.json()) as { token?: string };
        if (json?.token) {
          playTicket = json.token;
          debugLog('acquired play-ticket');
          return playTicket;
        }
      } catch {
        // try next strategy
      }
    }
    return '';
  }

  function isProtectedApi(url: string): boolean {
    try {
      return /^\/api\/(hls|live|proxy|tv|sports\/live|tflix-live)(\/|\?|$)/.test(
        new URL(url, site).pathname,
      );
    } catch {
      return false;
    }
  }

  async function fetchResource(
    url: string,
    context: HlsContext,
    signal?: AbortSignal,
  ): Promise<{ buffer: ArrayBuffer; status: number; finalUrl: string }> {
    const hasRange =
      typeof context.rangeStart === 'number' &&
      typeof context.rangeEnd === 'number' &&
      context.rangeEnd > context.rangeStart;

    const buildHeaders = (includeReferer: boolean): Record<string, string> => {
      const headers: Record<string, string> = { Accept: '*/*' };
      if (includeReferer) headers.Referer = `${site}/`;
      if (hasRange) {
        headers.Range = `bytes=${context.rangeStart}-${context.rangeEnd! - 1}`;
      }
      if (playTicket && isProtectedApi(url)) {
        headers['X-F4K-PT'] = playTicket;
      }
      return headers;
    };

    const runStrategies = async (): Promise<Response> => {
      const attempts: { name: string; run: () => Promise<Response> }[] = [
        {
          name: 'direct',
          run: () =>
            fetch(url, {
              credentials: 'omit',
              signal,
              headers: buildHeaders(false),
            }),
        },
        {
          name: 'proxy',
          run: () =>
            reader.fetch(url, {
              signal,
              headers: buildHeaders(true),
            }),
        },
      ];

      let lastStatus = 0;
      let lastError = '';
      for (const attempt of attempts) {
        try {
          const res = await attempt.run();
          if (res.ok) return res;
          lastStatus = res.status;
          lastError = `HTTP ${res.status}`;
          debugLog(
            `fetch[${attempt.name}] HTTP ${res.status} ${url.slice(0, 90)}`,
          );
          if (res.status === 401 || res.status === 403) {
            if (attempt.name === 'direct') continue;
            return res;
          }
        } catch (error) {
          if (signal?.aborted) throw error;
          lastError = error instanceof Error ? error.message : String(error);
          debugLog(
            `fetch[${attempt.name}] error: ${lastError} ${url.slice(0, 90)}`,
          );
        }
      }
      const err = Object.assign(
        new Error(lastError || `HTTP ${lastStatus || 0}`),
        { code: lastStatus },
      );
      throw err;
    };

    let response = await runStrategies();
    if (
      (response.status === 401 || response.status === 403) &&
      isProtectedApi(url)
    ) {
      const token = await tryFetchPlayTicket(signal);
      if (token) {
        response = await runStrategies();
      }
    }
    if (!response.ok) {
      throw Object.assign(new Error(`HTTP ${response.status}`), {
        code: response.status,
      });
    }

    let buffer = await response.arrayBuffer();
    if (hasRange && response.status !== 206) {
      buffer = buffer.slice(context.rangeStart!, context.rangeEnd!);
    }
    return {
      buffer,
      status: response.status,
      finalUrl: response.url || url,
    };
  }

  function createFilm4kLoader() {
    let activeSourceIndex = 0;

    function Film4kLoader(this: LoaderInstance) {
      this.context = null;
      this.aborted = false;
      this.controller = null;
      this.stats = createStats();
    }

    Film4kLoader.prototype.destroy = function (this: LoaderInstance) {
      this.abort();
    };

    Film4kLoader.prototype.abort = function (this: LoaderInstance) {
      this.aborted = true;
      this.stats.aborted = true;
      if (this.controller) this.controller.abort();
      this.controller = null;
    };

    Film4kLoader.prototype.getCacheAge = function () {
      return null;
    };

    Film4kLoader.prototype.getResponseHeader = function () {
      return null;
    };

    Film4kLoader.prototype.getResponseData = function (xhr: unknown) {
      return (xhr as { response?: unknown })?.response;
    };

    Film4kLoader.prototype.load = function (
      this: LoaderInstance,
      context: HlsContext,
      _config: unknown,
      callbacks: HlsCallbacks,
    ) {
      const self = this;
      self.context = context;
      self.aborted = false;
      self.stats = createStats();
      self.stats.loading.start = performance.now();
      self.controller = new AbortController();

      const rawUrl = context?.url || '';
      const resolvedUrl = (() => {
        try {
          return new URL(rawUrl, site).href;
        } catch {
          return rawUrl;
        }
      })();
      const expectText = isTextRequest(resolvedUrl, context);

      const loadWithFallback = async () => {
        if (context?.type === 'manifest' && sources.length > 1) {
          let lastErr: unknown = null;
          for (let i = activeSourceIndex; i < sources.length; i++) {
            const candidate =
              i === activeSourceIndex ? resolvedUrl : sources[i].url;
            try {
              const result = await fetchResource(
                candidate,
                context,
                self.controller!.signal,
              );
              activeSourceIndex = i;
              return { ...result, attemptUrl: candidate };
            } catch (error) {
              lastErr = error;
              if (self.aborted) throw error;
              debugLog(
                `manifest source ${sources[i].label} failed, trying next`,
              );
            }
          }
          throw lastErr;
        }
        const result = await fetchResource(
          resolvedUrl,
          context,
          self.controller!.signal,
        );
        return { ...result, attemptUrl: resolvedUrl };
      };

      loadWithFallback()
        .then(({ buffer, status, finalUrl, attemptUrl }) => {
          if (self.aborted) return;
          self.controller = null;
          const now = performance.now();
          self.stats.loading.first = now;
          self.stats.loading.end = now;
          self.stats.chunkCount = 1;

          if (expectText) {
            let text = new TextDecoder().decode(buffer);
            if (
              context?.type === 'manifest' ||
              text.includes('#EXT-X-STREAM-INF')
            ) {
              text = transformMasterPlaylist(text, {
                stereoOnly,
                autoViSub,
              });
              debugLog(`master playlist ready (${text.length} chars)`);
            }
            self.stats.loaded = text.length;
            self.stats.total = text.length;
            callbacks.onSuccess(
              { data: text, url: finalUrl || attemptUrl, code: status },
              self.stats,
              context,
              null,
            );
            return;
          }

          const unwrapped = stripPngWrapper(buffer);
          self.stats.loaded = unwrapped.byteLength;
          self.stats.total = unwrapped.byteLength;
          callbacks.onSuccess(
            { data: unwrapped, url: finalUrl || attemptUrl, code: status },
            self.stats,
            context,
            null,
          );
        })
        .catch((error: unknown) => {
          if (self.aborted) return;
          self.controller = null;
          self.stats.loading.end = performance.now();
          const code =
            typeof (error as { code?: number })?.code === 'number'
              ? (error as { code: number }).code
              : 0;
          const message =
            error instanceof Error ? error.message : String(error);
          debugLog(`load failed (${code}): ${message}`);
          callbacks.onError({ code, text: message }, context, null, self.stats);
        });
    };

    return Film4kLoader;
  }

  const Loader = createFilm4kLoader();
  const primary = sources[0];
  debugLog(
    `playing ${primary.label} (${sources.length} source(s)): ${primary.url.slice(0, 96)}`,
  );
  await player.playHls(primary.url, {
    pLoader: Loader,
    fLoader: Loader,
    renderTextTracksNatively: true,
    autoStartLoad: true,
    startFragPrefetch: true,
    maxAudioFramesDrift: 1,
    maxBufferHole: 1.5,
  });
  debugLog('playHls started');
})().catch(error => window.nekori?.error(String(error)));
