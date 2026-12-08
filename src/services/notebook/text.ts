/**
 * Plain-text helpers for the Study Notebook: decoding bytes, and turning HTML, XML and the
 * reader service's Markdown into clean, readable text with simple headings and points.
 */
import { decodeEntities, extractElement, plainText } from '@/services/newsSync';

/** Text longer than this is cut: a few textbooks' worth. */
export const MAX_SOURCE_TEXT = 2_000_000;

/** Windows-1252 letters where it differs from Latin-1 (bytes 0x80 to 0x9F). */
export const CP1252: Record<number, string> = {
  0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡', 0x88: 'ˆ', 0x89: '‰', 0x8a: 'Š', 0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž',
  0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x98: '˜', 0x99: '™', 0x9a: 'š', 0x9b: '›', 0x9c: 'œ', 0x9e: 'ž', 0x9f: 'Ÿ',
};

export const cp1252 = (byte: number) => CP1252[byte] ?? String.fromCharCode(byte);

export function decodeUtf8(bytes: Uint8Array) {
  const text = new TextDecoder('utf-8').decode(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Each byte as one character (for PDF syntax, which is bytes, not text). */
export function latin1(bytes: Uint8Array) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
  return out;
}

/**
 * True when the bytes are text in some encoding rather than a binary file: no zero bytes and
 * almost no control characters. Which encoding it is (UTF-8, or an old Windows one) is decided
 * when it's read.
 */
export function looksLikeText(bytes: Uint8Array) {
  const sample = bytes.subarray(0, 4096);
  if (!sample.length) return false;
  let control = 0;
  for (const b of sample) {
    if (b === 0) return false;
    if (b < 9 || (b > 13 && b < 32) || b === 127) control++;
  }
  return control <= sample.length * 0.02;
}

/** Odd spaces (tabs, no-break spaces, thin spaces…) read as one plain space. */
const ODD_SPACES = /[\t\f\v\u00a0\u2000-\u200b\u202f\u205f\u3000]+/g;

/**
 * Tidy line breaks and spaces: at most one blank line in a row, no trailing spaces, single
 * spaces between words. A line's indentation is kept (code and nested lists need it).
 */
export function cleanText(text: string) {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => {
      const indent = /^[\t \u00a0\u3000]*/.exec(line)?.[0] ?? '';
      const rest = line.slice(indent.length).replace(ODD_SPACES, ' ').replace(/ {2,}/g, ' ').trimEnd();
      return rest ? indent.replace(/\t/g, '  ').replace(/[\u00a0\u3000]/g, ' ') + rest : '';
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+/, '')
    .trimEnd();
}

const DROP = /<(head|title|script|style|noscript|svg|template|iframe|nav|header|footer|aside|form|button|select|canvas|video|audio|object)\b[\s\S]*?<\/\1>/gi;

const BLOCK_TAG = /\s?(<\/?(?:p|div|section|article|li|ul|ol|tr|td|th|table|thead|tbody|h[1-6]|br|blockquote|figure|figcaption|dd|dt|dl|main|hr)\b[^>]*>)\s?/gi;

/** HTML's own line breaks are spaces, and spaces next to blocks don't count; only <pre> blocks keep theirs. */
function collapseSpaces(html: string) {
  return html
    .split(/(<pre\b[\s\S]*?<\/pre>)/i)
    .map((part, i) => (i % 2 ? part : part.replace(/\s+/g, ' ').replace(BLOCK_TAG, '$1')))
    .join('');
}

/** No blank lines inside a list or a table: between two points, or between two rows. */
export function tighten(text: string) {
  const lines = text.split('\n');
  const kind = (line = '') => (/^- /.test(line) ? 'point' : / \| /.test(line) ? 'row' : null);
  return lines.filter((line, i) => line.trim() !== '' || !kind(lines[i - 1]) || kind(lines[i - 1]) !== kind(lines[i + 1])).join('\n');
}

/** HTML to text that keeps its shape: headings, points, paragraphs and table rows. */
export function htmlToText(html: string) {
  const marked = collapseSpaces(html.replace(/<!--[\s\S]*?-->/g, ' ').replace(DROP, ' '))
    // Wikipedia-style citation marks and edit links add nothing.
    .replace(/<sup\b[^>]*class=["'][^"']*reference[^"']*["'][^>]*>[\s\S]*?<\/sup>/gi, '')
    .replace(/<span\b[^>]*class=["'][^"']*editsection[^"']*["'][^>]*>[\s\S]*?<\/span>/gi, '')
    .replace(/<h([1-6])\b[^>]*>/gi, (_, n: string) => `\n\n${'#'.repeat(Math.min(Number(n), 3))} `)
    .replace(/<\/h[1-6]>/gi, '\n\n')
    // A point's first paragraph starts on the same line as its dash.
    .replace(/<li\b[^>]*>(<p\b[^>]*>)?/gi, '\n- ')
    .replace(/<br\b[^>]*>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<tr\b[^>]*>/gi, '\n')
    .replace(/<\/?(p|div|section|article|table|thead|tbody|ul|ol|blockquote|figure|figcaption|dd|dt|dl|main|pre|hr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return tighten(
    cleanText(
      decodeEntities(marked)
        .split('\n')
        .map((line) => line.replace(/\s*\|\s*$/, ''))
        .join('\n'),
    ),
  );
}

/** The page's title: its og:title or <title>. */
export function htmlTitle(html: string) {
  const og = /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1] ?? /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i.exec(html)?.[1];
  const title = og ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  return title ? plainText(title, 160) || undefined : undefined;
}

/** Where a page's own text usually is, most specific first. */
const MAIN_AREAS = [
  /<article\b[^>]*>/i,
  /<div\b[^>]*\bid=["']mw-content-text["'][^>]*>/i,
  /<main\b[^>]*>/i,
  /<[a-z]+\b[^>]*\brole=["']main["'][^>]*>/i,
  /<div\b[^>]*\bclass=["'][^"']*\b(entry-content|post-content|article-content|article-body|story-body|post-body|content-body|single-content)\b[^"']*["'][^>]*>/i,
  /<div\b[^>]*\bid=["'](content|main-content|main|article|primary)["'][^>]*>/i,
];

/** A web page's main text: its article or main area when that holds the text, else the whole body. */
export function pageText(html: string) {
  const title = htmlTitle(html);
  for (const area of MAIN_AREAS) {
    const inner = extractElement(html, area);
    if (!inner) continue;
    const text = htmlToText(inner);
    if (text.length >= 500) return { title, text };
  }
  const body = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  return { title, text: htmlToText(body) };
}

/** The reader service's Markdown, without its header, images and link targets. */
export function readerText(markdown: string) {
  const title = /^Title:\s*(.+)$/m.exec(markdown)?.[1]?.trim();
  const start = markdown.indexOf('Markdown Content:');
  const body = start >= 0 ? markdown.slice(start + 'Markdown Content:'.length) : markdown;
  const text = body
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[(\d+)\]\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\((?:[^()]|\([^)]*\))*\)/g, '$1')
    .replace(/^(={3,}|-{3,})$/gm, '')
    .replace(/^\s*\* /gm, '- ');
  return { title, text: cleanText(text) };
}

/** Text inside XML tags, entities decoded. */
export function xmlInner(xml: string) {
  return decodeEntities(xml.replace(/<[^>]+>/g, ''));
}

/** RTF groups whose text isn't part of the document: fonts, styles, pictures, field codes. */
const RTF_SKIP = new Set([
  'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf',
  'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'xmlnstbl', 'themedata', 'colorschememapping', 'latentstyles', 'datastore',
  'fldinst', 'object', 'objdata', 'pgdsctbl', 'revtbl', 'mmathPr', 'filetbl', 'nonshppict', 'shppict', 'bkmkstart', 'bkmkend', 'xe', 'tc',
]);

const RTF_TEXT: Record<string, string> = {
  par: '\n', line: '\n', sect: '\n\n', page: '\n\n', tab: '\t', cell: ' | ', nestcell: ' | ', row: '\n', emdash: '—', endash: '–',
  bullet: '•', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', emspace: ' ', enspace: ' ', qmspace: ' ',
};

/** The text of an RTF document (WordPad, TextEdit and older Word files saved as .rtf). */
export function rtfText(rtf: string) {
  const stack: { skip: boolean; uc: number }[] = [];
  let state = { skip: false, uc: 1 };
  let out = '';
  let pending = 0;
  let groupStart = false;
  const add = (text: string) => {
    if (pending > 0) {
      pending--;
      return;
    }
    if (!state.skip) out += text;
  };
  for (let i = 0; i < rtf.length; ) {
    const c = rtf[i];
    if (c === '{') {
      stack.push(state);
      state = { ...state };
      groupStart = true;
      i++;
      continue;
    }
    if (c === '}') {
      state = stack.pop() ?? state;
      groupStart = false;
      i++;
      continue;
    }
    if (c === '\\') {
      const next = rtf[i + 1];
      if (next === undefined) break;
      if (/[a-zA-Z]/.test(next)) {
        const m = /^([a-zA-Z]+)(-?\d+)? ?/.exec(rtf.slice(i + 1, i + 40));
        const word = m?.[1] ?? '';
        const param = m?.[2] !== undefined ? Number(m[2]) : undefined;
        i += 1 + (m?.[0].length ?? 1);
        if (groupStart && RTF_SKIP.has(word)) state.skip = true;
        groupStart = false;
        if (word === 'uc' && param !== undefined) state.uc = param;
        else if (word === 'u' && param !== undefined) {
          if (!state.skip) out += String.fromCharCode(param < 0 ? param + 65536 : param);
          pending = state.uc;
        } else if (RTF_TEXT[word] !== undefined) {
          pending = 0;
          if (!state.skip) out += RTF_TEXT[word];
        }
        continue;
      }
      groupStart = false;
      if (next === '*') {
        // An optional destination: a reader that doesn't know it skips it.
        state.skip = true;
        i += 2;
      } else if (next === "'") {
        add(cp1252(parseInt(rtf.slice(i + 2, i + 4), 16) || 0x20));
        i += 4;
      } else {
        if (next === '~') add(' ');
        else if (next === '_') add('-');
        else if (next === '\\' || next === '{' || next === '}') add(next);
        else if (next === '\n' || next === '\r') add('\n');
        i += 2;
      }
      continue;
    }
    groupStart = false;
    if (c !== '\n' && c !== '\r') add(c);
    i++;
  }
  return tighten(cleanText(out.replace(/ *\| *(?=\n|$)/g, '').replace(/^[ \t]+/gm, '')));
}
