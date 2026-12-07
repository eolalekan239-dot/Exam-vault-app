/**
 * Reference-list entries and in-text citations in APA (7th edition) and Harvard (the
 * "Cite Them Right" form most Nigerian departments use). Italic parts are marked so the app
 * can show them in italics; copying gives plain text.
 */

export type SourceKind = 'journal' | 'book' | 'web';
export type CitationStyle = 'apa' | 'harvard';

export type CitationInput = {
  kind: SourceKind;
  /** "Adebayo, T. O.; Okafor, C." or "Tolu Adebayo and Chidi Okafor" or an organisation. */
  authors: string;
  year: string;
  title: string;
  /** Journal name, or the website's name. */
  container?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  publisher?: string;
  place?: string;
  edition?: string;
  url?: string;
  doi?: string;
  /** When a web page was read, YYYY-MM-DD. */
  accessed?: string;
};

export type Segment = { text: string; italic?: boolean };

type Author = { surname: string; initials: string[]; organisation?: boolean };

const ORGANISATION = /\b(university|organi[sz]ation|ministry|commission|board|institute|agency|bank|council|association|federal|national|world|united|centre|center|department|office|society|limited|ltd|plc|press)\b/i;

function initialsOf(given: string) {
  return given
    .replace(/\./g, ' ')
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((part) => `${part[0].toUpperCase()}.`);
}

export function parseAuthors(text: string): Author[] {
  return text
    .split(/\s*(?:;|&|\band\b|\n)\s*/i)
    .map((part) => part.trim().replace(/,$/, ''))
    .filter(Boolean)
    .map((part): Author => {
      if (part.includes(',')) {
        const [surname, ...rest] = part.split(',');
        return { surname: surname.trim(), initials: initialsOf(rest.join(' ')) };
      }
      const words = part.split(/\s+/);
      if (words.length === 1 || ORGANISATION.test(part) || words.length > 4) return { surname: part, initials: [], organisation: words.length > 1 };
      return { surname: words[words.length - 1], initials: initialsOf(words.slice(0, -1).join(' ')) };
    });
}

const apaName = (a: Author) => (a.initials.length ? `${a.surname}, ${a.initials.join(' ')}` : a.surname);
const harvardName = (a: Author) => (a.initials.length ? `${a.surname}, ${a.initials.join('')}` : a.surname);

function apaAuthors(list: Author[]) {
  const names = list.map(apaName);
  if (names.length <= 1) return names.join('');
  if (names.length === 2) return `${names[0]}, & ${names[1]}`;
  if (names.length > 20) return `${names.slice(0, 19).join(', ')}, . . . ${names[names.length - 1]}`;
  return `${names.slice(0, -1).join(', ')}, & ${names[names.length - 1]}`;
}

function harvardAuthors(list: Author[]) {
  const names = list.map(harvardName);
  if (names.length <= 1) return names.join('');
  if (names.length >= 4) return `${names[0]} et al.`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

const clean = (text?: string) => (text ?? '').trim().replace(/\s+/g, ' ');
/** A title or name without the full stop at its end (one is added where the style wants it). */
const bare = (text?: string) => clean(text).replace(/[.\s]+$/, '');
const dash = (pages: string) => pages.replace(/\s*[-–—]+\s*/g, '–');
const yearOf = (input: CitationInput) => clean(input.year) || 'n.d.';
/** "Lagos", "Oxford University Press": an author whose name ends the sentence needs no extra stop. */
const stop = (text: string) => (/[.?!]$/.test(text) ? text : `${text}.`);

function ordinal(edition: string) {
  const n = parseInt(edition, 10);
  if (!n) return clean(edition);
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2025-01-12" → "12 January 2025" */
export function longDate(value?: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean(value));
  if (!match) return clean(value);
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}`;
}

function doiLink(doi?: string) {
  const d = clean(doi).replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
  return d ? `https://doi.org/${d}` : '';
}

export function formatReference(style: CitationStyle, input: CitationInput): Segment[] {
  const authors = parseAuthors(input.authors);
  const title = bare(input.title) || 'Untitled';
  const container = bare(input.container);
  const link = doiLink(input.doi) || clean(input.url);
  const out: Segment[] = [];
  const add = (text: string, italic = false) => {
    if (text) out.push({ text, italic });
  };

  if (style === 'apa') {
    const who = apaAuthors(authors);
    // With no author, the title moves to the front.
    if (who) add(`${stop(who)} (${yearOf(input)}). `);
    if (input.kind === 'journal') {
      add(who ? `${title}. ` : `${title}. (${yearOf(input)}). `);
      if (container) {
        add(container, true);
        if (clean(input.volume)) {
          add(', ');
          add(clean(input.volume), true);
        }
        if (clean(input.issue)) add(`(${clean(input.issue)})`);
        if (clean(input.pages)) add(`, ${dash(clean(input.pages))}`);
        add('.');
      }
    } else if (input.kind === 'book') {
      add(title, true);
      if (clean(input.edition)) add(` (${ordinal(input.edition!)} ed.)`);
      add(who ? '. ' : `. (${yearOf(input)}). `);
      if (bare(input.publisher)) add(`${bare(input.publisher)}.`);
    } else {
      add(title, true);
      add(who ? '. ' : `. (${yearOf(input)}). `);
      if (container && container !== who.replace(/\.$/, '')) add(`${container}.`);
    }
    if (link) add(` ${link}`);
    return trimSegments(out);
  }

  // Harvard
  const who = harvardAuthors(authors);
  add(`${who || title} (${yearOf(input)}) `);
  if (input.kind === 'journal') {
    if (who) add(`'${title}', `);
    add(container || 'Journal', true);
    const volume = clean(input.volume);
    if (volume) add(`, ${volume}${clean(input.issue) ? `(${clean(input.issue)})` : ''}`);
    const pages = dash(clean(input.pages));
    if (pages) add(`, ${pages.includes('–') ? 'pp.' : 'p.'} ${pages}`);
    add('.');
    if (link) add(` Available at: ${link}${input.doi || !clean(input.accessed) ? '' : ` (Accessed: ${longDate(input.accessed)})`}.`);
  } else if (input.kind === 'book') {
    if (who) add(title, true);
    add('. ');
    if (clean(input.edition)) add(`${ordinal(input.edition!)} edn. `);
    const place = bare(input.place);
    const publisher = bare(input.publisher);
    if (place || publisher) add(`${[place, publisher].filter(Boolean).join(': ')}.`);
    if (link) add(` Available at: ${link}.`);
  } else {
    if (who) add(title, true);
    add('.');
    if (link) add(` Available at: ${link}${clean(input.accessed) ? ` (Accessed: ${longDate(input.accessed)})` : ''}.`);
  }
  return trimSegments(out);
}

function trimSegments(segments: Segment[]) {
  const out = segments.filter((s) => s.text);
  if (out.length) out[out.length - 1] = { ...out[out.length - 1], text: out[out.length - 1].text.trimEnd() };
  return out;
}

/** The citation inside the text: (Adebayo & Okafor, 2021), (Adebayo et al., 2021). */
export function inTextCitation(style: CitationStyle, input: CitationInput) {
  const authors = parseAuthors(input.authors);
  const year = yearOf(input);
  const names = authors.map((a) => a.surname);
  let who: string;
  if (!names.length) who = bare(input.title) || 'Untitled';
  else if (names.length === 1) who = names[0];
  else if (names.length === 2) who = `${names[0]} ${style === 'apa' ? '&' : 'and'} ${names[1]}`;
  else if (style === 'harvard' && names.length === 3) who = `${names[0]}, ${names[1]} and ${names[2]}`;
  else who = `${names[0]} et al.`;
  return `(${who}, ${year})`;
}

export function plainText(segments: Segment[]) {
  return segments.map((s) => s.text).join('');
}
