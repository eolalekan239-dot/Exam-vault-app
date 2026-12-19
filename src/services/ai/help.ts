/**
 * The Help Center, for SchoolVault AI. The guides that match a student's question go with it in a
 * <help_center> block, so "how do I…" answers follow the app's own steps and button names, and
 * read_item / search reach every guide. The guides themselves live in data/helpCenterRegistry.ts.
 */
import { categoryLabel, roleLabel, type HelpArticle } from '@/data/helpCenterRegistry';
import { screenForRoute } from '@/services/ai/screens';
import { helpForQuestion } from '@/utils/helpSearch';

/** Where a guide's feature is, in the assistant's terms: an open_screen screen, or the side panel. */
export function helpScreen(article: HelpArticle): string | undefined {
  if (article.opensProfilePanel) return 'the profile side panel, which has no open_screen screen: the student taps the SCV shield at the top left';
  const screen = article.relatedScreenRoute ? screenForRoute(article.relatedScreenRoute) : undefined;
  return screen ? `open_screen ${screen}` : undefined;
}

/** A guide in full, as the assistant reads it. */
export function helpArticleText(article: HelpArticle) {
  const screen = helpScreen(article);
  return [
    `## ${article.title}`,
    `Guide id ${article.id} · ${roleLabel(article.role)} · ${categoryLabel(article.category)}`,
    article.summary,
    article.steps.map((step, i) => `${i + 1}. ${step}`).join('\n'),
    article.notes?.length ? `Notes:\n${article.notes.map((n) => `- ${n}`).join('\n')}` : '',
    screen ? `Its screen: ${screen}.` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * The <help_center> block for a question, or '' when no guide clearly answers it (most study
 * questions). It's the app's own text, so it goes in as is.
 */
export function helpBlockFor(question: string) {
  const hits = helpForQuestion(question);
  if (!hits.length) return '';
  return `<help_center>\nSchool Vault's own Help Center guides that match this question, best first:\n\n${hits.map((h) => helpArticleText(h.article)).join('\n\n')}\n</help_center>`;
}
