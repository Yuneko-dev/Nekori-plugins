import { BrowserWindow, type Event, type Session } from 'electron';
import { type WebViewCommand } from '@nekori/api';

import { PluginWebViewDocuments } from './plugin-webview-documents';

type Pending = {
  resolve(value: string | null): void;
  reject(error: Error): void;
};

const crossOriginMessage = 'WebView: cross-origin URL is not allowed';

function canNavigate(url: string, origin: string): boolean {
  return (
    url === 'about:blank' ||
    (/^https?:\/\//i.test(url) && URL.parse(url)?.origin === origin)
  );
}

/** Chromium backend; scripts and compatibility behavior belong to NekoriAPI. */
export class ElectronPluginWebView {
  readonly window: BrowserWindow;
  private readonly navigationOrigin?: string;
  private documents: PluginWebViewDocuments;
  private frame = '';
  private contexts = new Set<number>();
  private document?: string;
  private navigation?: Pending & { waitUntil: string };
  private evaluations = new Map<string, Pending>();
  private dead = false;
  private httpStatus = 0;
  private pendingHttpStatus?: number;

  constructor(
    session: Session,
    options: {
      bootstrap: string;
      userAgent?: string;
      navigationOrigin?: string;
    },
    private closed: (code: string, message: string) => void,
  ) {
    this.navigationOrigin = options.navigationOrigin;
    this.window = new BrowserWindow({
      show: false,
      width: 1000,
      height: 800,
      webPreferences: {
        session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    this.documents = new PluginWebViewDocuments(
      this.window.webContents,
      options.bootstrap,
      this.navigationOrigin,
    );
    if (options.userAgent)
      this.window.webContents.setUserAgent(options.userAgent);
    this.window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    this.window.on('close', () => {
      if (!this.dead)
        this.closed('WEBVIEW_USER_CANCELLED', 'WebView was closed by the user');
    });
    this.window.webContents.on('render-process-gone', () => {
      this.closed('WEBVIEW_RENDERER_GONE', 'Plugin WebView renderer stopped');
      this.close();
    });
    const { navigationOrigin } = options;
    if (navigationOrigin === undefined) {
      this.window.webContents.on('will-navigate', event => {
        if (!/^https?:\/\//i.test(event.url)) event.preventDefault();
      });
      return;
    }
    const guardNavigation = (
      event: Event<{ url: string; isMainFrame: boolean }>,
    ) => {
      if (canNavigate(event.url, navigationOrigin)) return;
      event.preventDefault();
      if (event.isMainFrame)
        this.closed('WEBVIEW_NAVIGATION_BLOCKED', crossOriginMessage);
    };
    this.window.webContents.on('will-frame-navigate', guardNavigation);
    this.window.webContents.on('will-redirect', guardNavigation);
  }

  async initialize() {
    // Start the hidden renderer before waiting for CDP commands; no site is loaded yet.
    await this.window.loadURL('about:blank');
    const debug = this.window.webContents.debugger;
    debug.attach('1.3');
    debug.on('message', (_event, method, data) => {
      if (
        method === 'Network.responseReceived' &&
        data.type === 'Document' &&
        data.frameId === this.frame
      ) {
        this.httpStatus = data.response.status;
        this.pendingHttpStatus = data.response.status;
      }
      if (
        method === 'Runtime.executionContextCreated' &&
        data.context.auxData?.isDefault &&
        data.context.auxData?.frameId === this.frame &&
        (this.navigationOrigin === undefined ||
          data.context.origin === this.navigationOrigin)
      )
        this.contexts.add(data.context.id);
      if (method === 'Runtime.executionContextDestroyed') {
        this.contexts.delete(data.executionContextId);
      }
      if (method === 'Runtime.executionContextsCleared') {
        this.contexts.clear();
        this.document = undefined;
        this.httpStatus = this.pendingHttpStatus ?? 0;
        this.pendingHttpStatus = undefined;
        this.failEvaluations('WEBVIEW_NAVIGATION_CHANGED: Document navigated');
      }
      if (
        method === 'Runtime.bindingCalled' &&
        data.name === '__nekoriWebViewPost' &&
        this.contexts.has(data.executionContextId)
      )
        this.receive(data.payload);
      if (method === 'Fetch.requestPaused')
        void this.documents
          .requestPaused(this.frame, data)
          .catch(error => this.navigation?.reject(error));
    });
    await debug.sendCommand('Page.enable');
    this.frame = (
      await debug.sendCommand('Page.getFrameTree')
    ).frameTree.frame.id;
    await debug.sendCommand('Runtime.enable');
    await debug.sendCommand('Network.enable');
    await debug.sendCommand('Runtime.addBinding', {
      name: '__nekoriWebViewPost',
    });
    await this.documents.install();
  }

  private receive(wire: string) {
    if (this.dead) return;
    let value;
    try {
      value = JSON.parse(wire);
    } catch {
      return;
    }
    if (value.kind === 'boot') {
      this.document = value.documentId;
      this.pendingHttpStatus = undefined;
    }
    if (value.documentId !== this.document) return;
    if (value.kind === 'result') {
      this.evaluations.get(value.requestId)?.resolve(wire);
      this.evaluations.delete(value.requestId);
    } else if (
      value.kind === 'load' ||
      value.kind === this.navigation?.waitUntil
    )
      this.navigation?.resolve(JSON.stringify({ status: this.httpStatus }));
  }

  async command(command: WebViewCommand): Promise<string | null> {
    if (this.dead) throw new Error('WEBVIEW_CLOSED: WebView has ended');
    const debug = this.window.webContents.debugger;
    switch (command.kind) {
      case 'addInitScript':
        await this.documents.install(command.script);
        return null;
      case 'load':
      case 'loadHtml': {
        if (this.navigation)
          throw new Error('WEBVIEW_BUSY: Navigation is in progress');
        const url = command.kind === 'load' ? command.url : command.baseURL;
        if (
          this.navigationOrigin !== undefined &&
          !canNavigate(url, this.navigationOrigin)
        )
          throw new Error('WEBVIEW_NAVIGATION_BLOCKED: ' + crossOriginMessage);
        this.document = undefined;
        this.httpStatus = 0;
        this.pendingHttpStatus = undefined;
        this.failEvaluations('WEBVIEW_NAVIGATION_CHANGED: Document navigated');
        let navigation!: Pending & { waitUntil: string };
        const done = new Promise<string | null>((resolve, reject) => {
          navigation = { resolve, reject, waitUntil: command.waitUntil };
          this.navigation = navigation;
        });
        void done.catch(() => {});
        const headers =
          command.kind === 'load'
            ? Object.entries(command.headers)
                .map(([key, value]) => key + ': ' + value)
                .join('\r\n')
            : '';
        try {
          await this.documents.prepare(
            url,
            command.kind === 'loadHtml' ? command.html : undefined,
          );
          void this.window
            .loadURL(url, { extraHeaders: headers })
            .catch(error => navigation.reject(error));
          return await done;
        } finally {
          if (this.navigation === navigation) this.navigation = undefined;
        }
      }
      case 'evaluate': {
        if (!this.document)
          throw new Error('WEBVIEW_NAVIGATION_CHANGED: Document is not ready');
        const contextId = [...this.contexts].at(-1);
        if (contextId === undefined)
          throw new Error('WEBVIEW_NAVIGATION_CHANGED: Document is not ready');
        const done = new Promise<string | null>((resolve, reject) => {
          this.evaluations.set(command.requestId, { resolve, reject });
        });
        void debug
          .sendCommand('Runtime.evaluate', {
            expression: command.script,
            contextId,
          })
          .then(
            result => {
              if (result.exceptionDetails)
                this.evaluations
                  .get(command.requestId)
                  ?.reject(
                    new Error(
                      'WEBVIEW_SCRIPT: ' + result.exceptionDetails.text,
                    ),
                  );
            },
            error => this.evaluations.get(command.requestId)?.reject(error),
          );
        try {
          return await done;
        } finally {
          this.evaluations.delete(command.requestId);
        }
      }
      case 'show':
        this.window.show();
        return null;
      case 'hide':
        this.window.hide();
        return null;
    }
  }

  private failEvaluations(message: string) {
    for (const pending of this.evaluations.values())
      pending.reject(new Error(message));
    this.evaluations.clear();
  }
  close() {
    if (this.dead) return;
    this.dead = true;
    this.navigation?.reject(new Error('WEBVIEW_CLOSED: WebView has ended'));
    this.failEvaluations('WEBVIEW_CLOSED: WebView has ended');
    if (!this.window.isDestroyed()) this.window.destroy();
  }
}
