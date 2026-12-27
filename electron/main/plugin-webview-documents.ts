import type { WebContents } from 'electron';

/** Per-WebContents scripts and supplied HTML; no session-wide protocol overrides. */
export class PluginWebViewDocuments {
  private scripts: string[] = [];
  private scriptId?: string;
  private html?: { url: string; body: string };
  constructor(
    private contents: WebContents,
    private bootstrap: string,
    private navigationOrigin?: string,
  ) {}

  async install(script?: string) {
    if (script !== undefined) this.scripts.push(script);
    const debug = this.contents.debugger;
    if (this.scriptId)
      await debug.sendCommand('Page.removeScriptToEvaluateOnNewDocument', {
        identifier: this.scriptId,
      });
    const originCheck =
      this.navigationOrigin !== undefined
        ? ` && window.location.origin === ${JSON.stringify(this.navigationOrigin)}`
        : '';
    const source = `if (window === window.top${originCheck}) { Object.defineProperty(window, '__nekoriWebViewTransport', {value: Object.freeze({ postMessage: window.__nekoriWebViewPost })});\n${this.bootstrap}\n${this.scripts.join('\n')}\n}`;
    this.scriptId = (
      await debug.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
        source,
      })
    ).identifier;
  }

  async prepare(url: string, html?: string) {
    this.html = html === undefined ? undefined : { url, body: html };
    await this.contents.debugger.sendCommand(
      html === undefined ? 'Fetch.disable' : 'Fetch.enable',
      html === undefined
        ? undefined
        : { patterns: [{ resourceType: 'Document', requestStage: 'Request' }] },
    );
  }

  async requestPaused(
    frame: string,
    data: { frameId: string; requestId: string; request: { url: string } },
  ) {
    const html = this.html;
    const requestUrl = html ? new URL(html.url) : undefined;
    if (requestUrl) requestUrl.hash = '';
    const match =
      html && data.frameId === frame && data.request.url === requestUrl!.href;
    const payload = match
      ? {
          requestId: data.requestId,
          responseCode: 200,
          responseHeaders: [
            { name: 'Content-Type', value: 'text/html; charset=utf-8' },
          ],
          body: Buffer.from(html.body).toString('base64'),
        }
      : { requestId: data.requestId };
    if (match) this.html = undefined;
    await this.contents.debugger.sendCommand(
      match ? 'Fetch.fulfillRequest' : 'Fetch.continueRequest',
      payload,
    );
  }
}
