import { BrowserWindow, type Event, type Session } from 'electron';
import { type WebViewCommand } from '@nekori/api';

import { PluginWebViewDocuments } from './plugin-webview-documents';

type Pending = {
  resolve(value: string | null): void;
  reject(error: Error): void;
};

export const BLOCKED_NAVIGATION_MESSAGE =
  'WEBVIEW_NAVIGATION_BLOCKED: Navigation to disallowed origin blocked';

export function normalizeOrigin(url: unknown): string | null {
  if (typeof url !== 'string' || url.length === 0 || url.trim() !== url)
    return null;
  for (let i = 0; i < url.length; i++) {
    const code = url.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return null;
  }
  const schemeEnd = url.indexOf('://');
  if (schemeEnd <= 0) return null;
  const scheme = url.slice(0, schemeEnd).toLowerCase();
  if (scheme !== 'http' && scheme !== 'https') return null;
  const rest = url.slice(schemeEnd + 3);
  const authorityEnd = rest.search(/[/?#]/);
  const authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
  if (!authority) return null;
  for (let i = 0; i < authority.length; i++) {
    const ch = authority[i];
    if (authority.charCodeAt(i) <= 0x20 || ch === '@' || ch === '\\')
      return null;
  }
  let rawHost: string;
  let rawPort: string | undefined;
  if (authority.startsWith('[')) {
    const close = authority.indexOf(']');
    if (close <= 1) return null;
    rawHost = authority.slice(0, close + 1);
    const suffix = authority.slice(close + 1);
    if (suffix === '') rawPort = undefined;
    else if (suffix.startsWith(':')) rawPort = suffix.slice(1);
    else return null;
  } else {
    if (authority.includes(']')) return null;
    const colon = authority.indexOf(':');
    if (colon < 0) {
      rawHost = authority;
    } else {
      if (authority.indexOf(':', colon + 1) >= 0) return null;
      rawHost = authority.slice(0, colon);
      rawPort = authority.slice(colon + 1);
    }
  }
  if (!rawHost) return null;
  for (let i = 0; i < rawHost.length; i++) {
    const ch = rawHost[i];
    if (
      rawHost.charCodeAt(i) <= 0x20 ||
      ch === '*' ||
      ch === '/' ||
      ch === '\\' ||
      ch === '?' ||
      ch === '#' ||
      ch === '@'
    )
      return null;
  }
  if (rawPort !== undefined) {
    if (!/^[0-9]+$/.test(rawPort)) return null;
    const port = Number(rawPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  }
  try {
    const parsed = new URL(`${scheme}://${authority}`);
    if (
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      parsed.username ||
      parsed.password ||
      !parsed.origin ||
      parsed.origin === 'null'
    )
      return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/** Chromium backend; scripts and compatibility behavior belong to NekoriAPI. */
export class ElectronPluginWebView {
  readonly window: BrowserWindow;
  private readonly allowedOrigin?: string;
  private documents: PluginWebViewDocuments;
  private frame = '';
  private contexts = new Map<number, string>();
  private document?: string;
  private navigation?: Pending & { waitUntil: string };
  private evaluations = new Map<string, Pending>();
  private dead = false;
  private httpStatus = 0;
  private pendingHttpStatus?: number;

  constructor(
    session: Session,
    options: { bootstrap: string; userAgent?: string; allowedOrigin?: string },
    private closed: (code: string, message: string) => void,
  ) {
    if (options.allowedOrigin !== undefined && options.allowedOrigin !== null) {
      const normalized = normalizeOrigin(options.allowedOrigin);
      if (!normalized) throw new Error('Invalid allowedOrigin');
      this.allowedOrigin = normalized;
    }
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
      this.allowedOrigin,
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
    const guardNavigation = (
      event: Event<{ url: string; isMainFrame: boolean }>,
    ) => {
      if (!event.isMainFrame) {
        if (!/^https?:\/\//i.test(event.url)) event.preventDefault();
        return;
      }
      if (!this.isUrlAllowed(event.url)) {
        event.preventDefault();
        this.navigation?.reject(new Error(BLOCKED_NAVIGATION_MESSAGE));
      }
    };
    this.window.webContents.on('will-navigate', guardNavigation);
    this.window.webContents.on('will-redirect', guardNavigation);
  }

  private isUrlAllowed(url: string): boolean {
    const origin = normalizeOrigin(url);
    if (!origin) return false;
    return !this.allowedOrigin || origin === this.allowedOrigin;
  }

  private isContextAllowed(contextId: number): boolean {
    const origin = this.contexts.get(contextId);
    if (!origin) return false;
    return !this.allowedOrigin || origin === this.allowedOrigin;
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
        data.context.auxData?.frameId === this.frame
      ) {
        const origin = normalizeOrigin(data.context.origin);
        if (origin && (!this.allowedOrigin || origin === this.allowedOrigin)) {
          this.contexts.set(data.context.id, origin);
        }
      }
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
        this.isContextAllowed(data.executionContextId)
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
        if (!this.isUrlAllowed(url))
          throw new Error(BLOCKED_NAVIGATION_MESSAGE);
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
        const contextId = [...this.contexts.keys()].at(-1);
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
