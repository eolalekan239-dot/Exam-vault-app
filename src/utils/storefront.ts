/**
 * The course storefront: course pages, lecture notes, study guides and question packs that
 * lecturers and students publish for each other. They travel as small files (WhatsApp, Telegram,
 * Bluetooth, email) and are read here, offline.
 */
import type { IconName } from '@/components/icon';
import type { Role, StoreItem, StoreKind } from '@/store/types';

export const STORE_KINDS: { value: StoreKind; label: string; one: string; icon: IconName; hint: string }[] = [
  { value: 'course', label: 'Course pages', one: 'Course page', icon: 'syllabus', hint: 'What the course covers, the reading list, how it is assessed and who to contact.' },
  { value: 'notes', label: 'Lecture notes', one: 'Lecture notes', icon: 'note', hint: 'Notes from a lecture or on a topic, in your own words.' },
  { value: 'guide', label: 'Study guides', one: 'Study guide', icon: 'lightbulb', hint: 'How to prepare: the key topics, likely questions and tips.' },
  { value: 'pack', label: 'Question packs', one: 'Question pack', icon: 'quiz', hint: 'One of your question packs, with answers, for others to practise.' },
];

const KIND_BY_VALUE = new Map(STORE_KINDS.map((k) => [k.value, k]));

export function kindInfo(kind: StoreKind) {
  return KIND_BY_VALUE.get(kind) ?? STORE_KINDS[0];
}

export const MAX_TITLE = 100;
export const MAX_DESCRIPTION = 400;
export const MAX_BODY = 40_000;
export const MAX_AUTHOR = 60;

/** "phy101" → "PHY 101", "csc 201" → "CSC 201"; other text is just trimmed and capitalised. */
export function normalizeCourseCode(code: string) {
  const compact = code.replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 20);
  const match = compact.match(/^([A-Z]{2,5}) ?(\d{3,4}[A-Z]?)$/);
  return match ? `${match[1]} ${match[2]}` : compact;
}

/** Whether an item matches what was typed in the search box. */
export function matchesItem(item: StoreItem, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return `${item.title}\n${item.courseCode ?? ''}\n${item.description}\n${item.author}\n${kindInfo(item.kind).one}\n${item.body}`.toLowerCase().includes(q);
}

/** The item as plain text, for a note or the clipboard. */
export function itemText(item: Pick<StoreItem, 'title' | 'courseCode' | 'description' | 'body' | 'author' | 'authorRole' | 'kind'>) {
  const by = `${kindInfo(item.kind).one}${item.courseCode ? ` · ${item.courseCode}` : ''} · by ${item.author || 'a classmate'}${item.authorRole === 'lecturer' ? ' (lecturer)' : ''}`;
  return [by, item.description, item.body].filter((part) => part.trim()).join('\n\n');
}

/* ------------------------------------------------------------ reading */

export type Block = { type: 'h1' | 'h2' | 'bullet' | 'number' | 'p'; text: string; n?: number };

/**
 * The page's text as blocks to lay out: "# Heading", "## Smaller heading", "- point" or
 * "* point", "1. step", and paragraphs (lines that run on are joined; a blank line ends one).
 * `joiner` joins a paragraph's lines: a space for pages, a line break for chat answers.
 */
export function bodyBlocks(body: string, joiner = ' '): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: 'p', text: paragraph.join(joiner) });
    paragraph = [];
  };
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    let match: RegExpMatchArray | null;
    if (!line) flush();
    else if ((match = line.match(/^#\s+(.+)/))) {
      flush();
      blocks.push({ type: 'h1', text: match[1] });
    } else if ((match = line.match(/^#{2,6}\s+(.+)/))) {
      flush();
      blocks.push({ type: 'h2', text: match[1] });
    } else if ((match = line.match(/^[-*•]\s+(.+)/))) {
      flush();
      blocks.push({ type: 'bullet', text: match[1] });
    } else if ((match = line.match(/^(\d{1,3})[.)]\s+(.+)/))) {
      flush();
      blocks.push({ type: 'number', n: Number(match[1]), text: match[2] });
    } else paragraph.push(line);
  }
  flush();
  return blocks;
}

/* ------------------------------------------------------------ sharing */

export const STORE_FORMAT = 'examvault-share/1';

/** What a shared file carries: the item without this phone's id or import mark. */
export type SharedItem = Pick<StoreItem, 'kind' | 'title' | 'courseCode' | 'description' | 'body' | 'author' | 'authorRole' | 'schoolId' | 'createdAt'>;

/** The file sent to classmates. A question pack carries its questions, in the question-pack format. */
export function storeFile(item: StoreItem, questions?: unknown[]) {
  const shared: SharedItem = {
    kind: item.kind,
    title: item.title,
    ...(item.courseCode ? { courseCode: item.courseCode } : null),
    description: item.description,
    body: item.body,
    author: item.author,
    authorRole: item.authorRole,
    ...(item.schoolId ? { schoolId: item.schoolId } : null),
    createdAt: item.createdAt,
  };
  return { format: STORE_FORMAT, item: shared, ...(questions ? { pack: { title: item.title, questions } } : null) };
}

const clean = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const oneLine = (value: unknown, max: number) => clean(value, max * 2).replace(/\s+/g, ' ').slice(0, max);

/**
 * Reads a shared storefront file. `createdAt` falls back to `now` when the file has none. The
 * questions of a pack are read separately, with the question bank's own checks.
 */
export function parseStoreFile(text: string, now: number): { item?: SharedItem; error?: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { error: "That file isn't an SchoolVault page." };
  }
  const file = json as { format?: unknown; item?: unknown; pack?: unknown } | null;
  if (!file || typeof file !== 'object') return { error: "That file isn't an SchoolVault page." };
  if (file.format === 'examvault-pack/1') return { error: 'That is a question pack: add it in CBT practice, under Question packs.' };
  if (file.format !== STORE_FORMAT || !file.item || typeof file.item !== 'object') return { error: "That file isn't an SchoolVault page." };
  const raw = file.item as Record<string, unknown>;
  const kind = KIND_BY_VALUE.has(raw.kind as StoreKind) ? (raw.kind as StoreKind) : null;
  const title = oneLine(raw.title, MAX_TITLE);
  if (!kind || !title) return { error: 'That page is missing its title or kind.' };
  if (kind === 'pack' && !(file.pack && typeof file.pack === 'object' && Array.isArray((file.pack as { questions?: unknown }).questions))) {
    return { error: 'That question pack has no questions in it.' };
  }
  const role: Role = raw.authorRole === 'lecturer' ? 'lecturer' : 'student';
  const courseCode = normalizeCourseCode(oneLine(raw.courseCode, 20));
  const schoolId = oneLine(raw.schoolId, 120);
  const createdAt = Number(raw.createdAt);
  return {
    item: {
      kind,
      title,
      ...(courseCode ? { courseCode } : null),
      description: clean(raw.description, MAX_DESCRIPTION),
      body: kind === 'pack' ? '' : clean(raw.body, MAX_BODY),
      author: oneLine(raw.author, MAX_AUTHOR) || 'A classmate',
      authorRole: role,
      ...(schoolId ? { schoolId } : null),
      createdAt: Number.isFinite(createdAt) && createdAt > 0 ? createdAt : now,
    },
  };
}
