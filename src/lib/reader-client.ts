import {
  createReader,
  createRuntimeHost,
  type NativeReaderTransport,
  parseEnvelope,
  type ReaderCommandName,
  readReaderConfig,
} from '@nekori/reader';

async function boot() {
  const config = readReaderConfig(document);
  const scriptUrl = document.querySelector<HTMLScriptElement>(
    '#nekori-source-script',
  )?.dataset.src;
  if (scriptUrl) {
    const response = await fetch(scriptUrl);
    if (!response.ok) throw new Error('Unable to load customJS: ' + scriptUrl);
    config.pluginJavaScript = await response.text();
  }
  let requestId = 0;
  const command = (method: ReaderCommandName, payload?: unknown) => {
    transport.onmessage?.({
      data: JSON.stringify({
        protocolVersion: 1,
        documentId: config.documentId,
        kind: 'command',
        requestId: 'dev-' + ++requestId,
        method,
        payload,
      }),
    });
  };
  const transport: NativeReaderTransport = {
    onmessage: null,
    postMessage(raw) {
      const message = parseEnvelope(raw, config.documentId);
      if (message.kind === 'command') {
        const result =
          message.method === 'media.requestProtectedPlayback'
            ? { payload: true }
            : message.method === 'image.errorReason'
              ? { payload: null }
              : {
                  error: {
                    code: 'unsupported_request',
                    message:
                      'Unsupported Electron reader request: ' + message.method,
                  },
                };
        transport.onmessage?.({
          data: JSON.stringify({
            protocolVersion: 1,
            documentId: config.documentId,
            kind: 'result',
            requestId: message.requestId,
            ...result,
          }),
        });
      } else if (message.kind === 'event') {
        if (message.method === 'reader.error') {
          const payload = message.payload as { message: string };
          console.error('[Reader]', payload.message);
          command('feedback.show', {
            severity: 'error',
            presentation: 'boundary',
            title: 'Reader error',
            message: payload.message,
            dismissible: true,
          });
        } else if (
          message.method === 'reader.refetch' ||
          message.method === 'feedback.retry'
        ) {
          void window.readerDev
            .refetch()
            .catch(error => window.nekori?.error(String(error)));
        } else if (message.method === 'clipboard.copy') {
          void window.readerDev.copy(
            (message.payload as { text: string }).text,
          );
        } else {
          console.debug('[Reader event]', message.method, message.payload);
        }
      } else if (message.kind === 'result' && message.error) {
        console.error('[Reader command]', message.error);
      }
    },
  };
  const host = createRuntimeHost({
    root: document.documentElement,
    config,
    transport,
  });
  const reader = createReader({ root: document.documentElement, host, config });
  void reader.ready
    .then(() => command('anchors.install'))
    .catch(error => reader.error(String(error)));
  window.addEventListener('unhandledrejection', event =>
    reader.error(String(event.reason)),
  );
  window.addEventListener('pagehide', () => reader.dispose(), { once: true });
}

void boot().catch(error => {
  console.error('[Reader boot]', error);
  const message = document.createElement('p');
  message.textContent = 'Reader could not start: ' + String(error);
  document.body.prepend(message);
});

declare global {
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions
  interface Window {
    readerDev: { refetch(): Promise<void>; copy(text: string): Promise<void> };
  }
}
