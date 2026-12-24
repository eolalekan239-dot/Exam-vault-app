/**
 * What SchoolVault's portal browser adds to every school page, and what those pages send back.
 *
 * School portals print course forms with `window.print()`, hand out PDFs as `blob:` links and
 * show receipts in pop-up windows. A phone's web view does none of that by itself: printing does
 * nothing, `blob:` downloads fail silently on Android, and pop-ups that write a page to print
 * come back empty. The bridge below runs in each page before the school's own scripts:
 *
 *   - `window.print()` (also in pop-ups and same-site frames) sends a copy of the page to the
 *     app, which makes a PDF with expo-print. A page that is only a PDF viewer sends the PDF.
 *   - File links (PDF, Word, Excel, `download` links, `blob:` and `data:` links) are fetched in
 *     the page with the student's own session, so a cookie-protected course form downloads
 *     instead of landing on the sign-in page. Big files and files the page can't read are
 *     handed back to the app to fetch itself, then to the phone's browser.
 *   - `window.open('')` pop-ups (write a receipt, then print it) get a hidden frame instead of
 *     a window the web view can't show; pop-ups with an address open in the same view.
 *
 * Plain strings and functions, with no React, so they can be tested in a real browser. The
 * scripts are ES5: some students' phones run old Android web views.
 */

/** Every message the bridge posts starts with this, after the auto-fill and sync messages' own. */
export const BROWSER_MESSAGE = 'examvault:browser:';

/** The largest file a page can hand over (25 MB). Bigger ones open in the phone's browser. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/**
 * The largest page copy sent for printing, in characters (pictures included). A bigger copy is
 * sent again without its pictures inside (the PDF loads them from the site), so a long page with
 * big photos can't run a phone out of memory on its way to the PDF maker.
 */
export const MAX_PRINT_CHARS = 12 * 1024 * 1024;

/** Characters per message: big files arrive in pieces, so the page and the app stay responsive. */
export const CHUNK_CHARS = 256 * 1024;

/** No transfer has more pieces than this (a 25 MB file in base64 needs about 134). */
export const MAX_CHUNKS = Math.ceil((MAX_FILE_BYTES * 4) / 3 / CHUNK_CHARS) + 8;

/** "Desktop site": Chrome on Windows, so portals that refuse phones show their full page. */
export const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** Page width the desktop site is laid out at, before it's zoomed to fit the screen. */
export const DESKTOP_WIDTH = 1024;

/** Why a file was asked for: a plain download, a PDF to print, a PDF on the page to keep, or one to send. */
export type FilePurpose = 'download' | 'print' | 'save' | 'share';

/** What a site may do: ask first, always, or never. File uploads and pop-ups have no Ask. */
export type SiteRule = 'ask' | 'allow' | 'block';
export type SiteRules = { camera: SiteRule; location: SiteRule; files: 'allow' | 'block'; popups: 'allow' | 'block' };

/**
 * Every site starts like this: camera and location ask first, file uploads work, and pop-ups a
 * site opens by itself are blocked (pop-ups from a tap, like a receipt, still open).
 */
export const DEFAULT_SITE_RULES: SiteRules = { camera: 'ask', location: 'ask', files: 'allow', popups: 'block' };

/** Reading mode: one heading, paragraph, list item or quote of a page's text. */
export type ReaderBlock = { k: 'h' | 'p' | 'li' | 'q'; x: string };

/** Reading mode keeps at most this much of a page's text. */
export const MAX_READER_CHARS = 200_000;

export type BrowserMessage =
  /** Once per page: the web view's own user agent, sent with the app's fallback downloads. */
  | { t: 'hello'; ua: string }
  /** The page has started fetching a file. `src` is its web address, empty for `blob:` and `data:`. */
  | { t: 'file-start'; id: string; src: string; name: string; purpose: FilePurpose }
  /** One piece of a file, in base64. The first piece also carries its name, type and size. */
  | { t: 'file'; id: string; i: number; n: number; data: string; name?: string; mime?: string; size?: number; src?: string; purpose?: FilePurpose }
  /** The page couldn't read the file: the app tries itself (`src`), or offers the phone's browser. */
  | { t: 'file-fail'; id: string; src: string; purpose: FilePurpose; reason: string }
  /** The page is already fetching (or just fetched) this file, so the app shouldn't fetch it too. */
  | { t: 'file-skip'; src: string }
  /** The page has started making a copy to print (it can take a moment on a long page). */
  | { t: 'print-start' }
  /** One piece of a page copy to print. The first piece also carries the title and address. */
  | { t: 'print'; id: string; i: number; n: number; data: string; title?: string; url?: string }
  | { t: 'print-fail'; reason: string }
  /** The page shows a PDF in a frame or viewer (Android's web view can't display those). */
  | { t: 'pdf-found'; key: number; blob: boolean }
  /** Find in page: how many matches, and which one is highlighted (-1 for none). */
  | { t: 'find'; count: number; index: number }
  /** The page's own storage and cookies are cleared. */
  | { t: 'cleared' }
  /** The page asked for the camera or location on a site set to Ask: the app asks the student. */
  | { t: 'perm'; id: string; kind: 'camera' | 'location' }
  /** The page tried something its site's settings block. */
  | { t: 'perm-blocked'; kind: 'camera' | 'location' | 'files' }
  /** A pop-up the page tried to open by itself (not from a tap), blocked. */
  | { t: 'popup-blocked'; url: string }
  /** Reading mode: the page's title and its readable text. */
  | { t: 'reader'; title: string; url: string; blocks: ReaderBlock[] };

const str = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');
const int = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) ? value : -1);
const purposeOf = (value: unknown): FilePurpose => (value === 'print' || value === 'save' || value === 'share' ? value : 'download');
const READER_KINDS = new Set(['h', 'p', 'li', 'q']);

function readerBlocks(value: unknown): ReaderBlock[] {
  if (!Array.isArray(value)) return [];
  const out: ReaderBlock[] = [];
  let total = 0;
  for (const item of value) {
    if (out.length >= 4000 || total >= MAX_READER_CHARS) break;
    if (!item || typeof item !== 'object') continue;
    const block = item as Record<string, unknown>;
    const k = block.k;
    const x = str(block.x, 4000).trim();
    if (!x || typeof k !== 'string' || !READER_KINDS.has(k)) continue;
    out.push({ k: k as ReaderBlock['k'], x });
    total += x.length;
  }
  return out;
}

/**
 * Reads one bridge message, or null if it isn't one. Pages can post anything, so every field
 * is checked and bounded here before the app acts on it.
 */
export function parseBrowserMessage(raw: string): BrowserMessage | null {
  if (!raw.startsWith(BROWSER_MESSAGE)) return null;
  let m: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw.slice(BROWSER_MESSAGE.length));
    if (!parsed || typeof parsed !== 'object') return null;
    m = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const id = str(m.id, 40);
  switch (m.t) {
    case 'hello':
      return { t: 'hello', ua: str(m.ua, 400) };
    case 'file-start':
      return id ? { t: 'file-start', id, src: webOnly(str(m.src, 4000)), name: str(m.name, 200), purpose: purposeOf(m.purpose) } : null;
    case 'file':
    case 'print': {
      const i = int(m.i);
      const n = int(m.n);
      const data = typeof m.data === 'string' && m.data.length <= CHUNK_CHARS + 16 ? m.data : null;
      if (!id || data === null || n < 1 || n > MAX_CHUNKS || i < 0 || i >= n) return null;
      if (m.t === 'print') {
        return i === 0 ? { t: 'print', id, i, n, data, title: str(m.title, 160), url: webOnly(str(m.url, 4000)) } : { t: 'print', id, i, n, data };
      }
      if (i > 0) return { t: 'file', id, i, n, data };
      const size = typeof m.size === 'number' && Number.isFinite(m.size) && m.size >= 0 ? m.size : undefined;
      return { t: 'file', id, i, n, data, name: str(m.name, 200), mime: str(m.mime, 120), size, src: webOnly(str(m.src, 4000)), purpose: purposeOf(m.purpose) };
    }
    case 'file-fail':
      return id ? { t: 'file-fail', id, src: webOnly(str(m.src, 4000)), purpose: purposeOf(m.purpose), reason: str(m.reason, 120) } : null;
    case 'file-skip':
      return { t: 'file-skip', src: webOnly(str(m.src, 4000)) };
    case 'print-start':
      return { t: 'print-start' };
    case 'print-fail':
      return { t: 'print-fail', reason: str(m.reason, 120) };
    case 'pdf-found': {
      const key = int(m.key);
      return key >= 0 && key < 50 ? { t: 'pdf-found', key, blob: m.blob === true } : null;
    }
    case 'find': {
      const count = int(m.count);
      const index = int(m.index);
      return count >= 0 ? { t: 'find', count, index: count ? Math.min(Math.max(index, 0), count - 1) : -1 } : null;
    }
    case 'cleared':
      return { t: 'cleared' };
    case 'perm':
      return id && (m.kind === 'camera' || m.kind === 'location') ? { t: 'perm', id, kind: m.kind } : null;
    case 'perm-blocked':
      return m.kind === 'camera' || m.kind === 'location' || m.kind === 'files' ? { t: 'perm-blocked', kind: m.kind } : null;
    case 'popup-blocked':
      return { t: 'popup-blocked', url: webOnly(str(m.url, 4000)) };
    case 'reader':
      return { t: 'reader', title: str(m.title, 200), url: webOnly(str(m.url, 4000)), blocks: readerBlocks(m.blocks) };
    default:
      return null;
  }
}

/** Only http(s) addresses leave the page: never a script or a local file address. */
function webOnly(url: string) {
  return /^https?:\/\//i.test(url) ? url : '';
}

/** A JavaScript string literal for any text, safe to put inside an injected script. */
export function jsString(text: string) {
  return JSON.stringify(text).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/* ------------------------------------------------------------------ the bridge itself */

/**
 * Runs in every page before its own scripts (`injectedJavaScriptBeforeContentLoaded`), and again
 * when the page has loaded, because Android attaches the first copy when the page starts, which
 * can be too late. The second copy does nothing if the first worked. Every patch is wrapped, so
 * a page that fights it still works as before.
 */
export const BRIDGE_JS = String.raw`(function () {
  if (window.__svBridge) return;
  window.__svBridge = 1;
  var P = ${jsString(BROWSER_MESSAGE)}, MAX = ${MAX_FILE_BYTES}, CHUNK = ${CHUNK_CHARS}, PRINT_MAX = ${MAX_PRINT_CHARS};
  var FILE_PATH = /\.(pdf|docx?|xlsx?|pptx?|csv|rtf|odt|ods|odp|zip|rar|7z)$/i;
  function post(m) { try { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(P + JSON.stringify(m)); } catch (e) {} }
  function uid() { return 'f' + Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36); }
  function abs(u, base) { try { return new URL(String(u), base || document.baseURI || location.href).href; } catch (e) { return ''; } }
  function pathOf(u) { try { return new URL(u).pathname; } catch (e) { return ''; } }
  function web(u) { return /^https?:/i.test(u || ''); }
  function isFile(u) { return /^(blob|data):/i.test(u || '') || (web(u) && FILE_PATH.test(pathOf(u))); }
  function said(a) { return !!(a && a.hasAttribute && a.hasAttribute('download')); }
  function hrefOf(a) { return a && typeof a.href === 'string' ? a.href : ''; }
  function nameOfUrl(u) { if (!web(u)) return ''; try { return decodeURIComponent(new URL(u).pathname.split('/').pop() || ''); } catch (e) { return ''; } }
  function nameOfDisposition(cd) {
    if (!cd) return '';
    var m = /filename\*\s*=\s*[\w-]*'[^']*'([^;]+)/i.exec(cd);
    if (m) { try { return decodeURIComponent(m[1].replace(/["']/g, '')); } catch (e) {} }
    m = /filename\s*=\s*"([^"]+)"/i.exec(cd) || /filename\s*=\s*([^;]+)/i.exec(cd);
    return m ? m[1].trim() : '';
  }

  /* Blobs a page turns into links, kept so a download still works after the page revokes the link. */
  var held = {}, heldOrder = [];
  try {
    var make = URL.createObjectURL, revoke = URL.revokeObjectURL;
    URL.createObjectURL = function (o) {
      var u = make.apply(URL, arguments);
      try { if (o && typeof o.size === 'number') { held[u] = o; heldOrder.push(u); if (heldOrder.length > 12) delete held[heldOrder.shift()]; } } catch (e) {}
      return u;
    };
    URL.revokeObjectURL = function (u) {
      var args = arguments;
      setTimeout(function () { try { delete held[u]; revoke.apply(URL, args); } catch (e) {} }, 60000);
    };
  } catch (e) {}

  function base64Of(blob) {
    return new Promise(function (ok, fail) {
      var r = new FileReader();
      r.onload = function () { var s = String(r.result || ''); var i = s.indexOf(','); ok(i >= 0 ? s.slice(i + 1) : ''); };
      r.onerror = function () { fail(r.error || new Error('read')); };
      r.readAsDataURL(blob);
    });
  }
  /* Sends text in pieces, never splitting a character in two, one piece per turn of the page. */
  function send(t, id, data, meta) {
    var parts = [], at = 0;
    do {
      var end = Math.min(data.length, at + CHUNK);
      if (end < data.length) { var c = data.charCodeAt(end - 1); if (c >= 0xd800 && c <= 0xdbff) end -= 1; }
      parts.push(data.slice(at, end));
      at = end;
    } while (at < data.length);
    var n = parts.length, i = 0;
    (function next() {
      var m = { t: t, id: id, i: i, n: n, data: parts[i] };
      if (i === 0) for (var k in meta) if (Object.prototype.hasOwnProperty.call(meta, k)) m[k] = meta[k];
      post(m);
      parts[i] = null;
      i += 1;
      if (i < n) setTimeout(next, 0);
    })();
  }

  /* Fetches a file with the page's own session (cookies included) and hands it to the app. */
  var recent = {};
  function grab(url, name, purpose) {
    url = String(url || '');
    purpose = purpose === 'print' || purpose === 'save' || purpose === 'share' ? purpose : 'download';
    if (!url) return;
    var now = Date.now();
    // A tap the bridge caught can also reach the app as a page load: one download, not two.
    if (recent[url] && now - recent[url] < 3000) { post({ t: 'file-skip', src: web(url) ? url : '' }); return; }
    recent[url] = now;
    var id = uid(), src = web(url) ? url : '', kept = held[url];
    var meta = { name: String(name || '').slice(0, 200), mime: '', src: src, purpose: purpose };
    post({ t: 'file-start', id: id, src: src, name: meta.name || nameOfUrl(url), purpose: purpose });
    var got = kept ? Promise.resolve(kept) : fetch(url, { credentials: 'include' }).then(function (r) {
      if (!r.ok) throw new Error('status ' + r.status);
      meta.mime = r.headers.get('content-type') || '';
      if (!meta.name) meta.name = nameOfDisposition(r.headers.get('content-disposition') || '') || nameOfUrl(r.url || url);
      if (/text\/html/i.test(meta.mime) && (FILE_PATH.test(pathOf(url)) || purpose !== 'download')) throw new Error('html');
      return r.blob();
    });
    got.then(function (b) {
      if (!meta.mime) meta.mime = b.type || '';
      if (!meta.name) meta.name = nameOfUrl(url);
      meta.size = b.size;
      if (b.size > MAX) throw new Error('too-big');
      return base64Of(b).then(function (data) { send('file', id, data, meta); });
    }).catch(function (e) {
      post({ t: 'file-fail', id: id, src: src, purpose: purpose, reason: String((e && e.message) || e).slice(0, 120) });
    });
  }
  window.__svGrab = grab;

  /* Taps on file links. */
  function linkFrom(t) {
    while (t && t.nodeType !== 1) t = t.parentNode;
    return t && t.closest ? t.closest('a[href],area[href]') : null;
  }
  window.addEventListener('click', function (e) {
    if (e.defaultPrevented || (e.button && e.button !== 0)) return;
    var a = linkFrom(e.target), href = hrefOf(a);
    if (!href || /^javascript:/i.test(href) || !(said(a) || isFile(href))) return;
    e.preventDefault();
    grab(href, a.getAttribute('download') || '', 'download');
  }, true);

  /* Links a script clicks, often never added to the page: a blob: download with a file name. */
  try {
    var A = HTMLAnchorElement.prototype, nativeClick = A.click, nativeDispatch = EventTarget.prototype.dispatchEvent;
    A.click = function () {
      var href = hrefOf(this);
      if (href && !/^javascript:/i.test(href) && (said(this) || isFile(href))) { grab(href, this.getAttribute('download') || '', 'download'); return; }
      return nativeClick.apply(this, arguments);
    };
    A.dispatchEvent = function (ev) {
      var href = hrefOf(this);
      if (ev && ev.type === 'click' && !this.isConnected && href && !/^javascript:/i.test(href) && (said(this) || isFile(href))) {
        grab(href, this.getAttribute('download') || '', 'download');
        return false;
      }
      return nativeDispatch.apply(this, arguments);
    };
  } catch (e) {}

  /* Printing: a copy of the page, with its pictures, styles and typed answers, goes to the app. */
  var lastPrint = 0, found = [];
  function pdfOf(doc) {
    try {
      if (/pdf/i.test(doc.contentType || '')) return doc.URL;
      var view = doc.defaultView || window, area = Math.max(1, (view.innerWidth || 1) * (view.innerHeight || 1));
      var els = doc.querySelectorAll('embed,object,iframe');
      for (var i = 0; i < els.length; i++) {
        var el = els[i], raw = el.getAttribute('src') || el.getAttribute('data') || '';
        if (!raw || el.hasAttribute('data-sv-frame')) continue;
        var src = abs(raw, doc.baseURI), type = el.getAttribute('type') || '', blob = held[src];
        var pdf = /pdf/i.test(type) || /\.pdf$/i.test(pathOf(src)) || /^data:application\/pdf/i.test(src) ||
          (blob && /pdf/i.test(blob.type || '')) || (/^blob:/i.test(src) && el.tagName !== 'IFRAME');
        if (!pdf) continue;
        var r = el.getBoundingClientRect();
        if (els.length === 1 || r.width * r.height >= area * 0.25) return src;
      }
    } catch (e) {}
    return '';
  }
  /* Web addresses in a copy point at the page's own site, so the copy finds its pictures and styles. */
  var URL_ATTR = { src: 1, href: 1, poster: 1, background: 1, data: 1, 'xlink:href': 1 };
  function absCss(text, base) {
    return String(text || '').replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, function (m, q, u) {
      u = u.trim();
      if (!u || u.charAt(0) === '#' || /^(data|blob|about):/i.test(u)) return m;
      var a = abs(u, base);
      return a ? 'url("' + a + '")' : m;
    }).replace(/@import\s+(['"])([^'"]+)\1/g, function (m, q, u) {
      var a = abs(u, base);
      return a ? '@import url("' + a + '")' : m;
    });
  }
  function cssText(sheet, href) {
    var rules = sheet.cssRules, parts = [];
    for (var r = 0; r < rules.length; r++) parts.push(rules[r].cssText);
    return absCss(parts.join('\n'), href);
  }
  /* The portal's own Print buttons and links: kept on screen, left off the PDF. */
  function printControl(el) {
    try {
      var tag = el.tagName, type = (el.getAttribute('type') || '').toLowerCase(), field = tag === 'INPUT';
      if (field ? !/^(button|submit|image|reset)$/.test(type) : !(tag === 'BUTTON' || tag === 'A' || el.getAttribute('role') === 'button' || el.hasAttribute('onclick'))) return false;
      var text = String((field ? el.getAttribute('value') || el.getAttribute('alt') : el.textContent) || '').replace(/\s+/g, ' ').trim();
      if (text.length > 40) return false;
      var words = text + ' ' + (el.getAttribute('title') || '') + ' ' + (el.getAttribute('aria-label') || '');
      var code = (el.getAttribute('onclick') || '') + ' ' + (tag === 'A' ? el.getAttribute('href') || '' : '');
      var names = (el.id || '') + ' ' + String(el.getAttribute('class') || '').replace(/\b(d-print-\w+|visible-print\S*|hidden-print)\b/g, '');
      return /(^|[^a-z])print/i.test(words) || /print\s*\(/i.test(code) || /(^|[\s_-])print|print(_|-|btn|button|er\b)/i.test(names) ||
        /[\s"'_-]print(er)?[\s"'_-]/i.test(String(el.innerHTML || '').slice(0, 400));
    } catch (e) { return false; }
  }
  function snapshot(doc, depth, inline) {
    var live = doc.documentElement, root = live.cloneNode(true), base = doc.baseURI || location.href, i, j;
    function both(sel) { return [live.querySelectorAll(sel), root.querySelectorAll(sel)]; }
    var f = both('input,textarea,select');
    for (i = 0; i < f[0].length && i < f[1].length; i++) {
      var s = f[0][i], d = f[1][i], ty = (s.type || '').toLowerCase();
      try {
        if (s.tagName === 'TEXTAREA') d.textContent = s.value;
        else if (s.tagName === 'SELECT') { for (j = 0; j < d.options.length; j++) { if (s.options[j] && s.options[j].selected) d.options[j].setAttribute('selected', 'selected'); else d.options[j].removeAttribute('selected'); } }
        else if (ty === 'checkbox' || ty === 'radio') { if (s.checked) d.setAttribute('checked', 'checked'); else d.removeAttribute('checked'); }
        else if (ty === 'password') d.setAttribute('value', '');
        else if (ty !== 'file') d.setAttribute('value', s.value);
      } catch (e) {}
    }
    var cv = both('canvas');
    for (i = 0; i < cv[0].length && i < cv[1].length; i++) {
      try {
        var img = doc.createElement('img');
        img.src = cv[0][i].toDataURL('image/png');
        img.width = cv[0][i].clientWidth || cv[0][i].width;
        img.height = cv[0][i].clientHeight || cv[0][i].height;
        if (cv[1][i].getAttribute('style')) img.setAttribute('style', cv[1][i].getAttribute('style'));
        if (cv[1][i].className) img.className = cv[1][i].className;
        cv[1][i].parentNode.replaceChild(img, cv[1][i]);
      } catch (e) {}
    }
    // Pictures go inside the copy (the PDF maker can't use the portal's sign-in), up to about 6 MB.
    var im = both('img'), inlined = 0;
    for (i = 0; i < im[0].length && i < im[1].length; i++) {
      var o = im[0][i], cl = im[1][i], at = o.currentSrc || o.src || '';
      cl.removeAttribute('loading');
      if (at) { cl.setAttribute('src', at); cl.removeAttribute('srcset'); }
      if (!inline || inlined > 6e6 || !o.complete || !o.naturalWidth || /^data:/i.test(at) || o.naturalWidth * o.naturalHeight > 4e6) continue;
      try {
        var c = doc.createElement('canvas');
        c.width = o.naturalWidth;
        c.height = o.naturalHeight;
        c.getContext('2d').drawImage(o, 0, 0);
        var url = /\.jpe?g($|\?)/i.test(at) ? c.toDataURL('image/jpeg', 0.92) : c.toDataURL('image/png');
        cl.setAttribute('src', url);
        inlined += url.length;
      } catch (e) {}
    }
    var fr = both('iframe');
    for (i = 0; i < fr[0].length && i < fr[1].length; i++) {
      try {
        var inner = fr[0][i].contentDocument;
        if (depth < 2 && inner && inner.documentElement && !fr[0][i].hasAttribute('data-sv-frame')) {
          fr[1][i].setAttribute('srcdoc', snapshot(inner, depth + 1, inline));
          fr[1][i].removeAttribute('src');
        }
      } catch (e) {}
    }
    // The page's own style blocks, as the browser holds them (rules added by scripts included).
    var sty = both('style');
    for (i = 0; i < sty[0].length && i < sty[1].length; i++) {
      var css = null;
      try { if (sty[0][i].sheet) css = cssText(sty[0][i].sheet, base); } catch (e) { css = null; }
      if (!css) css = absCss(sty[1][i].textContent, base);
      sty[1][i].textContent = css;
    }
    // Style sheets it may read go inside the copy; others (another site's) stay as links. @media print is kept.
    var sheets = doc.styleSheets, links = root.querySelectorAll('link[href]');
    for (i = 0; i < links.length; i++) {
      var l = links[i], rel = (l.getAttribute('rel') || '').toLowerCase(), href = abs(l.getAttribute('href'), base);
      if (!/\bstylesheet\b/.test(rel)) { if (/\b(preload|prefetch|modulepreload|manifest)\b/.test(rel) && l.parentNode) l.parentNode.removeChild(l); continue; }
      var text = null;
      for (j = 0; j < sheets.length; j++) { if (sheets[j].href === href) { try { text = cssText(sheets[j], href); } catch (e) { text = null; } break; } }
      if (text === null) { if (href) l.setAttribute('href', href); continue; }
      var st = doc.createElement('style');
      if (l.getAttribute('media')) st.setAttribute('media', l.getAttribute('media'));
      st.textContent = text;
      if (l.parentNode) l.parentNode.replaceChild(st, l);
    }
    // A <picture>'s other sources would replace the photo copied above.
    var pics = root.querySelectorAll('picture > source');
    for (i = 0; i < pics.length; i++) if (pics[i].parentNode) pics[i].parentNode.removeChild(pics[i]);
    // A refresh would load another page into the PDF maker, and the page's security rules would block the copy's own styles and pictures.
    var metas = root.querySelectorAll('meta[http-equiv]');
    for (i = 0; i < metas.length; i++) if (/refresh|content-security-policy/i.test(metas[i].getAttribute('http-equiv') || '') && metas[i].parentNode) metas[i].parentNode.removeChild(metas[i]);
    var ctl = root.querySelectorAll('button,a,input,[role=button],[onclick]');
    for (i = 0; i < ctl.length; i++) if (printControl(ctl[i])) { try { ctl[i].classList.add('__sv-noprint'); } catch (e) {} }
    var marks = root.querySelectorAll('mark.__svf');
    for (i = 0; i < marks.length; i++) marks[i].parentNode.replaceChild(doc.createTextNode(marks[i].textContent), marks[i]);
    var gone = root.querySelectorAll('script,noscript,template,base,[data-sv-frame],#__sv-ds,#__svf-style,#__sv-vp');
    for (i = 0; i < gone.length; i++) if (gone[i].parentNode) gone[i].parentNode.removeChild(gone[i]);
    var all = root.querySelectorAll('*');
    for (i = 0; i < all.length; i++) {
      var el = all[i], attrs = el.attributes;
      for (j = attrs.length - 1; j >= 0; j--) {
        var nm = attrs[j].name.toLowerCase(), val = attrs[j].value;
        if (nm.length > 2 && nm.charAt(0) === 'o' && nm.charAt(1) === 'n') { el.removeAttribute(attrs[j].name); continue; }
        if (nm === 'style') { if (/url\(/i.test(val)) attrs[j].value = absCss(val, base); continue; }
        if (!URL_ATTR[nm]) continue;
        var v = val.trim();
        if (!v || v.charAt(0) === '#' || /^(data|blob|javascript|mailto|tel|about):/i.test(v)) continue;
        var a = abs(v, base);
        if (a && a !== val) attrs[j].value = a;
      }
    }
    var head = root.querySelector('head');
    if (!head) { head = doc.createElement('head'); root.insertBefore(head, root.firstChild); }
    var bs = doc.createElement('base');
    bs.setAttribute('href', base);
    head.insertBefore(bs, head.firstChild);
    var cs = doc.createElement('meta');
    cs.setAttribute('charset', 'utf-8');
    head.insertBefore(cs, head.firstChild);
    try {
      var ad = doc.adoptedStyleSheets || [];
      for (i = 0; i < ad.length; i++) { var sx = doc.createElement('style'); sx.textContent = cssText(ad[i], base); head.appendChild(sx); }
    } catch (e) {}
    var exact = doc.createElement('style');
    exact.textContent = '*{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}@media print{.__sv-noprint{display:none!important}}';
    head.appendChild(exact);
    return '<!DOCTYPE html>' + root.outerHTML;
  }
  function printDoc(doc) {
    var now = Date.now();
    if (now - lastPrint < 1500) return;
    lastPrint = now;
    post({ t: 'print-start' });
    try {
      var pdf = pdfOf(doc);
      if (pdf) { grab(pdf, String(doc.title || document.title || 'document').slice(0, 80) + '.pdf', 'print'); return; }
      var html = snapshot(doc, 0, true);
      // Too big with its pictures inside: they stay as web addresses, and the PDF loads them itself.
      if (html.length > PRINT_MAX) html = snapshot(doc, 0, false);
      if (html.length > PRINT_MAX) throw new Error('too-big');
      send('print', uid(), html, { title: String(doc.title || document.title || '').slice(0, 160), url: web(doc.URL) ? doc.URL : location.href });
    } catch (e) { post({ t: 'print-fail', reason: String((e && e.message) || e).slice(0, 120) }); }
  }
  function patchPrint(w) { try { w.print = function () { printDoc(w.document); }; } catch (e) {} }
  patchPrint(window);
  window.__svPrint = function () { lastPrint = 0; printDoc(document); };
  function patchFrames() {
    try {
      var fs = document.querySelectorAll('iframe');
      for (var i = 0; i < fs.length; i++) { try { var w = fs[i].contentWindow; if (w && w.document && !w.__svPrintable) { w.__svPrintable = 1; patchPrint(w); } } catch (e) {} }
    } catch (e) {}
  }

  /* window.open: '' or about:blank gets a hidden frame to write and print; a file downloads. */
  function blankWindow() {
    var frame = null, closed = false;
    function win() {
      if (!frame) {
        frame = document.createElement('iframe');
        frame.setAttribute('data-sv-frame', '1');
        frame.setAttribute('aria-hidden', 'true');
        frame.tabIndex = -1;
        frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;visibility:hidden;pointer-events:none;';
        (document.body || document.documentElement).appendChild(frame);
        patchPrint(frame.contentWindow);
      }
      return frame.contentWindow;
    }
    function shut() {
      closed = true;
      setTimeout(function () { if (frame && frame.parentNode) frame.parentNode.removeChild(frame); frame = null; }, 2000);
    }
    function go(u) {
      var full = abs(u);
      if (!full || /^about:blank$/i.test(full)) return;
      if (isFile(full)) grab(full, '', 'download'); else location.href = full;
      shut();
    }
    var loc = { assign: go, replace: go, reload: function () {}, toString: function () { return 'about:blank'; } };
    var fake = {
      focus: function () {}, blur: function () {}, moveTo: function () {}, resizeTo: function () {}, postMessage: function () {},
      print: function () { printDoc(win().document); },
      close: shut,
      addEventListener: function () { var w = win(); return w.addEventListener.apply(w, arguments); },
      removeEventListener: function () { var w = win(); return w.removeEventListener.apply(w, arguments); },
      opener: window
    };
    try {
      Object.defineProperty(loc, 'href', { get: function () { return 'about:blank'; }, set: go });
      Object.defineProperty(fake, 'document', { get: function () { return win().document; } });
      Object.defineProperty(fake, 'location', { get: function () { return loc; }, set: go });
      Object.defineProperty(fake, 'closed', { get: function () { return closed; } });
      Object.defineProperty(fake, 'onload', { set: function (fn) { var w = win(); setTimeout(function () { try { fn.call(w); } catch (e) {} }, 50); } });
    } catch (e) {}
    fake.window = fake;
    fake.self = fake;
    return fake;
  }
  var nativeOpen = window.open;
  window.open = function (u) {
    var raw = u == null ? '' : String(u);
    if (!raw || /^about:blank$/i.test(raw)) return blankWindow();
    var full = abs(raw);
    if (full && isFile(full)) { grab(full, '', 'download'); return blankWindow(); }
    return nativeOpen.apply(window, arguments);
  };

  /* PDFs shown in a frame or viewer: the app offers to save them (Android can't show them). */
  function lookForPdf() {
    var src = pdfOf(document);
    if (!src) return;
    for (var i = 0; i < found.length; i++) if (found[i] === src) return;
    if (found.length >= 50) return;
    found.push(src);
    post({ t: 'pdf-found', key: found.length - 1, blob: !web(src) });
  }
  window.__svGrabFound = function (k, purpose) {
    if (found[k]) grab(found[k], String(document.title || 'document').slice(0, 80) + '.pdf', purpose || 'save');
  };
  function settle() { patchFrames(); lookForPdf(); }
  function ready() {
    post({ t: 'hello', ua: navigator.userAgent });
    settle();
    setTimeout(settle, 1500);
  }
  /* Android can attach this late (when the page finishes loading): then it starts at once. */
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready); else ready();
  window.addEventListener('load', settle);
  document.addEventListener('load', function (e) { if (e.target && e.target.tagName === 'IFRAME') settle(); }, true);
})();
true;`;

/**
 * Desktop site: replaces the page's phone viewport with a 1024-wide one, before the page lays
 * itself out and again once it has loaded (some pages add theirs late).
 */
export const DESKTOP_VIEWPORT_JS = String.raw`(function () {
  function fix() {
    try {
      var head = document.head || document.documentElement;
      if (!head) return;
      var metas = document.querySelectorAll('meta[name="viewport"]');
      for (var i = 0; i < metas.length; i++) if (metas[i].id !== '__sv-vp' && metas[i].parentNode) metas[i].parentNode.removeChild(metas[i]);
      var m = document.getElementById('__sv-vp');
      if (!m) { m = document.createElement('meta'); m.id = '__sv-vp'; m.name = 'viewport'; head.appendChild(m); }
      if (m.parentNode !== head && document.head) document.head.appendChild(m);
      m.setAttribute('content', 'width=${DESKTOP_WIDTH}');
    } catch (e) {}
  }
  fix();
  document.addEventListener('DOMContentLoaded', fix);
  window.addEventListener('load', fix);
})();
true;`;

/** ⋮ → Print or save as PDF: the same as the page's own Print button. */
export const PRINT_PAGE_JS = String.raw`(function () {
  if (window.__svPrint) window.__svPrint();
  else if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(${jsString(BROWSER_MESSAGE)} + JSON.stringify({ t: 'print-fail', reason: 'no-bridge' }));
})();
true;`;

/** Asks the page to fetch a file with its own session; reports a failure if it can't even try. */
export function grabFileScript(url: string, purpose: FilePurpose, name = '') {
  return String.raw`(function () {
  var url = ${jsString(url)};
  if (window.__svGrab) window.__svGrab(url, ${jsString(name)}, ${jsString(purpose)});
  else if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(${jsString(BROWSER_MESSAGE)} + JSON.stringify({ t: 'file-fail', id: 'nobridge', src: /^https?:/i.test(url) ? url : '', purpose: ${jsString(purpose)}, reason: 'no-bridge' }));
})();
true;`;
}

/** Saves the PDF the page reported with `pdf-found`. */
export function grabFoundPdfScript(key: number, purpose: FilePurpose) {
  return `(function(){if(window.__svGrabFound)window.__svGrabFound(${Math.max(0, Math.floor(key))},${jsString(purpose)});})();true;`;
}

export type FindStep = 'set' | 'next' | 'prev' | 'clear';

/**
 * Find in page: highlights every match of `query` (up to 500) in the page's visible text,
 * scrolls to the current one, and posts the count. Colours come from the app's theme.
 */
export function findScript(query: string, step: FindStep, colors: { match: string; current: string; currentText: string }) {
  return String.raw`(function (q, op, on, cur, curText) {
  var P = ${jsString(BROWSER_MESSAGE)};
  function post(m) { try { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(P + JSON.stringify(m)); } catch (e) {} }
  var S = window.__svFindState || (window.__svFindState = { q: '', marks: [], i: -1 });
  function clear() {
    var parents = [];
    for (var i = 0; i < S.marks.length; i++) {
      var m = S.marks[i], p = m.parentNode;
      if (!p) continue;
      p.replaceChild(document.createTextNode(m.textContent), m);
      if (parents.indexOf(p) < 0) parents.push(p);
    }
    for (var j = 0; j < parents.length; j++) { try { parents[j].normalize(); } catch (e) {} }
    S.marks = [];
    S.i = -1;
  }
  function style() {
    var s = document.getElementById('__svf-style');
    if (!s) { s = document.createElement('style'); s.id = '__svf-style'; (document.head || document.documentElement).appendChild(s); }
    s.textContent = 'mark.__svf{background:' + on + ';color:inherit;border-radius:2px;padding:0;margin:0;box-shadow:none}' +
      'mark.__svf.__svf-cur{background:' + cur + ';color:' + curText + '}';
  }
  function hidden(el) {
    if (!el.getClientRects || !el.getClientRects().length) return true;
    try { return getComputedStyle(el).visibility === 'hidden'; } catch (e) { return false; }
  }
  function show() {
    for (var i = 0; i < S.marks.length; i++) S.marks[i].className = i === S.i ? '__svf __svf-cur' : '__svf';
    var m = S.marks[S.i];
    if (m) { try { m.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e) { try { m.scrollIntoView(); } catch (e2) {} } }
    post({ t: 'find', count: S.marks.length, index: S.i });
  }
  function search() {
    clear();
    S.q = q;
    if (!q || !document.body) { post({ t: 'find', count: 0, index: -1 }); return; }
    style();
    var needle = q.toLowerCase(), skip = /^(script|style|noscript|textarea|input|select|option|template|title)$/i, nodes = [], n;
    var walk = document.createTreeWalker(document.body, 4, null, false);
    while ((n = walk.nextNode())) {
      var p = n.parentNode;
      if (!p || skip.test(p.nodeName) || !n.nodeValue || n.nodeValue.toLowerCase().indexOf(needle) < 0 || hidden(p)) continue;
      nodes.push(n);
    }
    for (var k = 0; k < nodes.length && S.marks.length < 500; k++) {
      var node = nodes[k], text = node.nodeValue, low = text.toLowerCase(), last = 0, at, frag = document.createDocumentFragment();
      while ((at = low.indexOf(needle, last)) >= 0 && S.marks.length < 500) {
        if (at > last) frag.appendChild(document.createTextNode(text.slice(last, at)));
        var mk = document.createElement('mark');
        mk.className = '__svf';
        mk.textContent = text.slice(at, at + needle.length);
        frag.appendChild(mk);
        S.marks.push(mk);
        last = at + needle.length;
      }
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      node.parentNode.replaceChild(frag, node);
    }
    S.i = S.marks.length ? 0 : -1;
    show();
  }
  if (op === 'clear') { clear(); S.q = ''; return; }
  if (op === 'set' || q !== S.q || !S.marks.length || !S.marks[0].isConnected) { search(); return; }
  var count = S.marks.length;
  S.i = op === 'prev' ? (S.i - 1 + count) % count : (S.i + 1) % count;
  show();
})(${jsString(query)}, ${jsString(step)}, ${jsString(colors.match)}, ${jsString(colors.current)}, ${jsString(colors.currentText)});
true;`;
}

/**
 * Clear browsing data, in the page on screen: its local and session storage, its databases,
 * offline caches and service workers, and every cookie scripts can see on this site. Cookies a
 * site locks from scripts are cleared by the app itself (see clearPortalCookies).
 */
export const CLEAR_SITE_DATA_JS = String.raw`(function () {
  var P = ${jsString(BROWSER_MESSAGE)};
  try { localStorage.clear(); } catch (e) {}
  try { sessionStorage.clear(); } catch (e) {}
  try {
    var host = location.hostname, parts = host.split('.'), domains = [''], paths = ['/'], acc = '';
    for (var i = 0; i < parts.length - 1; i++) domains.push('; domain=.' + parts.slice(i).join('.'));
    domains.push('; domain=' + host);
    var segs = location.pathname.split('/');
    for (var s = 1; s < segs.length; s++) { if (!segs[s]) continue; acc += '/' + segs[s]; paths.push(acc); }
    var jar = document.cookie ? document.cookie.split(';') : [];
    for (var c = 0; c < jar.length; c++) {
      var name = jar[c].split('=')[0].replace(/^\s+|\s+$/g, '');
      if (!name) continue;
      for (var d = 0; d < domains.length; d++) for (var p = 0; p < paths.length; p++) document.cookie = name + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=0; path=' + paths[p] + domains[d];
    }
  } catch (e) {}
  var jobs = [];
  try { if (window.caches && caches.keys) jobs.push(caches.keys().then(function (k) { return Promise.all(k.map(function (n) { return caches.delete(n); })); })); } catch (e) {}
  try { if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) jobs.push(navigator.serviceWorker.getRegistrations().then(function (r) { return Promise.all(r.map(function (x) { return x.unregister(); })); })); } catch (e) {}
  try { if (window.indexedDB && indexedDB.databases) jobs.push(indexedDB.databases().then(function (dbs) { for (var i = 0; i < dbs.length; i++) if (dbs[i].name) indexedDB.deleteDatabase(dbs[i].name); })); } catch (e) {}
  Promise.all(jobs.map(function (j) { return j.catch(function () {}); })).then(function () {
    try { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(P + JSON.stringify({ t: 'cleared' })); } catch (e) {}
  });
})();
true;`;

/* ------------------------------------------------------------------ site settings */

/**
 * Site settings, in every page before its own scripts: the camera and microphone, location, file
 * uploads and pop-ups follow what the student chose for the site. `map` holds the sites with their
 * own settings (keyed like `siteOf`, so a school's other addresses share them); every other site
 * gets the defaults. When the camera or location is set to Ask, the page waits while the app asks
 * the student, and carries on with their answer. On Android the web view itself also refuses
 * location unless the site is allowed (see PortalView), so a page can't get round the check.
 */
export function siteRulesScript(map: Record<string, SiteRules>) {
  return String.raw`(function () {
  if (window.__svSiteRules) return;
  var P = ${jsString(BROWSER_MESSAGE)}, MAP = ${JSON.stringify(map)}, DEF = ${JSON.stringify(DEFAULT_SITE_RULES)};
  function post(m) { try { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(P + JSON.stringify(m)); } catch (e) {} }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  var host = String(location.hostname || '').toLowerCase(), best = '';
  for (var s in MAP) if (own(MAP, s) && (host === s || host.slice(-(s.length + 1)) === '.' + s) && s.length > best.length) best = s;
  window.__svSiteRules = best ? MAP[best] : DEF;
  function rule(k) { var r = window.__svSiteRules || DEF; return r[k] || DEF[k]; }
  var waiting = {}, seq = 0;
  function ask(kind, go, stop) { seq += 1; var id = 'p' + Date.now().toString(36) + seq; waiting[id] = { go: go, stop: stop }; post({ t: 'perm', id: id, kind: kind }); }
  window.__svPermission = function (id, ok) { var w = waiting[id]; if (!w) return; delete waiting[id]; try { (ok ? w.go : w.stop)(); } catch (e) {} };
  function denied() { try { return new DOMException('Permission denied', 'NotAllowedError'); } catch (e) { var x = new Error('Permission denied'); x.name = 'NotAllowedError'; return x; } }
  /* Camera and microphone. */
  try {
    var md = navigator.mediaDevices;
    if (md && md.getUserMedia) {
      var gum = md.getUserMedia.bind(md);
      md.getUserMedia = function (c) {
        var r = rule('camera');
        if (r === 'allow') return gum(c);
        if (r === 'block') { post({ t: 'perm-blocked', kind: 'camera' }); return Promise.reject(denied()); }
        return new Promise(function (ok, fail) { ask('camera', function () { gum(c).then(ok, fail); }, function () { fail(denied()); }); });
      };
    }
  } catch (e) {}
  /* Location. */
  try {
    var geo = navigator.geolocation;
    if (geo && geo.getCurrentPosition) {
      var get = geo.getCurrentPosition.bind(geo), watch = geo.watchPosition.bind(geo), clear = geo.clearWatch.bind(geo);
      var NO = { code: 1, message: 'User denied Geolocation', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
      var refuse = function (err) { if (typeof err === 'function') setTimeout(function () { try { err(NO); } catch (e) {} }, 0); };
      var pending = {}, next = 900000;
      geo.getCurrentPosition = function (ok, err, o) {
        var r = rule('location');
        if (r === 'allow') return get(ok, err, o);
        if (r === 'block') { post({ t: 'perm-blocked', kind: 'location' }); return refuse(err); }
        ask('location', function () { get(ok, err, o); }, function () { refuse(err); });
      };
      geo.watchPosition = function (ok, err, o) {
        var r = rule('location');
        if (r === 'allow') return watch(ok, err, o);
        next += 1;
        var id = next;
        if (r === 'block') { post({ t: 'perm-blocked', kind: 'location' }); refuse(err); return id; }
        pending[id] = -1;
        ask('location', function () { if (pending[id] === -1) pending[id] = watch(ok, err, o); }, function () { delete pending[id]; refuse(err); });
        return id;
      };
      geo.clearWatch = function (id) {
        if (own(pending, id)) { var real = pending[id]; delete pending[id]; if (real !== -1) clear(real); return; }
        clear(id);
      };
    }
  } catch (e) {}
  /* File uploads. */
  try {
    document.addEventListener('click', function (e) {
      if (rule('files') !== 'block') return;
      var el = e.target, input = el && el.closest ? el.closest('input[type="file"]') : null;
      if (!input) return;
      e.preventDefault();
      e.stopPropagation();
      post({ t: 'perm-blocked', kind: 'files' });
    }, true);
  } catch (e) {}
  /* Pop-ups the page opens by itself. One a tap opened (a receipt, a course form) opens as before. */
  try {
    var tapped = 0, mark = function () { tapped = Date.now(); };
    ['pointerdown', 'touchstart', 'mousedown', 'keydown', 'click', 'submit'].forEach(function (n) { document.addEventListener(n, mark, true); });
    var open = window.open;
    window.open = function (u) {
      if (rule('popups') === 'block' && Date.now() - tapped > 1500) {
        var href = '';
        try { href = u ? new URL(String(u), location.href).href : ''; } catch (e) {}
        post({ t: 'popup-blocked', url: /^https?:/i.test(href) ? href : '' });
        return null;
      }
      return open.apply(window, arguments);
    };
  } catch (e) {}
})();
true;`;
}

/** New settings for the page on screen, at once (pages opened later read them from `siteRulesScript`). */
export function siteRulesUpdateScript(rules: SiteRules) {
  return `(function(){window.__svSiteRules=${JSON.stringify(rules)};})();true;`;
}

/** The student's answer to a page waiting for the camera or location. */
export function permissionAnswerScript(id: string, allow: boolean) {
  return `(function(){if(window.__svPermission)window.__svPermission(${jsString(id)},${allow ? 'true' : 'false'});})();true;`;
}

/** Opens an address in the page on screen (a pop-up the student chose to open after all). */
export function goToScript(url: string) {
  return `(function(){var u=${jsString(url)};if(/^https?:/i.test(u))location.href=u;})();true;`;
}

/* ------------------------------------------------------------------ reading mode */

/**
 * Reading mode: the page's title and readable text (the article, not menus and forms), sent to
 * the app in blocks. Read inside the page, so it works on pages behind a sign-in and nothing
 * leaves the phone.
 */
export const READER_JS = String.raw`(function () {
  var P = ${jsString(BROWSER_MESSAGE)}, MAX = ${MAX_READER_CHARS};
  function post(m) { try { if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(P + JSON.stringify(m)); } catch (e) {} }
  var blocks = [], total = 0, seen = {};
  try {
    var SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SVG|CANVAS|NAV|HEADER|FOOTER|ASIDE|FORM|BUTTON|SELECT|OPTION|TEXTAREA|INPUT|IFRAME|OBJECT|EMBED|VIDEO|AUDIO|IMG|PICTURE|MAP)$/;
    var BOX = /^(DIV|SECTION|ARTICLE|MAIN|TABLE|TBODY|THEAD|TFOOT|UL|OL|DL|SPAN|CENTER|FIGURE|DETAILS|FONT|B|STRONG|EM|I|A|SMALL|LABEL)$/;
    var clean = function (s) { return String(s || '').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, ''); };
    var text = function (el) { return el.innerText || el.textContent || ''; };
    var hidden = function (el) { try { var cs = getComputedStyle(el); return cs.display === 'none' || cs.visibility === 'hidden'; } catch (e) { return false; } };
    var add = function (k, x) { x = clean(x); if (!x || total > MAX || seen[k + x]) return; seen[k + x] = 1; blocks.push({ k: k, x: x.slice(0, 4000) }); total += x.length; };
    var walk = function (el) {
      for (var c = el.firstElementChild; c && total <= MAX; c = c.nextElementSibling) {
        var tag = c.tagName, role = c.getAttribute ? c.getAttribute('role') : '';
        if (SKIP.test(tag) || role === 'navigation' || role === 'banner' || (c.getAttribute && c.getAttribute('aria-hidden') === 'true') || hidden(c)) continue;
        if (/^H[1-6]$/.test(tag)) add('h', text(c));
        else if (tag === 'P' || tag === 'PRE' || tag === 'DT' || tag === 'DD' || tag === 'FIGCAPTION' || tag === 'CAPTION' || tag === 'ADDRESS') add('p', text(c));
        else if (tag === 'LI') add('li', text(c));
        else if (tag === 'BLOCKQUOTE') add('q', text(c));
        else if (tag === 'TR') add('p', Array.prototype.map.call(c.children, function (cell) { return clean(text(cell)); }).filter(Boolean).join(' · '));
        else if (BOX.test(tag)) {
          var own = '';
          for (var n = c.firstChild; n; n = n.nextSibling) if (n.nodeType === 3) own += n.nodeValue;
          if (clean(own).length > 40) add('p', text(c));
          else walk(c);
        }
      }
    };
    var main = document.querySelector('article, main, [role="main"], #content, .content, #main, .main-content, .entry-content, .post-content');
    if (main) walk(main);
    if (total < 200 && document.body) walk(document.body);
  } catch (e) {}
  post({ t: 'reader', title: String(document.title || '').replace(/\s+/g, ' ').slice(0, 200), url: location.href, blocks: blocks });
})();
true;`;

/* ------------------------------------------------------------------ helpers for the app side */

const FILE_PATH = /\.(pdf|docx?|xlsx?|pptx?|csv|rtf|odt|ods|odp|zip|rar|7z)$/i;

function pathname(url: string) {
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
}

/** A web address whose path ends in .pdf. */
export function isPdfUrl(url: string) {
  return /^https?:/i.test(url) && /\.pdf$/i.test(pathname(url));
}

/** A web address of a document or archive (not a page): PDF, Word, Excel, PowerPoint, ZIP… */
export function isFileUrl(url: string) {
  return /^https?:/i.test(url) && FILE_PATH.test(pathname(url));
}

/** The file name a server gives in Content-Disposition (filename* first), or ''. */
export function fileNameFromDisposition(header: string | null | undefined) {
  if (!header) return '';
  const star = /filename\*\s*=\s*[\w-]*'[^']*'([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].replace(/["']/g, '')).trim();
    } catch {
      // Falls back to the plain filename.
    }
  }
  const plain = /filename\s*=\s*"([^"]+)"/i.exec(header) ?? /filename\s*=\s*([^;]+)/i.exec(header);
  return plain ? plain[1].trim() : '';
}

/** The last part of a web address's path, decoded, or ''. */
export function fileNameFromUrl(url: string) {
  const last = pathname(url).split('/').pop() ?? '';
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

const EXTENSION_FOR: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/vnd.rar': 'rar',
  'application/x-rar-compressed': 'rar',
  'application/x-7z-compressed': '7z',
  'application/rtf': 'rtf',
  'text/csv': 'csv',
  'text/plain': 'txt',
  'text/html': 'html',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
};

/** A clean MIME type ("application/pdf"), or '' for anything that doesn't look like one. */
export function cleanMime(mime: string | null | undefined) {
  const base = (mime ?? '').split(';')[0].trim().toLowerCase();
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(base) ? base : '';
}

/** The usual extension for a MIME type, or ''. */
export function extensionFor(mime: string) {
  return EXTENSION_FOR[cleanMime(mime)] ?? '';
}

/** The MIME type a file name's extension suggests, or ''. */
export function mimeForName(name: string) {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return Object.entries(EXTENSION_FOR).find(([, e]) => e === ext)?.[0] ?? '';
}

/** Types that say nothing about what a file is, so its own name decides its extension. */
const GENERIC_MIME = /^(application\/(octet-stream|force-download|x-download|download|unknown)|binary\/octet-stream|text\/plain)$/;

/**
 * The name to show for a saved file, ending in the extension its type calls for: a PDF that a
 * portal sends from "print.php" is shown as "print.pdf"; "Course list.csv" sent as plain text
 * keeps its name.
 */
export function nameWithExtension(name: string, mime: string) {
  const type = cleanMime(mime);
  const shown = name.replace(/[\u0000-\u001f\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'download';
  const want = GENERIC_MIME.test(type) ? '' : extensionFor(type);
  if (!want) return shown;
  const dot = shown.lastIndexOf('.');
  const has = dot > 0 ? shown.slice(dot + 1).toLowerCase() : '';
  if (has === want || (want === 'jpg' && has === 'jpeg')) return shown;
  const base = dot > 0 && /^[a-z]{2,5}$/.test(has) ? shown.slice(0, dot) : shown;
  return `${base}.${want}`;
}

/** A name that is safe as a file on any phone: "Course Form (1).pdf" → "Course-Form-1.pdf", "Ìwé.pdf" → "Iwe.pdf". */
export function diskFileName(name: string) {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).replace(/[^a-z0-9]/gi, '').slice(0, 8).toLowerCase() : '';
  const base = (dot > 0 ? name.slice(0, dot) : name)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return `${base || 'download'}${ext ? `.${ext}` : ''}`;
}

/** Second-level names under which each school or company has its own: fulokoja.edu.ng, not edu.ng. */
const SHARED_SUFFIX = /^(edu|com|org|gov|net|sch|mil|name|mobi|i|ac|co)$/;

/**
 * The site a page belongs to, so one choice covers a school's subdomains: "ug.fulokoja.edu.ng"
 * and "fulokoja.edu.ng" are both "fulokoja.edu.ng".
 */
export function siteOf(url: string) {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
  if (!host || /^\d+(\.\d+){3}$/.test(host) || !host.includes('.')) return host;
  const parts = host.split('.');
  const keep = parts.length >= 3 && SHARED_SUFFIX.test(parts[parts.length - 2]) && parts[parts.length - 1].length === 2 ? 3 : 2;
  return parts.slice(-keep).join('.');
}

/** A `data:` address split into its type and base64 body (text bodies are encoded). */
export function decodeDataUrl(url: string): { mime: string; base64: string } | null {
  const match = /^data:([^,]*?),(.*)$/is.exec(url);
  if (!match) return null;
  const meta = match[1];
  const body = match[2];
  const mime = cleanMime(meta.split(';')[0]) || 'text/plain';
  if (/;base64$/i.test(meta)) return { mime, base64: body.replace(/\s+/g, '') };
  try {
    return { mime, base64: btoa(utf8Binary(decodeURIComponent(body))) };
  } catch {
    return null;
  }
}

/** Text as UTF-8 bytes, one character per byte, ready for btoa. */
function utf8Binary(text: string) {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp < 0x80) out += String.fromCharCode(cp);
    else if (cp < 0x800) out += String.fromCharCode(0xc0 | (cp >> 6), 0x80 | (cp & 63));
    else if (cp < 0x10000) out += String.fromCharCode(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    else out += String.fromCharCode(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
  }
  return out;
}

/** Query parameters that carry a session or a password: never kept in history or bookmarks. */
const SECRET_PARAM = /token|session|sess_?id|^sid$|jsessionid|phpsessid|auth|password|passwd|^pass$|^pwd$|^otp$|^key$/i;

/** The address to keep in history or a bookmark: http(s) only, without session or password parameters. */
export function cleanBrowsingUrl(url: string): string | null {
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const parsed = new URL(url);
    for (const name of [...parsed.searchParams.keys()]) if (SECRET_PARAM.test(name)) parsed.searchParams.delete(name);
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return null;
  }
}
