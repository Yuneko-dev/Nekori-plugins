import { parse as parseProto } from 'protobufjs';

export type FetchInit = {
  headers?: Record<string, string | undefined> | Headers;
  method?: string;
  body?: FormData | string;
  [x: string]:
    | string
    | Record<string, string | undefined>
    | undefined
    | FormData
    | Headers;
};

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

export function createFetchHelpers(delegate: typeof fetch) {
  const fetchApi = (url: string, init?: FetchInit) =>
    delegate(url, init as Parameters<typeof fetch>[1]);
  async function fetchText(
    url: string,
    init?: FetchInit,
    encoding?: string,
  ): Promise<string> {
    try {
      const res = await fetchApi(url, init);
      if (!res.ok) return '';
      const buf = await res.arrayBuffer();
      return new TextDecoder(encoding).decode(buf);
    } catch {
      return '';
    }
  }

  type ProtoRequestInit = {
    proto: string;
    requestType: string;
    requestData?: Record<string, unknown>;
    responseType: string;
  };

  const BYTE_MARK = BigInt((1 << 8) - 1);

  const fetchProto = async function <ReturnType>(
    protoInit: ProtoRequestInit,
    url: string,
    init?: FetchInit,
  ) {
    const protoRoot = parseProto(protoInit.proto).root;
    const RequestMessge = protoRoot.lookupType(protoInit.requestType);
    if (RequestMessge.verify(protoInit.requestData || {})) {
      throw new Error('Invalid Proto');
    }
    const encodedrequest = RequestMessge.encode(
      protoInit.requestData || {},
    ).finish();
    const requestLength = BigInt(encodedrequest.length);
    const headers = new Uint8Array(
      Array(5)
        .fill(0)
        .map((v, idx) => {
          if (idx === 0) return 0;
          return Number(
            (requestLength >> BigInt(8 * (5 - idx - 1))) & BYTE_MARK,
          );
        }),
    );

    const mergedInit = { ...init };
    if (!mergedInit.headers) mergedInit.headers = {};

    const bodyArray = new Uint8Array(headers.length + encodedrequest.length);
    bodyArray.set(headers, 0);
    bodyArray.set(encodedrequest, headers.length);

    return delegate(url, {
      method: 'POST',
      ...(mergedInit as Parameters<typeof fetch>[1]),
      body: bodyArray,
    })
      .then(r => r.arrayBuffer())
      .then(arr => {
        const payload = new Uint8Array(arr);
        const length = Number(
          BigInt(payload[1] << 24) |
            BigInt(payload[2] << 16) |
            BigInt(payload[3] << 8) |
            BigInt(payload[4]),
        );
        const ResponseMessage = protoRoot.lookupType(protoInit.responseType);
        return ResponseMessage.decode(payload.slice(5, 5 + length));
      }) as ReturnType;
  };

  return { fetchApi, fetchText, fetchProto };
}

export const { fetchApi, fetchText, fetchProto } =
  createFetchHelpers(electronFetch);
