import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import process from 'node:process';

import init, { type WebViewBackend } from '@nekori/api';
import { app, session } from 'electron';

import { ElectronPluginWebView } from '../../electron/main/plugin-webview';

app.setPath('userData', join(process.env.NEKORI_WEBVIEW_CHECK!, 'profile'));
app.on('window-all-closed', () => {
  /* Keep the test host alive between pages. */
});
const pages = new Map<string, ElectronPluginWebView>();
const listeners = new Map<string, (code: string, message: string) => void>();
const backend: WebViewBackend = {
  async open(id, options) {
    const page = new ElectronPluginWebView(
      session.defaultSession,
      options,
      (code, message) => {
        listeners.get(id)?.(code, message);
        page.close();
        pages.delete(id);
      },
    );
    pages.set(id, page);
    await page.initialize();
    if (process.env.NEKORI_WEBVIEW_DEBUG)
      page.window.webContents.debugger.on('message', (_event, method, data) => {
        if (
          [
            'Runtime.executionContextCreated',
            'Runtime.exceptionThrown',
            'Runtime.bindingCalled',
            'Fetch.requestPaused',
            'Page.frameNavigated',
          ].includes(method)
        )
          console.log(method, JSON.stringify(data).slice(0, 500));
      });
  },
  command: (id, command) => pages.get(id)!.command(command),
  async close(id) {
    pages.get(id)?.close();
    pages.delete(id);
  },
  onClosed(id, listener) {
    listeners.set(id, listener);
    return () => {
      listeners.delete(id);
    };
  },
};

const server = createServer((request, response) => {
  if (request.url === '/redirect') {
    response.writeHead(302, { Location: '/dynamic' });
    response.end();
    return;
  }
  response.writeHead(request.url === '/error' ? 403 : 200, {
    'Content-Type': 'text/html',
    'Content-Security-Policy': "script-src 'unsafe-inline'; object-src 'none'",
  });
  response.end(
    '<title>Network page</title><p id="result"></p><script>setTimeout(()=>document.querySelector("#result").textContent="ready",80)</script>',
  );
});

async function check() {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const site = 'http://127.0.0.1:' + port;
  const runtime = init({ webview: backend });
  const operation = `
    const {webview}=require('@nekori/webview');
    const {definePlugin,NekoriEvents}=require('@nekori/api/plugin');
    module.exports.default=definePlugin({apiVersion:3,id:'fixture',name:'Fixture',version:'1.0.0',baseUrl:${JSON.stringify(site)},assets:{icon:'icon.svg'},
      renderHomepage:()=>[], search:()=>({items:[],hasNextPage:false}),
      details:({path})=>({path,title:'Fixture',layout:'flat',chapters:[]}),
      async chapter({ctx,path}) {
        const value=await webview.run({signal:ctx.signal,timeout:10000},async page=>{
          await page.addInitScript('window.order=[1];');
          await page.addInitScript('window.order.push(2);');
          if(path==='network') {
            await page.load(ctx.baseUrl+'/redirect');
            await page.waitFor('return document.querySelector("#result").textContent==="ready";');
            return page.evaluate('return {title:document.title,path:location.pathname};');
          }
          await page.loadHtml('<script>window.observed=[...window.order];</script><p>fixture</p><iframe srcdoc="<p>child</p>"></iframe>',{baseURL:ctx.baseUrl+'/fixture'});
          if(path==='basic') return page.evaluate('await new Promise(r=>setTimeout(r,20));return {order:window.observed,child:typeof frames[0].order,origin:location.origin,arg:args};',{quoted:'x\\"\\n</script>'});
          if(path==='wasm') return page.evaluate('const {instance}=await WebAssembly.instantiate(new Uint8Array([0,97,115,109,1,0,0,0,1,7,1,96,2,127,127,1,127,3,2,1,0,7,7,1,3,97,100,100,0,0,10,9,1,7,0,32,0,32,1,106,11]));return instance.exports.add(20,22);');
          if(path==='invalid') return page.evaluate('return document.body;');
          if(path==='throw') return page.evaluate('throw new Error("fixture failure");');
          if(path==='syntax') return page.evaluate('return !!!;');
          if(path==='timeout') return page.waitFor('return false;',null,{timeout:80,interval:10});
          if(path==='async-timeout') return page.waitFor('return new Promise(()=>{});',null,{timeout:80});
          if(path==='wait-navigation') {
            await page.evaluate('setTimeout(()=>location.href=args.url,10);return null;',{url:ctx.baseUrl+'/dynamic'});
            await page.waitFor('return !!document.querySelector("#result")?.textContent;');
            return page.evaluate('return location.pathname;');
          }
          if(path==='cancel') return page.waitFor('return false;',null,{timeout:8000});
          if(path==='visible') {await page.show();await page.hide();return page.evaluate('await new Promise(r=>setTimeout(r,100));return 7;');}
          if(path==='concurrent-load') return (await Promise.allSettled([page.load(ctx.baseUrl+'/dynamic'),page.load(ctx.baseUrl+'/dynamic')])).map(value=>value.status);
          if(path==='navigation') return page.evaluate('setTimeout(()=>location.href=args.url,10);await new Promise(r=>setTimeout(r,500));return "stale";',{url:ctx.baseUrl+'/dynamic'});
        });
        return {state:'ready',html:JSON.stringify(value)};
      }
    },events=>{events.handle(NekoriEvents.HomepageAction,()=>({items:[],hasNextPage:false}));});`;
  const source = await runtime.load('fixture', operation, 'fixture', true, {
    language: 'English',
  });
  const chapter = async (path: string) => {
    console.log('Checking', path);
    return JSON.parse((await source.chapter({ path, work: '/book' })).html!);
  };
  const basic = await chapter('basic');
  assert.deepEqual(basic.order, [1, 2]);
  assert.equal(basic.child, 'undefined');
  assert.equal(basic.origin, site);
  assert.equal(basic.arg.quoted, 'x"\n</script>');
  assert.equal(await chapter('wasm'), 42);
  assert.deepEqual(await chapter('network'), {
    title: 'Network page',
    path: '/dynamic',
  });
  assert.equal(await chapter('visible'), 7);
  assert.deepEqual(await chapter('concurrent-load'), ['fulfilled', 'rejected']);
  await assert.rejects(chapter('invalid'), /must be JSON/);
  await assert.rejects(chapter('throw'), /fixture failure/);
  await assert.rejects(chapter('syntax'), /WEBVIEW_SCRIPT/);
  await assert.rejects(chapter('timeout'), /timed out/);
  await assert.rejects(chapter('async-timeout'), /timed out/);
  assert.equal(await chapter('wait-navigation'), '/dynamic');
  await assert.rejects(chapter('navigation'), /WEBVIEW_NAVIGATION_CHANGED/);
  const cancel = new AbortController();
  const pending = runtime.call(
    'plugin.chapter',
    { id: 'fixture', path: 'cancel', work: '/book' },
    { signal: cancel.signal },
  );
  setTimeout(() => cancel.abort(), 200);
  await assert.rejects(pending);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(pages.size, 0);
  await runtime.remove('fixture');
  const legacy = await runtime.load(
    'legacy',
    `const {fetchViaWebview}=require('@libs/fetch'); module.exports.default={id:'legacy',name:'Legacy',version:'1',site:${JSON.stringify(site)},async parseChapter(path){const r=await fetchViaWebview(this.site+path,{waitForSelector:path==='/error'?undefined:'#result',settleMs:0,timeoutMs:5000});return JSON.stringify(r);}};`,
  );
  const result = JSON.parse(
    (await legacy.chapter({ path: '/dynamic', work: '/book' })).html!,
  );
  assert.equal(result.ok, true);
  assert.match(result.html, /ready/);
  assert.equal(result.title, 'Network page');
  await assert.rejects(
    legacy.chapter({ path: '/error', work: '/book' }),
    /HTTP 403/,
  );
  await runtime.remove('legacy');
  const template = await runtime.load(
    'template.id',
    readFileSync('.js/plugins/vietnamese/Template.js', 'utf8'),
    'template.id',
    true,
    { language: 'Tiếng Việt' },
  );
  const domDemo = await template.chapter({
    path: '/library/webview/1',
    work: '/library/webview',
  });
  assert.match(domDemo.html!, /siteSawEarly/);
  assert.match(domDemo.html!, /true/);
  const wasmDemo = await template.chapter({
    path: '/library/webview/2',
    work: '/library/webview',
  });
  assert.match(wasmDemo.html!, /42/);
  assert.equal(wasmDemo.noCache, true);
  assert.equal(wasmDemo.noPrefetch, true);
  await runtime.remove('template.id');
  assert.equal(pages.size, 0);
  assert.equal(listeners.size, 0);
  console.log(
    'PASS: eight WebView APIs, init order/frame isolation, async JSON, real origin, network/redirect/CSP, WASM, show/hide, errors, navigation, cancellation and LNReader adapter',
  );
}

void app
  .whenReady()
  .then(check)
  .then(
    () => {
      server.close();
      app.exit(0);
    },
    error => {
      console.error(error);
      pages.forEach(page => page.close());
      server.close();
      app.exit(1);
    },
  );
