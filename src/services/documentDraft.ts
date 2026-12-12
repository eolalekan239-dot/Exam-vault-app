/**
 * A document written section by section (a concept note, a thesis chapter, a grant concept note):
 * its sections, the saved draft, and helpers to count words and turn the draft into plain text.
 * The screens edit it with the DocumentBuilder; this file has no React in it, so other tools
 * (defence practice, the AI) can read a draft too.
 */

export type BuilderSection = {
  id: string;
  heading: string;
  /** What to write under the heading. */
  guide: string;
  /** About how many words the section should have. */
  words?: number;
};

export type BuilderDraft = { title: string; values: Record<string, string>; updatedAt: number };

export const EMPTY_DRAFT: BuilderDraft = { title: '', values: {}, updatedAt: 0 };

export function wordCount(text: string | undefined) {
  return text ? text.trim().split(/\s+/).filter(Boolean).length : 0;
}

/** The whole document as plain text: the title, then each section under its heading. */
export function draftText(title: string, sections: BuilderSection[], values: Record<string, string>) {
  const body = sections
    .filter((s) => values[s.id]?.trim())
    .map((s) => `${s.heading.toUpperCase()}\n\n${values[s.id].trim()}`)
    .join('\n\n');
  return [title.trim(), body].filter(Boolean).join('\n\n');
}

/** Reads a saved draft back, dropping anything that isn't text. */
export function readDraft(raw: unknown): BuilderDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<BuilderDraft>;
  const values: Record<string, string> = {};
  if (value.values && typeof value.values === 'object') {
    for (const [key, text] of Object.entries(value.values)) if (typeof text === 'string') values[key] = text;
  }
  return { title: typeof value.title === 'string' ? value.title : '', values, updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : 0 };
}

/** Lowercase words joined by hyphens, for section ids that survive a template being reordered. */
export function slug(text: string) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Text cut to a length, marked where it was cut. */
export function clip(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max)}\n[…the rest is left out]` : text;
}
