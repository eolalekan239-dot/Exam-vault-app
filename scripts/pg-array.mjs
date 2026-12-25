/**
 * Postgres arrays as JS lists, whichever way a query answer carries them.
 *
 * psql with json_agg gives a JSON list. The Supabase Management API's database/query endpoint
 * sends some array types as Postgres text instead: a name[] (pg_policy roles, for one) arrives as
 * "{authenticated}" or "{anon,authenticated}". A NULL array arrives as null. Reading such an
 * answer with list methods (.some, .join) throws, so supabase-migrations.mjs reads every array
 * through pgArray().
 */

/** A lower bound other than 1 comes first in Postgres's text: [0:1]={a,b}. */
const BOUNDS = /^\[[^\]=]*\](?:\[[^\]=]*\])*=/;

/**
 * Reads Postgres's text form of an array: {a,b}, {"with space","with \"quote\""}, {NULL}, {}
 * or [0:1]={a,b}. Nested levels ({{a,b},{c}}) are read as one flat list. NULL items are null;
 * a quoted "NULL" is the text NULL. Returns null when the text isn't an array.
 */
export function parsePgArrayText(text) {
  let s = String(text).trim();
  const bounds = BOUNDS.exec(s);
  if (bounds) s = s.slice(bounds[0].length).trim();
  if (!s.startsWith('{') || !s.endsWith('}')) return null;
  const items = [];
  let item = '';
  let started = false; // the current item has begun
  let quoted = false; // ...and was written in double quotes
  let inQuotes = false;
  const finish = () => {
    if (started) {
      const bare = item.trim();
      items.push(quoted ? item : /^null$/i.test(bare) ? null : bare);
    }
    item = '';
    started = false;
    quoted = false;
  };
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '\\' && i + 1 < s.length) {
        i += 1;
        item += s[i];
      } else if (ch === '"') inQuotes = false;
      else item += ch;
    } else if (ch === '"') {
      inQuotes = true;
      quoted = true;
      started = true;
    } else if (ch === ',' || ch === '}') finish();
    else if (ch !== '{' && (started || !/\s/.test(ch))) {
      item += ch;
      started = true;
    }
  }
  return items;
}

/**
 * Any form of a Postgres array as a list of strings: a list (JSON), Postgres array text, the
 * text of a JSON list, one bare value, or null/undefined (an empty list). NULL items stay null.
 */
export function pgArray(value) {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return value.flat(Infinity).map((v) => (v === null || v === undefined ? null : String(v)));
  if (typeof value === 'string') {
    const text = value.trim();
    if (text === '') return [];
    if (text.startsWith('[') && !BOUNDS.test(text)) {
      try {
        const list = JSON.parse(text);
        if (Array.isArray(list)) return pgArray(list);
      } catch {
        // Not JSON: read it as Postgres text below.
      }
    }
    return parsePgArrayText(text) ?? [text];
  }
  return [String(value)];
}
