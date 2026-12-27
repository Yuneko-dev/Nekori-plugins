// The operation signal is local; AbortSignal cannot cross Electron's IPC bridge.
export const electronFetch: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  const { signal, url, method } = request;
  // Chromium filters some request headers (e.g. Referer) before IPC.
  // Preserve explicit host headers while retaining generated multipart boundaries.
  const headers = new Headers(request.headers);
  if (init?.headers)
    new Headers(init.headers).forEach((value, key) => headers.set(key, value));
  signal.throwIfAborted();
  const body = request.body
    ? new Uint8Array(await request.arrayBuffer())
    : undefined;
  signal.throwIfAborted();
  const requestId = crypto.randomUUID();
  const abort = () => {
    void window.electronAPI!.invoke('fetch:abort', requestId);
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    const result = await window.electronAPI!.invoke(
      'fetch:request',
      url,
      {
        method,
        headers: Object.fromEntries(headers.entries()),
        body,
      },
      requestId,
    );
    signal.throwIfAborted();
    const bytes =
      method === 'HEAD' || [204, 205, 304].includes(result.status)
        ? null
        : Uint8Array.from(atob(result.body), c => c.charCodeAt(0));
    const response = new Response(bytes, {
      status: result.status,
      statusText: result.statusText,
      headers: result.headers,
    });
    Object.defineProperties(response, {
      url: { value: result.url },
      redirected: { value: Boolean(result.redirects?.length) },
    });
    return response;
  } finally {
    signal.removeEventListener('abort', abort);
  }
};
