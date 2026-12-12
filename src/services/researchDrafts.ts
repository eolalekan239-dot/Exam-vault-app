/**
 * The postgraduate's saved research writing: the thesis (Chapters One to Five and the abstract)
 * and the concept note or proposal. The Thesis Studio and the concept note builder edit them;
 * defence practice reads them to know what the study is about.
 */
import { FRONT_MATTER, PROPOSAL, THESIS_CHAPTERS, type TemplateChapter } from '@/data/thesis';
import { CONCEPT_NOTE } from '@/data/workspaceTemplates';
import { clip, draftText, EMPTY_DRAFT, readDraft, slug, wordCount, type BuilderDraft, type BuilderSection } from '@/services/documentDraft';
import { savedStore } from '@/services/workspaceStore';
import { CITATION_STYLES, type CitationStyle } from '@/utils/citation';

export const STYLE_NAME: Record<CitationStyle, string> = { apa: 'APA 7th edition', harvard: 'Harvard (Cite Them Right)', ieee: 'IEEE' };

const styleOf = (value: unknown): CitationStyle => (CITATION_STYLES.some((s) => s.value === value) ? (value as CitationStyle) : 'apa');
const textOf = (value: unknown) => (typeof value === 'string' ? value : '');

// ── The thesis ────────────────────────────────────────────────────────────────────────────────

export const THESIS_DEGREES = [
  { value: 'pgd', label: 'PGD project' },
  { value: 'masters', label: 'Master’s dissertation' },
  { value: 'mphil', label: 'M.Phil. thesis' },
  { value: 'phd', label: 'Ph.D. thesis' },
] as const;

export type ThesisDegree = (typeof THESIS_DEGREES)[number]['value'];

/** The abstract is written last, from the chapters, so it has its own page in the studio. */
const ABSTRACT: TemplateChapter = {
  id: 'abstract',
  title: 'Abstract',
  summary: 'Written last: the whole study in one paragraph.',
  sections: [{ heading: 'Abstract', guide: FRONT_MATTER.find((s) => s.heading === 'Abstract')?.guide ?? 'One paragraph summing up the whole study.' }],
};

/** Chapters One to Five, then the abstract. */
export const THESIS_PARTS: TemplateChapter[] = [...THESIS_CHAPTERS, ABSTRACT];

/** A chapter's headings as builder sections, numbered the way chapters are (1.1, 1.2…). */
export function thesisSections(part: TemplateChapter): BuilderSection[] {
  const number = THESIS_CHAPTERS.indexOf(part) + 1;
  return part.sections.map((s, i) => ({
    id: `${part.id}.${slug(s.heading)}`,
    heading: number ? `${number}.${i + 1} ${s.heading}` : s.heading,
    guide: s.guide,
    words: part === ABSTRACT ? 300 : undefined,
  }));
}

export type Thesis = BuilderDraft & { degree: ThesisDegree; field: string; style: CitationStyle; part: string };

const THESIS_START: Thesis = { ...EMPTY_DRAFT, degree: 'masters', field: '', style: 'apa', part: 'ch1' };

function readThesis(raw: unknown): Thesis | null {
  const draft = readDraft(raw);
  if (!draft) return null;
  const value = raw as Partial<Thesis>;
  return {
    ...draft,
    degree: THESIS_DEGREES.some((d) => d.value === value.degree) ? (value.degree as ThesisDegree) : THESIS_START.degree,
    field: textOf(value.field),
    style: styleOf(value.style),
    part: THESIS_PARTS.some((p) => p.id === value.part) ? (value.part as string) : THESIS_START.part,
  };
}

export const thesisStore = savedStore<Thesis>('thesis', THESIS_START, readThesis);

/** One chapter (or the abstract) as text, without its title. */
export const thesisPartText = (thesis: BuilderDraft, part: TemplateChapter) => draftText('', thesisSections(part), thesis.values);

export const thesisWords = (thesis: BuilderDraft) =>
  THESIS_PARTS.reduce((sum, part) => sum + thesisSections(part).reduce((n, s) => n + wordCount(thesis.values[s.id]), 0), 0);

/** The whole thesis as plain text: the title, then each chapter that has anything in it. */
export function thesisText(thesis: Thesis) {
  return [
    thesis.title.trim().toUpperCase(),
    ...THESIS_PARTS.map((part) => {
      const body = thesisPartText(thesis, part);
      return body ? `${part.title.toUpperCase()}\n\n${body}` : '';
    }),
  ]
    .filter(Boolean)
    .join('\n\n\n');
}

/** The other chapters, shortened, so the AI keeps a chapter in line with the rest of the study. */
export function otherChapters(thesis: Thesis, except: TemplateChapter) {
  const parts = THESIS_PARTS.filter((p) => p !== except)
    .map((p) => {
      const text = thesisPartText(thesis, p);
      return text ? `## ${p.title}\n${clip(text, 2_400)}` : '';
    })
    .filter(Boolean)
    .join('\n\n');
  return clip(parts, 9_000);
}

// ── The concept note or proposal ──────────────────────────────────────────────────────────────

export const CONCEPT_KINDS = [
  { value: 'concept', label: '5-page concept note' },
  { value: 'proposal', label: 'Full proposal' },
] as const;

export type ConceptKind = (typeof CONCEPT_KINDS)[number]['value'];

export const CONCEPT_DEGREES = [
  { value: 'phd', label: 'Ph.D.' },
  { value: 'mphil', label: 'M.Phil.' },
  { value: 'masters', label: 'Master’s' },
] as const;

export type ConceptDegree = (typeof CONCEPT_DEGREES)[number]['value'];

/** The full proposal's headings (Introduction to Work Plan), then the references. */
export const PROPOSAL_SECTIONS: BuilderSection[] = [
  ...PROPOSAL.flatMap((chapter, i) =>
    chapter.sections.map((s, j) => ({ id: `proposal.${chapter.id}.${slug(s.heading)}`, heading: `${i + 1}.${j + 1} ${s.heading}`, guide: s.guide })),
  ),
  { id: 'proposal.references', heading: 'References', guide: 'Every work you cited, in your school’s referencing style. Use the citation helper to format them.' },
];

export const conceptSections = (kind: ConceptKind) => (kind === 'concept' ? CONCEPT_NOTE : PROPOSAL_SECTIONS);

export type Concept = BuilderDraft & { kind: ConceptKind; degree: ConceptDegree; field: string; style: CitationStyle };

const CONCEPT_START: Concept = { ...EMPTY_DRAFT, kind: 'concept', degree: 'phd', field: '', style: 'apa' };

function readConcept(raw: unknown): Concept | null {
  const draft = readDraft(raw);
  if (!draft) return null;
  const value = raw as Partial<Concept>;
  return {
    ...draft,
    kind: value.kind === 'proposal' ? 'proposal' : 'concept',
    degree: CONCEPT_DEGREES.some((d) => d.value === value.degree) ? (value.degree as ConceptDegree) : CONCEPT_START.degree,
    field: textOf(value.field),
    style: styleOf(value.style),
  };
}

export const conceptStore = savedStore<Concept>('concept-note', CONCEPT_START, readConcept);

/** Single-spaced 12-point pages, roughly: about 475 words to a page. */
export const pagesOf = (words: number) => Math.round((words / 475) * 10) / 10;

// ── What defence practice reads ───────────────────────────────────────────────────────────────

/** The parts of the thesis an examiner needs: the abstract, Chapter One, and the start of Three to Five. */
export function thesisBrief(thesis: Thesis) {
  const limits: Record<string, number> = { abstract: 2_000, ch1: 2_600, ch3: 1_500, ch4: 1_200, ch5: 1_200 };
  const parts = THESIS_PARTS.filter((p) => limits[p.id])
    .map((p) => {
      const text = thesisPartText(thesis, p);
      return text ? `${p.title}\n${clip(text, limits[p.id])}` : '';
    })
    .filter(Boolean);
  return clip(parts.join('\n\n'), 8_000);
}

export const conceptBrief = (concept: Concept) => clip(draftText('', conceptSections(concept.kind), concept.values), 8_000);
