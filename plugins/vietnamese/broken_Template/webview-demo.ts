import { type Context } from '@nekori/api/plugin';
import { webview } from '@nekori/webview';

import { escapeHtml, httpsUrl } from './utils';

/** These are source-runtime WebViews, independent of reader customJS assets. */
export async function webviewDemo(
  ctx: Context,
  chapter: number,
): Promise<string> {
  const input =
    chapter === 4 ? String(ctx.settings.webviewUrl ?? '').trim() : '';
  if (chapter === 4 && !input)
    return '<p>Nhập URL HTTPS của bạn trong cài đặt “Trang để thử WebView”.</p>';
  const target = input ? httpsUrl(input) : ctx.baseUrl + '/webview-demo';
  return webview.run(
    {
      signal: ctx.signal,
      timeout: chapter === 3 ? 120_000 : 20_000,
      // Bài này chỉ cần một origin; chuyển hướng sang origin khác sẽ bị chặn.
      allowedOrigin: new URL(target).origin,
      // Giữ user agent mặc định của host; chỉ ghi đè khi website thật yêu cầu.
    },
    async page => {
      await page.addInitScript(`
      window.templateEarly = { state: document.readyState, body: !!document.body };
    `);
      if (chapter === 4) {
        await page.load(target, {
          waitUntil: 'load',
          headers: { 'Accept-Language': 'vi' },
        });
        const result = await page.evaluate(
          `return {title: document.title, url: location.href, length: document.documentElement.outerHTML.length};`,
        );
        return (
          '<h2>Trang tải bằng WebView</h2><pre>' +
          escapeHtml(JSON.stringify(result, null, 2)) +
          '</pre>'
        );
      }
      await page.loadHtml(
        `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Template WebView</title>
      <script>window.siteSawEarly = !!window.templateEarly;</script></head>
      <body><h1>WebView của plugin Template</h1><p id="content">Đang chờ JavaScript…</p>
      <button style="font-size:24px;padding:20px" onclick="window.confirmed=true">Tôi đã thử tương tác</button>
      <script>setTimeout(() => document.querySelector('#content').textContent='Nội dung được tạo sau khi tải trang', 150);</script>
      </body></html>`,
        { baseURL: target, waitUntil: 'domcontentloaded' },
      );
      await page.waitFor(
        `return document.querySelector(args.selector).textContent.startsWith(args.prefix);`,
        { selector: '#content', prefix: 'Nội dung' },
        { timeout: 5000, interval: 50 },
      );
      if (chapter === 3) {
        await page.show();
        await page.waitFor('return window.confirmed === true;', null, {
          timeout: 110_000,
        });
        await page.hide();
        // A hidden page must still be able to finish asynchronous work.
        await page.evaluate(
          'await new Promise(resolve => setTimeout(resolve, 150)); return null;',
        );
      }
      const result =
        chapter === 2
          ? await page.evaluate(`
          const bytes = new Uint8Array([0,97,115,109,1,0,0,0,1,7,1,96,2,127,127,1,127,3,2,1,0,7,7,1,3,97,100,100,0,0,10,9,1,7,0,32,0,32,1,106,11]);
          const { instance } = await WebAssembly.instantiate(bytes);
          return { wasm: instance.exports.add(20,22), expected: 42 };
        `)
          : await page.evaluate(`
          await new Promise(resolve => setTimeout(resolve, 20));
          return { early: window.templateEarly, siteSawEarly: window.siteSawEarly, content: document.querySelector('#content').textContent, interacted: !!window.confirmed };
        `);
      return (
        '<h2>WebView API · Kết quả thực thi</h2><pre>' +
        escapeHtml(JSON.stringify(result, null, 2)) +
        '</pre>'
      );
    },
  );
}
