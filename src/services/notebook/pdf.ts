/**
 * Reads the text of a PDF on the phone, with no server: lecture notes, handouts and past
 * questions typed in Word, LaTeX or Google Docs. It decompresses the page content, follows
 * each font's map from codes to letters, and rebuilds lines and spaces from where the text sits.
 *
 * Scanned pages are pictures with no text in them; a PDF like that (or one locked with a
 * password) comes back as `scanned` or `locked`, so the notebook can offer to read it with AI.
 */
import { Inflate, unzlibSync } from 'fflate';

import { cleanText, cp1252, latin1, MAX_SOURCE_TEXT } from '@/services/notebook/text';

/* ------------------------------------------------------------ values */

type Name = { n: string };
type Ref = { r: number };
type Str = { s: string };
type Dict = { d: Record<string, Value> };
type Value = number | boolean | null | Name | Ref | Str | Dict | Value[] | { op: string };

const isName = (v: unknown): v is Name => !!v && typeof v === 'object' && 'n' in v;
const isRef = (v: unknown): v is Ref => !!v && typeof v === 'object' && 'r' in v;
const isStr = (v: unknown): v is Str => !!v && typeof v === 'object' && 's' in v;
const isDict = (v: unknown): v is Dict => !!v && typeof v === 'object' && 'd' in v;
const isOp = (v: unknown): v is { op: string } => !!v && typeof v === 'object' && 'op' in v;

const WHITE = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([40, 41, 60, 62, 91, 93, 123, 125, 47, 37]);

/** A tokenizer and value reader for PDF syntax: objects, dictionaries and content streams. */
class Lexer {
  readonly src: string;
  pos: number;
  constructor(src: string, pos = 0) {
    this.src = src;
    this.pos = pos;
  }

  private skip() {
    const { src } = this;
    while (this.pos < src.length) {
      const c = src.charCodeAt(this.pos);
      if (WHITE.has(c)) this.pos++;
      else if (c === 37) {
        while (this.pos < src.length && src[this.pos] !== '\n' && src[this.pos] !== '\r') this.pos++;
      } else break;
    }
  }

  /** The next value; an operator comes back as `{ op }`. Undefined at the end. */
  read(): Value | undefined {
    this.skip();
    const { src } = this;
    if (this.pos >= src.length) return undefined;
    const c = src[this.pos];
    if (c === '/') return this.name();
    if (c === '(') return this.literal();
    if (c === '<') {
      if (src[this.pos + 1] === '<') {
        this.pos += 2;
        return this.dict();
      }
      return this.hex();
    }
    if (c === '[') {
      this.pos++;
      const list: Value[] = [];
      for (;;) {
        this.skip();
        if (this.pos >= src.length) return list;
        if (src[this.pos] === ']') {
          this.pos++;
          return list;
        }
        const v = this.read();
        if (v === undefined) return list;
        list.push(v);
      }
    }
    if (c === '>' && src[this.pos + 1] === '>') {
      this.pos += 2;
      return { op: '>>' };
    }
    if (c === ']' || c === '>' || c === ')' || c === '{' || c === '}') {
      this.pos++;
      return { op: c };
    }
    // A number, or a keyword.
    const start = this.pos;
    while (this.pos < src.length) {
      const k = src.charCodeAt(this.pos);
      if (WHITE.has(k) || DELIM.has(k)) break;
      this.pos++;
    }
    const word = src.slice(start, this.pos);
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) {
      const n = Number(word);
      // "12 0 R" is a reference to object 12.
      if (/^\d+$/.test(word)) {
        const save = this.pos;
        const m = /^\s+(\d+)\s+R(?=[\s/<>[\]()%]|$)/.exec(src.slice(this.pos, this.pos + 24));
        if (m) {
          this.pos += m[0].length;
          return { r: n };
        }
        this.pos = save;
      }
      return n;
    }
    if (word === 'true') return true;
    if (word === 'false') return false;
    if (word === 'null') return null;
    return { op: word || src[this.pos++] };
  }

  private name(): Name {
    const { src } = this;
    const start = ++this.pos;
    while (this.pos < src.length) {
      const k = src.charCodeAt(this.pos);
      if (WHITE.has(k) || DELIM.has(k)) break;
      this.pos++;
    }
    return { n: src.slice(start, this.pos).replace(/#([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))) };
  }

  private literal(): Str {
    const { src } = this;
    this.pos++;
    let depth = 1;
    let out = '';
    while (this.pos < src.length) {
      const c = src[this.pos++];
      if (c === '\\') {
        const e = src[this.pos++];
        if (e === 'n') out += '\n';
        else if (e === 'r') out += '\r';
        else if (e === 't') out += '\t';
        else if (e === 'b') out += '\b';
        else if (e === 'f') out += '\f';
        else if (e === '\r') {
          if (src[this.pos] === '\n') this.pos++;
        } else if (e === '\n') {
          // A line continuation.
        } else if (e >= '0' && e <= '7') {
          let oct = e;
          while (oct.length < 3 && src[this.pos] >= '0' && src[this.pos] <= '7') oct += src[this.pos++];
          out += String.fromCharCode(parseInt(oct, 8) & 0xff);
        } else if (e !== undefined) out += e;
      } else if (c === '(') {
        depth++;
        out += c;
      } else if (c === ')') {
        if (--depth === 0) break;
        out += c;
      } else out += c;
    }
    return { s: out };
  }

  private hex(): Str {
    const { src } = this;
    const end = src.indexOf('>', this.pos);
    const digits = src.slice(this.pos + 1, end < 0 ? src.length : end).replace(/[^0-9a-fA-F]/g, '');
    this.pos = end < 0 ? src.length : end + 1;
    let out = '';
    for (let i = 0; i < digits.length; i += 2) out += String.fromCharCode(parseInt(digits.slice(i, i + 2).padEnd(2, '0'), 16));
    return { s: out };
  }

  private dict(): Dict {
    const d: Record<string, Value> = {};
    for (;;) {
      const key = this.read();
      if (key === undefined || (isOp(key) && key.op === '>>')) return { d };
      if (!isName(key)) continue;
      const value = this.read();
      if (value === undefined || (isOp(value) && value.op === '>>')) return { d };
      d[key.n] = value;
    }
  }

  /** Skips an inline image's data, which runs from ID to EI. */
  skipInlineImage() {
    const at = this.src.indexOf('ID', this.pos);
    if (at < 0) {
      this.pos = this.src.length;
      return;
    }
    const end = /\sEI(?=[\s]|$)/g;
    end.lastIndex = at + 3;
    const m = end.exec(this.src);
    this.pos = m ? m.index + m[0].length : this.src.length;
  }
}

/* ------------------------------------------------------------ stream filters */

function inflate(data: Uint8Array): Uint8Array {
  try {
    return unzlibSync(data);
  } catch {
    // A damaged stream: keep whatever came out before the damage.
    const chunks: Uint8Array[] = [];
    try {
      const inf = new Inflate((chunk) => {
        chunks.push(chunk);
      });
      inf.push(data.subarray(2), true);
    } catch {
      // Use what was read.
    }
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }
}

function asciiHex(data: Uint8Array) {
  const digits = latin1(data).replace(/>[\s\S]*$/, '').replace(/[^0-9a-fA-F]/g, '');
  const out = new Uint8Array(Math.ceil(digits.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(digits.slice(i * 2, i * 2 + 2).padEnd(2, '0'), 16);
  return out;
}

function ascii85(data: Uint8Array) {
  const text = latin1(data).replace(/^<~/, '').replace(/~>[\s\S]*$/, '').replace(/\s+/g, '');
  const out: number[] = [];
  let group: number[] = [];
  const flush = (count: number) => {
    let value = 0;
    for (let i = 0; i < 5; i++) value = value * 85 + (group[i] ?? 84);
    for (let i = 0; i < count; i++) out.push((value >>> (24 - 8 * i)) & 0xff);
    group = [];
  };
  for (const ch of text) {
    if (ch === 'z' && !group.length) {
      out.push(0, 0, 0, 0);
      continue;
    }
    const v = ch.charCodeAt(0) - 33;
    if (v < 0 || v > 84) continue;
    group.push(v);
    if (group.length === 5) flush(4);
  }
  if (group.length) flush(group.length - 1);
  return Uint8Array.from(out);
}

function lzw(data: Uint8Array, early = 1) {
  const out: number[] = [];
  let table: number[][] = [];
  const reset = () => {
    table = [];
    for (let i = 0; i < 256; i++) table.push([i]);
    table.push([], []);
  };
  reset();
  let width = 9;
  let bits = 0;
  let buffer = 0;
  let prev: number[] | null = null;
  for (let i = 0; i < data.length; i++) {
    buffer = (buffer << 8) | data[i];
    bits += 8;
    while (bits >= width) {
      const code = (buffer >>> (bits - width)) & ((1 << width) - 1);
      bits -= width;
      if (code === 256) {
        reset();
        width = 9;
        prev = null;
        continue;
      }
      if (code === 257) return Uint8Array.from(out);
      let entry = table[code];
      if (!entry) {
        if (!prev) return Uint8Array.from(out);
        entry = [...prev, prev[0]];
      }
      out.push(...entry);
      if (prev) table.push([...prev, entry[0]]);
      prev = entry;
      if (table.length + early >= 1 << width && width < 12) width++;
    }
  }
  return Uint8Array.from(out);
}

function runLength(data: Uint8Array) {
  const out: number[] = [];
  for (let i = 0; i < data.length; ) {
    const n = data[i++];
    if (n === 128) break;
    if (n < 128) {
      for (let k = 0; k <= n && i < data.length; k++) out.push(data[i++]);
    } else {
      const b = data[i++];
      for (let k = 0; k < 257 - n; k++) out.push(b);
    }
  }
  return Uint8Array.from(out);
}

/** Undoes the PNG row predictors some streams use. */
function unpredict(data: Uint8Array, parms: Dict | null) {
  const predictor = num(parms?.d.Predictor, 1);
  if (predictor < 10) return data;
  const colors = num(parms?.d.Colors, 1);
  const bpc = num(parms?.d.BitsPerComponent, 8);
  const columns = num(parms?.d.Columns, 1);
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const row = Math.ceil((columns * colors * bpc) / 8);
  const out = new Uint8Array(Math.floor(data.length / (row + 1)) * row);
  let prev = new Uint8Array(row);
  for (let r = 0, i = 0; i + row < data.length + 1 && r * row < out.length; r++) {
    const type = data[i++];
    const line = new Uint8Array(row);
    for (let x = 0; x < row; x++, i++) {
      const raw = data[i] ?? 0;
      const left = x >= bpp ? line[x - bpp] : 0;
      const up = prev[x];
      const upLeft = x >= bpp ? prev[x - bpp] : 0;
      let v = raw;
      if (type === 1) v = raw + left;
      else if (type === 2) v = raw + up;
      else if (type === 3) v = raw + ((left + up) >> 1);
      else if (type === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        v = raw + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft);
      }
      line[x] = v & 0xff;
    }
    out.set(line, r * row);
    prev = line;
  }
  return out;
}

function num(v: Value | undefined, fallback: number) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/* ------------------------------------------------------------ the document */

type RawObject = { body: string; data?: [number, number] };

class PdfDocument {
  readonly src: string;
  readonly bytes: Uint8Array;
  readonly objects = new Map<number, RawObject>();
  private parsed = new Map<number, Value>();
  private streams = new Map<number, Uint8Array | null>();
  readonly encrypted: boolean;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.src = latin1(bytes);
    this.scan();
    this.expandObjectStreams();
    this.encrypted = /\/Encrypt\s+(\d+\s+\d+\s+R|<<)/.test(this.src.slice(-8192)) || /trailer[\s\S]{0,2000}?\/Encrypt\b/.test(this.src.slice(-65536));
  }

  private scan() {
    const { src } = this;
    const re = /(\d+)\s+(\d+)\s+obj\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      const id = Number(m[1]);
      const start = m.index + m[0].length;
      const endobj = src.indexOf('endobj', start);
      const streamAt = src.indexOf('stream', start);
      if (streamAt >= 0 && (endobj < 0 || streamAt < endobj) && src.lastIndexOf('endstream', streamAt) < start) {
        let from = streamAt + 6;
        if (src[from] === '\r') from++;
        if (src[from] === '\n') from++;
        const body = src.slice(start, streamAt);
        let to = -1;
        const length = /\/Length\s+(\d+)(?!\d)(?!\s+\d+\s+R)/.exec(body);
        if (length) {
          const end = from + Number(length[1]);
          if (/^\s*endstream/.test(src.slice(end, end + 32))) to = end;
        }
        if (to < 0) {
          const found = src.indexOf('endstream', from);
          to = found < 0 ? src.length : found;
          while (to > from && (src[to - 1] === '\n' || src[to - 1] === '\r')) to--;
        }
        this.objects.set(id, { body, data: [from, to] });
        const after = src.indexOf('endobj', to);
        re.lastIndex = after < 0 ? to : after + 6;
      } else {
        const end = endobj < 0 ? src.length : endobj;
        this.objects.set(id, { body: src.slice(start, end) });
        re.lastIndex = end + 6;
      }
    }
  }

  /** Objects packed inside compressed object streams (PDF 1.5 and later). */
  private expandObjectStreams() {
    const packed = [...this.objects.entries()].filter(([, o]) => o.data && /\/Type\s*\/ObjStm\b/.test(o.body));
    for (const [id] of packed) {
      const dict = this.value(id);
      const data = this.stream(id);
      if (!isDict(dict) || !data) continue;
      const text = latin1(data);
      const first = num(dict.d.First, 0);
      const count = num(dict.d.N, 0);
      const header = text.slice(0, first).trim().split(/\s+/).map(Number);
      for (let i = 0; i < count; i++) {
        const objId = header[i * 2];
        const offset = header[i * 2 + 1];
        const next = i + 1 < count ? header[i * 2 + 3] : text.length - first;
        if (!Number.isFinite(objId) || !Number.isFinite(offset) || this.objects.has(objId)) continue;
        this.objects.set(objId, { body: text.slice(first + offset, first + next) });
      }
    }
  }

  value(id: number): Value {
    if (this.parsed.has(id)) return this.parsed.get(id) as Value;
    const raw = this.objects.get(id);
    const value = raw ? (new Lexer(raw.body).read() ?? null) : null;
    this.parsed.set(id, value);
    return value;
  }

  resolve(v: Value | undefined, depth = 0): Value | undefined {
    if (isRef(v) && depth < 16) return this.resolve(this.value(v.r), depth + 1);
    return v;
  }

  dict(v: Value | undefined): Dict | null {
    const value = this.resolve(v);
    return isDict(value) ? value : null;
  }

  /** A stream object's data, decoded; null for pictures and filters this app can't read. */
  stream(id: number): Uint8Array | null {
    if (this.streams.has(id)) return this.streams.get(id) ?? null;
    const raw = this.objects.get(id);
    const dict = this.value(id);
    let data: Uint8Array | null = raw?.data && isDict(dict) ? this.bytes.subarray(raw.data[0], raw.data[1]) : null;
    if (data && isDict(dict)) {
      const filter = this.resolve(dict.d.Filter ?? dict.d.F);
      const filters = (Array.isArray(filter) ? filter : filter ? [filter] : []).map((f) => (isName(f) ? f.n : ''));
      const parmsValue = this.resolve(dict.d.DecodeParms ?? dict.d.DP);
      const parms = Array.isArray(parmsValue) ? parmsValue.map((p) => this.dict(p)) : [this.dict(parmsValue)];
      filters.forEach((name, i) => {
        if (!data) return;
        if (name === 'FlateDecode' || name === 'Fl') data = unpredict(inflate(data), parms[i] ?? null);
        else if (name === 'ASCIIHexDecode' || name === 'AHx') data = asciiHex(data);
        else if (name === 'ASCII85Decode' || name === 'A85') data = ascii85(data);
        else if (name === 'LZWDecode' || name === 'LZW') data = unpredict(lzw(data, num(parms[i]?.d.EarlyChange, 1)), parms[i] ?? null);
        else if (name === 'RunLengthDecode' || name === 'RL') data = runLength(data);
        else data = null;
      });
    }
    this.streams.set(id, data);
    return data;
  }

  /** The stream data a value points to (one stream, or an array of them joined). */
  streamOf(v: Value | undefined): string {
    if (isRef(v)) {
      const target = this.value(v.r);
      if (Array.isArray(target)) return this.streamOf(target);
      const data = this.stream(v.r);
      return data ? latin1(data) : '';
    }
    if (Array.isArray(v)) return v.map((part) => this.streamOf(part)).join('\n');
    return '';
  }

  /** Each page's dictionary and its resources (which a page can take from its parents), in reading order. */
  pages(): { page: Dict; resources: Dict | null }[] {
    const out: { page: Dict; resources: Dict | null }[] = [];
    const seen = new Set<number>();
    const walk = (v: Value | undefined, inherited: Dict | null, depth: number) => {
      if (depth > 40 || out.length > 5000) return;
      if (isRef(v)) {
        if (seen.has(v.r)) return;
        seen.add(v.r);
      }
      const node = this.dict(v);
      if (!node) return;
      const resources = this.dict(node.d.Resources) ?? inherited;
      const kids = this.resolve(node.d.Kids);
      if (Array.isArray(kids)) kids.forEach((kid) => walk(kid, resources, depth + 1));
      else if (isName(node.d.Type) && node.d.Type.n === 'Page') out.push({ page: node, resources });
      else if (node.d.Contents !== undefined) out.push({ page: node, resources });
    };
    const roots = [...this.src.matchAll(/\/Root\s+(\d+)\s+\d+\s+R/g)];
    const root = roots.length ? this.dict({ r: Number(roots[roots.length - 1][1]) }) : null;
    if (root) walk(root.d.Pages, null, 0);
    if (!out.length) {
      // No page tree found: every page object, in the order they're numbered.
      const ids = [...this.objects.keys()].sort((a, b) => a - b);
      for (const id of ids) {
        const node = this.value(id);
        if (isDict(node) && isName(node.d.Type) && node.d.Type.n === 'Page') out.push({ page: node, resources: this.dict(node.d.Resources) });
      }
    }
    return out;
  }
}

/* ------------------------------------------------------------ fonts */

const GLYPHS: Record<string, string> = {
  space: ' ', exclam: '!', quotedbl: '"', numbersign: '#', dollar: '$', percent: '%', ampersand: '&', quotesingle: "'", quoteright: '’', quoteleft: '‘',
  parenleft: '(', parenright: ')', asterisk: '*', plus: '+', comma: ',', hyphen: '-', period: '.', slash: '/', colon: ':', semicolon: ';', less: '<',
  equal: '=', greater: '>', question: '?', at: '@', bracketleft: '[', backslash: '\\', bracketright: ']', asciicircum: '^', underscore: '_', grave: '`',
  braceleft: '{', bar: '|', braceright: '}', asciitilde: '~', zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7',
  eight: '8', nine: '9', bullet: '•', endash: '–', emdash: '—', quotedblleft: '“', quotedblright: '”', quotesinglbase: '‚', quotedblbase: '„',
  ellipsis: '…', fi: 'fi', fl: 'fl', ff: 'ff', ffi: 'ffi', ffl: 'ffl', degree: '°', multiply: '×', divide: '÷', minus: '−', plusminus: '±', mu: 'µ',
  copyright: '©', registered: '®', trademark: '™', section: '§', paragraph: '¶', dagger: '†', daggerdbl: '‡', periodcentered: '·', nbspace: ' ',
  sterling: '£', yen: '¥', Euro: '€', cent: '¢', guillemotleft: '«', guillemotright: '»', exclamdown: '¡', questiondown: '¿', germandbls: 'ß',
  ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', oslash: 'ø', Oslash: 'Ø', dotlessi: 'ı', florin: 'ƒ', perthousand: '‰', circumflex: 'ˆ', tilde: '˜',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', nu: 'ν', xi: 'ξ',
  pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ',
  Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω', infinity: '∞', lessequal: '≤', greaterequal: '≥', notequal: '≠', approxequal: '≈',
  radical: '√', summation: '∑', integral: '∫', partialdiff: '∂', arrowright: '→', arrowleft: '←', arrowup: '↑', arrowdown: '↓', arrowboth: '↔',
  logicalnot: '¬', similar: '∼', element: '∈', proportional: '∝', angle: '∠', therefore: '∴', perpendicular: '⊥', naira: '₦',
};

const ACCENTS: Record<string, string> = {
  acute: '́', grave: '̀', circumflex: '̂', dieresis: '̈', tilde: '̃', cedilla: '̧', ring: '̊', caron: '̌',
  macron: '̄', breve: '̆', dotaccent: '̇', ogonek: '̨', hungarumlaut: '̋', dotbelow: '̣',
};

function compose(text: string) {
  try {
    return text.normalize('NFC');
  } catch {
    return text;
  }
}

/** A glyph's name (like "eacute" or "uni00E9") to the letters it stands for. */
export function glyphText(raw: string): string | undefined {
  const name = raw.split('.')[0];
  if (GLYPHS[name] !== undefined) return GLYPHS[name];
  if (/^[A-Za-z]$/.test(name)) return name;
  let m = /^uni((?:[0-9A-Fa-f]{4})+)$/.exec(name);
  if (m) return String.fromCharCode(...(m[1].match(/.{4}/g) ?? []).map((h) => parseInt(h, 16)));
  m = /^u([0-9A-Fa-f]{4,6})$/.exec(name);
  if (m) {
    const cp = parseInt(m[1], 16);
    return cp < 0x110000 ? String.fromCodePoint(cp) : undefined;
  }
  m = /^([A-Za-z])(acute|grave|circumflex|dieresis|tilde|cedilla|ring|caron|macron|breve|dotaccent|ogonek|hungarumlaut|dotbelow)$/.exec(name);
  if (m) return compose(m[1] + ACCENTS[m[2]]);
  if (name.includes('_')) {
    const parts = name.split('_').map(glyphText);
    return parts.every((p) => p !== undefined) ? parts.join('') : undefined;
  }
  return undefined;
}

type Font = { bytes: 1 | 2; text: (code: number) => string; width: (code: number) => number; known: boolean };

function utf16(hex: string) {
  let out = '';
  for (let i = 0; i + 3 < hex.length + 1 && i < hex.length; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4).padEnd(4, '0'), 16));
  return out;
}

/** A ToUnicode map: codes to text, and how many bytes a code takes. */
export function parseCMap(text: string): { map: Map<number, string>; bytes: 1 | 2 } {
  const map = new Map<number, string>();
  const space = /begincodespacerange\s*<([0-9a-fA-F]+)>/.exec(text);
  const bytes: 1 | 2 = space && space[1].length <= 2 ? 1 : 2;
  for (const block of text.match(/beginbfchar([\s\S]*?)endbfchar/g) ?? []) {
    for (const m of block.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) map.set(parseInt(m[1], 16), utf16(m[2]));
  }
  for (const block of text.match(/beginbfrange([\s\S]*?)endbfrange/g) ?? []) {
    for (const m of block.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]*)>|\[([^\]]*)\])/g)) {
      const lo = parseInt(m[1], 16);
      const hi = Math.min(parseInt(m[2], 16), lo + 65535);
      if (m[3] !== undefined) {
        const base = utf16(m[3]);
        const head = base.slice(0, -1);
        const last = base.charCodeAt(base.length - 1);
        for (let code = lo; code <= hi; code++) map.set(code, head + String.fromCharCode(last + code - lo));
      } else {
        const list = [...(m[4] ?? '').matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => utf16(x[1]));
        list.forEach((t, i) => {
          if (lo + i <= hi) map.set(lo + i, t);
        });
      }
    }
  }
  return { map, bytes };
}

function loadFont(doc: PdfDocument, ref: Value | undefined): Font {
  const font = doc.dict(ref);
  const fallback: Font = { bytes: 1, text: (c) => cp1252(c), width: () => 500, known: false };
  if (!font) return fallback;
  const subtype = isName(font.d.Subtype) ? font.d.Subtype.n : '';
  const toUnicode = doc.resolve(font.d.ToUnicode);
  const cmap = isRef(font.d.ToUnicode) || isDict(toUnicode) ? parseCMap(doc.streamOf(font.d.ToUnicode)) : null;

  if (subtype === 'Type0') {
    const descendants = doc.resolve(font.d.DescendantFonts);
    const cid = doc.dict(Array.isArray(descendants) ? descendants[0] : undefined);
    const widths = new Map<number, number>();
    const w = doc.resolve(cid?.d.W);
    if (Array.isArray(w)) {
      for (let i = 0; i < w.length; ) {
        const first = doc.resolve(w[i]);
        const next = doc.resolve(w[i + 1]);
        if (typeof first !== 'number') break;
        if (Array.isArray(next)) {
          next.forEach((v, k) => widths.set(first + k, num(doc.resolve(v), 1000)));
          i += 2;
        } else {
          const last = num(next, first);
          const value = num(doc.resolve(w[i + 2]), 1000);
          for (let c = first; c <= Math.min(last, first + 65535); c++) widths.set(c, value);
          i += 3;
        }
      }
    }
    const dw = num(doc.resolve(cid?.d.DW), 1000);
    const map = cmap?.map;
    return {
      bytes: cmap ? cmap.bytes : 2,
      text: (c) => map?.get(c) ?? '',
      width: (c) => widths.get(c) ?? dw,
      known: !!map && map.size > 0,
    };
  }

  // A simple font: one byte a letter, with an encoding and maybe a list of differences.
  const names = new Map<number, string>();
  const encoding = doc.resolve(font.d.Encoding);
  const encodingDict = isDict(encoding) ? encoding : null;
  const differences = doc.resolve(encodingDict?.d.Differences);
  if (Array.isArray(differences)) {
    let code = 0;
    for (const item of differences) {
      const v = doc.resolve(item);
      if (typeof v === 'number') code = v;
      else if (isName(v)) {
        const t = glyphText(v.n);
        if (t !== undefined) names.set(code, t);
        code++;
      }
    }
  }
  const baseFont = isName(font.d.BaseFont) ? font.d.BaseFont.n : '';
  const symbolic = /Symbol|Dingbats|Wingdings/i.test(baseFont) && !cmap && !names.size;
  const firstChar = num(doc.resolve(font.d.FirstChar), 0);
  const widthList = doc.resolve(font.d.Widths);
  const descriptor = doc.dict(font.d.FontDescriptor);
  const missing = num(doc.resolve(descriptor?.d.MissingWidth), subtype === 'Type3' ? 0 : 500);
  // Type 3 fonts give widths in their own units, set by their font matrix.
  const matrix = doc.resolve(font.d.FontMatrix);
  const unit = subtype === 'Type3' && Array.isArray(matrix) ? num(doc.resolve(matrix[0]), 0.001) * 1000 : 1;
  const map = cmap?.map;
  return {
    bytes: 1,
    text: (c) => map?.get(c) ?? names.get(c) ?? (symbolic ? '' : ((c >= 32 ? cp1252(c) : ''))),
    width: (c) => {
      const v = Array.isArray(widthList) ? doc.resolve(widthList[c - firstChar]) : undefined;
      return (typeof v === 'number' ? v : missing) * unit;
    },
    known: !symbolic,
  };
}

/* ------------------------------------------------------------ page text */

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

type Piece = { text: string; x: number; end: number; size: number };

/**
 * Collects shown text into lines. Pieces on one line are kept in order across the page (some
 * PDFs draw a line's letters out of order), with a space where there's a gap between them.
 */
class PageWriter {
  lines: string[] = [];
  private pieces: Piece[] = [];
  private y = 0;
  private lastLineY: number | null = null;
  private gap = 0;

  write(text: string, x: number, y: number, end: number, size: number) {
    if (!text) return;
    if (this.pieces.length) {
      const height = Math.max(size, this.pieces[this.pieces.length - 1].size, 1);
      // A move up or down, or back to before the line's start, begins a new line.
      if (Math.abs(y - this.y) > height * 0.6 || x < this.pieces[0].x - height * 0.5) this.newLine(y, height);
    }
    if (!this.pieces.length) this.y = y;
    let at = this.pieces.length;
    while (at > 0 && this.pieces[at - 1].x > x + 0.01) at--;
    this.pieces.splice(at, 0, { text, x, end, size });
  }

  private newLine(y: number, height: number) {
    this.flush();
    if (this.lastLineY !== null) {
      const gap = Math.abs(y - this.lastLineY);
      // A gap much bigger than the line spacing so far is a new paragraph.
      if (this.gap && gap > this.gap * 1.6 && gap > height * 1.5) this.lines.push('');
      this.gap = this.gap ? Math.min(this.gap, gap) : gap;
    }
    this.lastLineY = y;
  }

  flush() {
    let line = '';
    let prev: Piece | null = null;
    for (const piece of this.pieces) {
      if (prev && piece.x - prev.end > Math.max(prev.size, piece.size) * 0.18 && !/\s$/.test(line) && !/^\s/.test(piece.text)) line += ' ';
      line += piece.text;
      prev = piece;
    }
    if (line.trim()) this.lines.push(line.trim());
    if (this.pieces.length && this.lastLineY === null) this.lastLineY = this.y;
    this.pieces = [];
  }

  endPage() {
    this.flush();
    this.lastLineY = null;
    this.gap = 0;
  }
}

type TextState = { ctm: Matrix; font: Font | null; size: number; charSpace: number; wordSpace: number; scale: number; leading: number; rise: number };

function runContent(doc: PdfDocument, content: string, resources: Dict | null, writer: PageWriter, fonts: Map<string, Font>, depth: number, base: Matrix) {
  const lexer = new Lexer(content);
  const args: Value[] = [];
  let state: TextState = { ctm: base, font: null, size: 12, charSpace: 0, wordSpace: 0, scale: 1, leading: 0, rise: 0 };
  const stack: TextState[] = [];
  let tm: Matrix = IDENTITY;
  let tlm: Matrix = IDENTITY;
  const fontDict = doc.dict(resources?.d.Font);
  const xobjects = doc.dict(resources?.d.XObject);

  const fontFor = (name: string) => {
    const ref = fontDict?.d[name];
    const key = isRef(ref) ? `#${ref.r}` : `${depth}:${name}`;
    let font = fonts.get(key);
    if (!font) {
      font = loadFont(doc, ref);
      fonts.set(key, font);
    }
    return font;
  };

  const show = (raw: string) => {
    const font = state.font ?? fontFor('');
    const trm = multiply([state.size * state.scale, 0, 0, state.size, 0, state.rise], multiply(tm, state.ctm));
    const x = trm[4];
    const y = trm[5];
    const size = Math.hypot(trm[2], trm[3]) || state.size;
    let text = '';
    let advance = 0;
    for (let i = 0; i < raw.length; i += font.bytes) {
      const code = font.bytes === 2 ? (raw.charCodeAt(i) << 8) | (raw.charCodeAt(i + 1) || 0) : raw.charCodeAt(i);
      text += font.text(code);
      advance += ((font.width(code) / 1000) * state.size + state.charSpace + (font.bytes === 1 && code === 32 ? state.wordSpace : 0)) * state.scale;
    }
    tm = [tm[0], tm[1], tm[2], tm[3], tm[4] + advance * tm[0], tm[5] + advance * tm[1]];
    const end = multiply(tm, state.ctm)[4];
    // Control characters are leftovers of fonts this app can't map.
    writer.write(text.replace(/[\u0000-\u0008\u000b-\u001f]/g, ''), x, y, end, size);
  };

  const nextLine = (tx: number, ty: number) => {
    tlm = multiply([1, 0, 0, 1, tx, ty], tlm);
    tm = tlm;
  };

  for (;;) {
    const token = lexer.read();
    if (token === undefined) break;
    if (!isOp(token)) {
      args.push(token);
      continue;
    }
    const n = (i: number) => num(args[i], 0);
    switch (token.op) {
      case 'BT':
        tm = IDENTITY;
        tlm = IDENTITY;
        break;
      case 'Tf': {
        const name = args[0];
        state = { ...state, font: isName(name) ? fontFor(name.n) : state.font, size: n(1) || state.size };
        break;
      }
      case 'Tc':
        state = { ...state, charSpace: n(0) };
        break;
      case 'Tw':
        state = { ...state, wordSpace: n(0) };
        break;
      case 'Tz':
        state = { ...state, scale: n(0) / 100 };
        break;
      case 'TL':
        state = { ...state, leading: n(0) };
        break;
      case 'Ts':
        state = { ...state, rise: n(0) };
        break;
      case 'Td':
        nextLine(n(0), n(1));
        break;
      case 'TD':
        state = { ...state, leading: -n(1) };
        nextLine(n(0), n(1));
        break;
      case 'Tm':
        tlm = [n(0), n(1), n(2), n(3), n(4), n(5)];
        tm = tlm;
        break;
      case 'T*':
        nextLine(0, -state.leading);
        break;
      case 'Tj':
        if (isStr(args[0])) show(args[0].s);
        break;
      case "'":
        nextLine(0, -state.leading);
        if (isStr(args[0])) show(args[0].s);
        break;
      case '"':
        state = { ...state, wordSpace: n(0), charSpace: n(1) };
        nextLine(0, -state.leading);
        if (isStr(args[2])) show(args[2].s);
        break;
      case 'TJ': {
        const list = args[0];
        if (Array.isArray(list)) {
          for (const item of list) {
            if (isStr(item)) show(item.s);
            else if (typeof item === 'number') {
              const move = (-item / 1000) * state.size * state.scale;
              tm = [tm[0], tm[1], tm[2], tm[3], tm[4] + move * tm[0], tm[5] + move * tm[1]];
            }
          }
        }
        break;
      }
      case 'cm':
        state = { ...state, ctm: multiply([n(0), n(1), n(2), n(3), n(4), n(5)], state.ctm) };
        break;
      case 'q':
        stack.push(state);
        break;
      case 'Q':
        state = stack.pop() ?? state;
        break;
      case 'Do': {
        const name = args[0];
        const ref = isName(name) ? xobjects?.d[name.n] : undefined;
        const form = isRef(ref) ? doc.dict(ref) : null;
        if (form && isRef(ref) && depth < 4 && isName(form.d.Subtype) && form.d.Subtype.n === 'Form') {
          const matrix = doc.resolve(form.d.Matrix);
          const m: Matrix = Array.isArray(matrix) && matrix.length === 6 ? (matrix.map((v) => num(v, 0)) as Matrix) : IDENTITY;
          const data = doc.stream(ref.r);
          if (data) runContent(doc, latin1(data), doc.dict(form.d.Resources) ?? resources, writer, fonts, depth + 1, multiply(m, state.ctm));
        }
        break;
      }
      case 'BI':
        lexer.skipInlineImage();
        break;
    }
    args.length = 0;
  }
}

export type PdfResult =
  | { kind: 'text'; text: string; pages: number; cut?: boolean }
  /** Pages are pictures with little or no text: AI can read them. */
  | { kind: 'scanned'; pages: number }
  /** Locked with a password, or encrypted. */
  | { kind: 'locked'; pages: number }
  | { kind: 'broken' };

/** Text that's mostly letters, digits and punctuation, not leftovers of an unreadable font. */
function readable(text: string) {
  const visible = text.replace(/\s+/g, '');
  if (!visible.length) return 0;
  const good = visible.match(/[\p{L}\p{N}\p{P}\p{S}]/gu)?.length ?? 0;
  const odd = visible.match(/[-�]/g)?.length ?? 0;
  return (good - odd) / visible.length;
}

/** Reads a PDF's text. Yields to the app between pages, and reports progress. */
export async function extractPdf(bytes: Uint8Array, onProgress?: (done: number, total: number) => void): Promise<PdfResult> {
  let doc: PdfDocument;
  try {
    doc = new PdfDocument(bytes);
  } catch {
    return { kind: 'broken' };
  }
  const pages = doc.pages();
  if (!pages.length) return { kind: 'broken' };
  if (doc.encrypted) return { kind: 'locked', pages: pages.length };
  const writer = new PageWriter();
  const fonts = new Map<string, Font>();
  const out: string[] = [];
  let length = 0;
  let cut = false;
  for (let i = 0; i < pages.length; i++) {
    const { page, resources } = pages[i];
    try {
      runContent(doc, doc.streamOf(page.d.Contents), resources, writer, fonts, 0, IDENTITY);
    } catch {
      // A page this app can't read is left out; the rest still count.
    }
    writer.endPage();
    const text = writer.lines.join('\n');
    writer.lines = [];
    if (text) {
      out.push(text);
      length += text.length;
    }
    if (length > MAX_SOURCE_TEXT) {
      cut = true;
      break;
    }
    if (i % 4 === 3) {
      onProgress?.(i + 1, pages.length);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  const text = cleanText(out.join('\n\n')).slice(0, MAX_SOURCE_TEXT);
  const letters = text.replace(/\s+/g, '').length;
  if (letters < Math.max(40, pages.length * 25) || readable(text) < 0.75) return { kind: 'scanned', pages: pages.length };
  return { kind: 'text', text, pages: pages.length, ...(cut ? { cut } : null) };
}
