/**
 * Pinned posts from SchoolVault itself, built from real catalog content
 * (today's question, free courses, key points), so the feed is useful from day one.
 */
import { FREE_COURSES, getTrack, questionOfTheDay, COURSES } from '@/data/catalog';
import type { PostKind } from '@/store/types';
import { CODE_PRICE_NAIRA, CODE_USES, SHOW_PARTNER_WEBSITE, Website } from '@/utils/website';

export type FeedPost = {
  id: string;
  pageId: string;
  pageName: string;
  verified: boolean;
  kind: PostKind;
  text: string;
  link?: string;
  courseId?: string;
  createdAt?: number;
  pinned?: boolean;
  own?: boolean;
};

export const OFFICIAL_PAGE = { id: 'examvault', name: 'SchoolVault' };

function dayIndex(date: Date) {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
}

export function officialPosts(track?: string, date = new Date()): FeedPost[] {
  const { course, item } = questionOfTheDay(date, track);
  const day = dayIndex(date);
  const free = FREE_COURSES.filter((c) => !track || c.track === track);
  const freePool = free.length ? free : FREE_COURSES;
  const freePick = freePool.length ? freePool[day % freePool.length] : undefined;
  const withPoints = COURSES.filter((c) => c.topics > 0 && (!track || c.track === track));
  const pointsPool = withPoints.length ? withPoints : COURSES.filter((c) => c.topics > 0);
  const pointsPick = pointsPool.length ? pointsPool[day % pointsPool.length] : undefined;

  const posts: FeedPost[] = [
    {
      id: `official-qotd-${day}`,
      pageId: OFFICIAL_PAGE.id,
      pageName: OFFICIAL_PAGE.name,
      verified: true,
      kind: 'lesson',
      text: `Question of the day (${course.code}): ${item.q}\n\nAnswer it on Home → Questions.`,
      courseId: course.id,
      pinned: true,
    },
  ];
  // The website's price and its free papers are left out of store builds (utils/website.ts).
  if (SHOW_PARTNER_WEBSITE) {
    posts.push({
      id: 'official-unlock',
      pageId: OFFICIAL_PAGE.id,
      pageName: OFFICIAL_PAGE.name,
      verified: true,
      kind: 'announcement',
      text: `₦${CODE_PRICE_NAIRA} opens ${CODE_USES} papers, marking schemes included. Pay with OPay, card or transfer, or redeem a code from a vendor.`,
      link: Website.plans,
      pinned: true,
    });
  }
  if (freePick && SHOW_PARTNER_WEBSITE) {
    posts.push({
      id: `official-free-${freePick.id}`,
      pageId: OFFICIAL_PAGE.id,
      pageName: OFFICIAL_PAGE.name,
      verified: true,
      kind: 'material',
      text: `${freePick.code} ${freePick.title} is free in full on SchoolVault (${getTrack(freePick.track)?.short}). Every paper and marking scheme, no code needed.`,
      courseId: freePick.id,
      pinned: true,
    });
  }
  if (pointsPick) {
    posts.push({
      id: `official-points-${pointsPick.id}`,
      pageId: OFFICIAL_PAGE.id,
      pageName: OFFICIAL_PAGE.name,
      verified: true,
      kind: 'update',
      text: `Revising ${pointsPick.code}? Its ${pointsPick.topics} key-point topics are free to read: open the course and tap Syllabus.`,
      courseId: pointsPick.id,
      pinned: true,
    });
  }
  return posts;
}
