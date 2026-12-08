import type { AiLink, AiScreen } from '@/services/ai/types';
import { starterPack } from '@/services/questionBank';
import type { AppData } from '@/store/types';
import { Website } from '@/utils/website';

export type LinkTarget =
  | { kind: 'route'; pathname: string; params?: Record<string, string> }
  | { kind: 'web'; url: string; title: string }
  | { kind: 'missing'; reason: string };

const ROUTES: Partial<Record<AiScreen, string>> = {
  home: '/',
  past_questions: '/questions',
  school_hub: '/school-hub',
  vault: '/vault',
  feed: '/feed',
  cbt: '/cbt',
  question_packs: '/cbt/packs',
  notes: '/notes',
  calendar: '/calendar',
  timetable: '/timetable',
  cgpa: '/cgpa',
  reading: '/reading',
  campus: '/campus',
  storefront: '/storefront',
  pg: '/pg',
  settings: '/settings',
  notebook: '/notebook',
  ai_settings: '/ai-settings',
};

/** Where a button from ExamVault AI goes, checked against what's on the phone now. */
export function linkTarget(link: AiLink, data: AppData): LinkTarget {
  const id = link.id ?? '';
  switch (link.screen) {
    case 'website_past_papers':
      return { kind: 'web', url: Website.pastQuestions, title: 'Past questions' };
    case 'website_plans':
      return { kind: 'web', url: Website.plans, title: 'ExamVault plans' };
    case 'practice_pack': {
      const pack = [starterPack().meta, ...data.packs].find((p) => p.id === id);
      if (!pack) return { kind: 'missing', reason: "That question pack isn't on this phone any more." };
      return { kind: 'route', pathname: '/cbt/exam', params: { mode: 'practice', pack: pack.id, subjects: pack.subjects.join(','), count: '40' } };
    }
    case 'note':
      return data.notes.some((n) => n.id === id)
        ? { kind: 'route', pathname: '/notes/[id]', params: { id } }
        : { kind: 'missing', reason: "That note isn't on this phone any more." };
    case 'notebook_source':
      return data.notebook.sources.some((s) => s.id === id)
        ? { kind: 'route', pathname: '/notebook/source/[id]', params: { id } }
        : { kind: 'missing', reason: "That source isn't in your Study Notebook any more." };
    case 'notebook_output':
      return data.notebook.outputs.some((o) => o.id === id)
        ? { kind: 'route', pathname: '/notebook/output/[id]', params: { id } }
        : { kind: 'missing', reason: "That write-up isn't in your Study Notebook any more." };
    case 'storefront_page':
      return data.storefront.some((i) => i.id === id)
        ? { kind: 'route', pathname: '/storefront/[id]', params: { id } }
        : { kind: 'missing', reason: "That page isn't in your storefront any more." };
    case 'news_article': {
      const school = data.activeSchoolId ?? data.profile.schoolId;
      return school && id ? { kind: 'route', pathname: '/article', params: { school, id } } : { kind: 'missing', reason: 'Pick your school first.' };
    }
    case 'course':
      return id ? { kind: 'route', pathname: '/course/[id]', params: { id } } : { kind: 'missing', reason: 'That course is not in the catalogue.' };
    default: {
      const pathname = ROUTES[link.screen];
      return pathname ? { kind: 'route', pathname } : { kind: 'missing', reason: "That screen isn't in this version of the app." };
    }
  }
}
