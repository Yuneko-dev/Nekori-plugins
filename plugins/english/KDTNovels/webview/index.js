// KDT Novels reader script (customJS).
//
// KDT Novels gives chapter text only to its own chapter page: its reader API
// refuses any client that is not a full browser running the page's script.
// The plugin returns a placeholder (div.kdt-reader) instead of text; Nekori
// runs this script in its reader, whose base URL is the plugin's site
// (kdtnovels.net). For each placeholder the script
// loads the site's chapter page in a frame of the reader (same site, so its
// text can be read), waits until the page shows the chapter
// (article.reader-content, formerly div.text-content),
// and puts that text in place of the placeholder. Nothing is solved or
// imitated here: the site's own page does its own work in a real WebView. If
// the page needs the person (a check, a sign-in), the frame is shown so they
// can act on it. A locked chapter is reported as locked.
//
// Inside the frame the page may load scripts only from its own site and from
// Cloudflare's checker (the live page also loads Cloudflare's analytics
// beacon, which is not needed to read; measured 2026-12-03).
//
// Made from the Fenrir Realm plugin's reader script.
(function () {
  'use strict';
  var api = window.nekori;
  // LNReader and other hosts never receive a placeholder from the plugin.
  if (!api || window.__kdtReader) return;
  window.__kdtReader = true;

  // Tests shorten the waits through this; the app never sets it.
  var tuning = window.__kdtReaderTuning || {};
  var TIMEOUT_MS = tuning.timeoutMs || 45000;
  var REVEAL_MS = tuning.revealMs || 12000;
  // How long the person has once the page is shown to them.
  var PERSON_MS = tuning.personMs || 180000;
  var POLL_MS = 250;
  var SETTLE_MS = 500;
  var GUARD_MS = 20;
  var SCRIPT_HOSTS = ['challenges.cloudflare.com'];

  var DROP =
    'style, script, noscript, template, button, svg, form, input, select, textarea, iframe';
  var KEEP_ATTRS = {
    a: ['href'],
    img: ['src', 'alt'],
    td: ['colspan', 'rowspan'],
    th: ['colspan', 'rowspan'],
  };
  var INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;
  var LOCKED = /This chapter is locked/i;

  function log(message) {
    console.log('[kdt-reader] ' + message);
  }
  function collapse(s) {
    return String(s || '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // The page's text as a reader sees it: without the source of its scripts and styles.
  function pageText(doc) {
    if (!doc || !doc.body) return '';
    var out = [];
    var walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        return n.parentElement &&
          n.parentElement.closest('script, style, noscript, template')
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT;
      },
    });
    for (var node = walker.nextNode(); node; node = walker.nextNode())
      out.push(node.data);
    return out.join(' ');
  }

  // {html} once the chapter is shown, {locked: what the page says} for a
  // locked chapter, {pending: what the page shows} before.
  function readerText(doc) {
    var area =
      doc && doc.querySelector('article.reader-content, .text-content');
    if (!area) {
      var shown = collapse(pageText(doc));
      var m = LOCKED.exec(shown);
      if (m) return { locked: shown.slice(m.index, m.index + 160) };
      return { pending: shown ? 'no chapter text yet' : 'empty page' };
    }
    var paragraphs = Array.prototype.filter.call(
      area.querySelectorAll('p'),
      function (p) {
        return collapse(p.textContent).length > 0;
      },
    );
    if (!paragraphs.length) return { pending: 'empty chapter box' };
    var box = area.cloneNode(true);
    Array.prototype.forEach.call(box.querySelectorAll(DROP), function (el) {
      el.remove();
    });
    Array.prototype.forEach.call(box.querySelectorAll('*'), function (el) {
      var keep = KEEP_ATTRS[el.tagName.toLowerCase()] || [];
      Array.prototype.slice.call(el.attributes).forEach(function (attr) {
        var name = attr.name.toLowerCase();
        if (
          keep.indexOf(name) === -1 ||
          ((name === 'href' || name === 'src') && !/^https?:/i.test(attr.value))
        ) {
          el.removeAttribute(attr.name);
        }
      });
    });
    var walker = doc.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (var node = walker.nextNode(); node; node = walker.nextNode()) {
      node.data = node.data.replace(INVISIBLE, '');
    }
    if (collapse(box.textContent).length < 20)
      return { pending: 'chapter box holds no text yet' };
    return { html: box.innerHTML.trim() };
  }

  function scriptAllowed(src, base) {
    var u;
    try {
      u = new URL(String(src), base);
    } catch (e) {
      return false;
    }
    return (
      u.origin === window.location.origin ||
      (u.protocol === 'https:' && SCRIPT_HOSTS.indexOf(u.hostname) !== -1)
    );
  }

  // Keeps every other script out of the page in the frame (see Fenrir Realm's
  // reader script, where the site's ads wrote themselves into the reader).
  function guardFrame(frame) {
    var win, doc;
    try {
      win = frame.contentWindow;
      doc = win && win.document;
    } catch (e) {
      return;
    }
    if (!win || !doc || win.__kdtScriptGate) return;
    var S = win.HTMLScriptElement,
      E = win.Element,
      N = win.Node;
    var srcProp = S && Object.getOwnPropertyDescriptor(S.prototype, 'src');
    if (!srcProp || !srcProp.set) return;
    win.__kdtScriptGate = true;
    var blockedHosts = {};
    var allowed = function (src) {
      var base;
      try {
        base = win.document.baseURI;
      } catch (e) {
        base = window.location.href;
      }
      if (scriptAllowed(src, base)) return true;
      var host;
      try {
        host = new URL(String(src), base).host;
      } catch (e) {
        host = String(src).slice(0, 80);
      }
      if (!blockedHosts[host]) {
        blockedHosts[host] = true;
        log('blocked a script from ' + host + " in KDT Novels' page");
      }
      return false;
    };
    var setAttribute = E.prototype.setAttribute,
      setAttributeNS = E.prototype.setAttributeNS;
    Object.defineProperty(S.prototype, 'src', {
      configurable: true,
      enumerable: srcProp.enumerable,
      get: srcProp.get,
      set: function (value) {
        if (allowed(value)) srcProp.set.call(this, value);
      },
    });
    E.prototype.setAttribute = function (name, value) {
      if (
        this instanceof S &&
        String(name).toLowerCase() === 'src' &&
        !allowed(value)
      )
        return undefined;
      return setAttribute.apply(this, arguments);
    };
    E.prototype.setAttributeNS = function (ns, name, value) {
      if (
        this instanceof S &&
        String(name).toLowerCase() === 'src' &&
        !allowed(value)
      )
        return undefined;
      return setAttributeNS.apply(this, arguments);
    };
    var disarm = function (node) {
      if (!node || (node.nodeType !== 1 && node.nodeType !== 11)) return;
      var scripts =
        node.nodeType === 1 && node.tagName === 'SCRIPT' ? [node] : [];
      if (node.querySelectorAll)
        scripts = scripts.concat(
          Array.prototype.slice.call(node.querySelectorAll('script[src]')),
        );
      scripts.forEach(function (el) {
        var src = el.getAttribute('src');
        if (src === null || allowed(src)) return;
        el.removeAttribute('src');
        setAttribute.call(el, 'type', 'text/x-blocked');
      });
    };
    [
      [N.prototype, ['appendChild', 'insertBefore', 'replaceChild']],
      [
        E.prototype,
        [
          'append',
          'prepend',
          'before',
          'after',
          'replaceWith',
          'insertAdjacentElement',
        ],
      ],
    ].forEach(function (pair) {
      pair[1].forEach(function (name) {
        var original = pair[0][name];
        if (typeof original !== 'function') return;
        pair[0][name] = function () {
          Array.prototype.forEach.call(arguments, disarm);
          return original.apply(this, arguments);
        };
      });
    });
  }

  function setStatus(box, message, isError) {
    var status = box.querySelector('.kdt-reader-status');
    if (!status) {
      status = document.createElement('p');
      status.className = 'kdt-reader-status';
      box.insertBefore(status, box.firstChild);
    }
    status.textContent = message;
    status.style.fontStyle = isError ? 'normal' : 'italic';
    status.style.fontWeight = isError ? 'bold' : 'normal';
  }

  var restoredMain = false;
  // The saved position is applied again, once, after the text of the chapter
  // the reader was opened on is in.
  function afterInsert(box) {
    var layout = api.layout;
    if (layout && layout.enabled) layout.reflow(true);
    var main = api.config && api.config.chapter;
    var chapterEl = box.closest('[data-nekori-chapter-id]');
    if (
      restoredMain ||
      !main ||
      !chapterEl ||
      chapterEl.getAttribute('data-nekori-chapter-id') !== String(main.id)
    )
      return;
    restoredMain = true;
    var progress = Number(main.progress);
    if (!(progress > 0 && progress < 100)) return;
    log('restoring the saved position, ' + progress + '%');
    if (layout && layout.enabled) {
      layout.seekPercent(progress);
      return;
    }
    var maxScroll = Math.max(
      0,
      document.documentElement.scrollHeight - window.innerHeight,
    );
    window.scrollTo(0, (maxScroll * progress) / 100);
  }

  function fail(box, frame, message) {
    if (frame) {
      frame.src = 'about:blank';
      frame.remove();
    }
    box.setAttribute('data-kdt-state', 'failed');
    log('failed: ' + message);
    setStatus(box, message, true);
    var retry = box.querySelector('.kdt-reader-retry');
    if (!retry) {
      retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'kdt-reader-retry';
      retry.textContent = 'Try again';
      retry.addEventListener('click', function () {
        retry.remove();
        box.removeAttribute('data-kdt-state');
        enqueue(box);
      });
      box.appendChild(retry);
    }
  }

  function load(box) {
    return new Promise(function (resolve) {
      var page = box.getAttribute('data-kdt-page');
      var target;
      try {
        target = new URL(page);
      } catch (e) {
        target = null;
      }
      if (!target) {
        fail(
          box,
          null,
          'This placeholder does not name a KDT Novels chapter page. Reload the chapter.',
        );
        return resolve();
      }
      if (target.origin !== window.location.origin) {
        fail(
          box,
          null,
          'The reader is showing this chapter from ' +
            window.location.origin +
            ', not from ' +
            target.origin +
            ", so it cannot read KDT Novels' page. Open the chapter in WebView instead.",
        );
        return resolve();
      }
      box.setAttribute('data-kdt-state', 'loading');
      box.style.minHeight = '110vh';
      setStatus(box, "Loading this chapter from KDT Novels' own page…");
      log('loading ' + page);

      var frame = document.createElement('iframe');
      // Without allow-top-navigation and allow-popups the page cannot replace the reader.
      frame.setAttribute(
        'sandbox',
        'allow-scripts allow-same-origin allow-forms',
      );
      frame.className = 'kdt-reader-frame';
      frame.style.cssText =
        'display:block;width:100%;height:1px;border:0;opacity:0;pointer-events:none;';
      var loaded = false;
      frame.addEventListener('load', function () {
        loaded = true;
      });
      frame.src = page;
      box.appendChild(frame);
      (function guard() {
        if (!frame.isConnected) return;
        guardFrame(frame);
        setTimeout(guard, GUARD_MS);
      })();

      var started = Date.now(),
        revealedAt = 0,
        lastHtml = null,
        sameSince = 0,
        lastPending = '';
      (function poll() {
        if (!box.isConnected) {
          log('placeholder left the page; stopped');
          return resolve();
        }
        var elapsed = Date.now() - started;
        var doc;
        try {
          doc = frame.contentDocument;
        } catch (e) {
          doc = null;
        }
        if (loaded && !doc) {
          fail(
            box,
            frame,
            "KDT Novels' page moved to another site, so its text cannot be read here. Open the chapter in WebView.",
          );
          return resolve();
        }
        var got = readerText(doc);
        if (got.locked) {
          fail(
            box,
            frame,
            'This chapter is locked on KDT Novels ("' +
              got.locked +
              '"). Unlock it on kdtnovels.net ' +
              '(signed in, in WebView), then tap Try again.',
          );
          return resolve();
        }
        if (got.html) {
          if (got.html === lastHtml && Date.now() - sameSince >= SETTLE_MS) {
            frame.src = 'about:blank';
            frame.remove();
            box.innerHTML = got.html;
            box.setAttribute('data-kdt-state', 'done');
            box.style.minHeight = '';
            log('loaded ' + page + ' in ' + elapsed + ' ms');
            afterInsert(box);
            return resolve();
          }
          if (got.html !== lastHtml) {
            lastHtml = got.html;
            sameSince = Date.now();
          }
        } else {
          lastPending = got.pending;
        }
        if (!revealedAt && elapsed >= REVEAL_MS && !got.html) {
          revealedAt = Date.now();
          frame.style.cssText =
            'display:block;width:100%;height:75vh;border:1px solid currentColor;opacity:1;pointer-events:auto;';
          setStatus(
            box,
            "KDT Novels' page has not shown the text yet (" +
              lastPending +
              '). The page is shown below ' +
              'in case it asks for a check or a sign-in; the chapter replaces it once it appears.',
          );
          log('revealed the page after ' + elapsed + ' ms: ' + lastPending);
        }
        var deadline = revealedAt
          ? Math.max(started + TIMEOUT_MS, revealedAt + PERSON_MS)
          : started + TIMEOUT_MS;
        if (Date.now() >= deadline) {
          fail(
            box,
            frame,
            "KDT Novels' page did not show the chapter within " +
              Math.round((deadline - started) / 1000) +
              ' seconds (' +
              lastPending +
              '). Tap Try again, or open the chapter in WebView.',
          );
          return resolve();
        }
        setTimeout(poll, POLL_MS);
      })();
    });
  }

  // One page at a time.
  var queue = [],
    busy = false;
  function enqueue(box) {
    box.setAttribute('data-kdt-state', 'queued');
    queue.push(box);
    if (!busy) next();
  }
  function next() {
    var box = queue.shift();
    if (!box) {
      busy = false;
      return;
    }
    busy = true;
    load(box).then(next);
  }
  function scan() {
    Array.prototype.forEach.call(
      document.querySelectorAll(
        '.kdt-reader[data-kdt-page]:not([data-kdt-state])',
      ),
      enqueue,
    );
  }
  var pending = false;
  new MutationObserver(function () {
    if (pending) return;
    pending = true;
    setTimeout(function () {
      pending = false;
      scan();
    }, 50);
  }).observe(document.documentElement, { childList: true, subtree: true });
  scan();
})();
