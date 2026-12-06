import { SymbolView } from 'expo-symbols';
import type { ComponentProps } from 'react';

type SymbolName = ComponentProps<typeof SymbolView>['name'];

const s = (ios: string, android: string) => ({ ios, android, web: android }) as SymbolName;

/** App icons: SF Symbols on iOS, Material Symbols on Android and the web. */
export const ICONS = {
  home: s('house.fill', 'home'),
  questions: s('doc.text.fill', 'description'),
  vault: s('shield.lefthalf.filled', 'shield'),
  school: s('building.columns.fill', 'account_balance'),
  polytechnic: s('wrench.and.screwdriver.fill', 'construction'),
  college: s('graduationcap.fill', 'school'),
  feed: s('bubble.left.and.bubble.right.fill', 'forum'),
  bell: s('bell', 'notifications'),
  chevronRight: s('chevron.right', 'chevron_right'),
  chevronLeft: s('chevron.left', 'chevron_left'),
  chevronDown: s('chevron.down', 'expand_more'),
  search: s('magnifyingglass', 'search'),
  close: s('xmark', 'close'),
  back: s('chevron.backward', 'arrow_back'),
  forward: s('chevron.forward', 'arrow_forward'),
  refresh: s('arrow.clockwise', 'refresh'),
  share: s('square.and.arrow.up', 'share'),
  openExternal: s('safari', 'open_in_new'),
  lock: s('lock.fill', 'lock'),
  lockOpen: s('lock.open.fill', 'lock_open'),
  check: s('checkmark', 'check'),
  checkCircle: s('checkmark.circle.fill', 'check_circle'),
  wrong: s('xmark.circle.fill', 'cancel'),
  syllabus: s('book.closed.fill', 'menu_book'),
  paper: s('doc.text', 'article'),
  solutions: s('checkmark.seal.fill', 'verified'),
  quiz: s('questionmark.circle.fill', 'quiz'),
  bookmark: s('bookmark', 'bookmark'),
  bookmarkFill: s('bookmark.fill', 'bookmark_added'),
  calendar: s('calendar', 'calendar_month'),
  chart: s('chart.bar.fill', 'bar_chart'),
  plus: s('plus', 'add'),
  person: s('person.crop.circle.fill', 'account_circle'),
  settings: s('gearshape.fill', 'settings'),
  globe: s('globe', 'language'),
  login: s('person.badge.key.fill', 'login'),
  registration: s('list.bullet.clipboard.fill', 'app_registration'),
  results: s('chart.bar.doc.horizontal.fill', 'grade'),
  news: s('newspaper.fill', 'newspaper'),
  heart: s('heart', 'favorite_border'),
  heartFill: s('heart.fill', 'favorite'),
  link: s('link', 'link'),
  copy: s('doc.on.doc', 'content_copy'),
  trash: s('trash', 'delete'),
  people: s('person.2.fill', 'group'),
  megaphone: s('megaphone.fill', 'campaign'),
  video: s('video.fill', 'videocam'),
  attachment: s('paperclip', 'attach_file'),
  sparkles: s('sparkles', 'auto_awesome'),
  flame: s('flame.fill', 'local_fire_department'),
  lightbulb: s('lightbulb.fill', 'lightbulb'),
  info: s('info.circle', 'info'),
  dataSaver: s('leaf.fill', 'eco'),
  arrowRight: s('arrow.right', 'arrow_forward'),
  ticket: s('ticket.fill', 'confirmation_number'),
  key: s('key.fill', 'key'),
  verified: s('checkmark.seal.fill', 'verified'),
  edit: s('square.and.pencil', 'edit_square'),
  mail: s('envelope.fill', 'mail'),
  clock: s('clock.fill', 'schedule'),
  location: s('mappin.and.ellipse', 'location_on'),
  free: s('gift.fill', 'redeem'),
  trophy: s('trophy.fill', 'emoji_events'),
  retry: s('arrow.counterclockwise', 'replay'),
  filter: s('line.3.horizontal.decrease.circle', 'filter_list'),
  qr: s('qrcode', 'qr_code_2'),
} satisfies Record<string, SymbolName>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 22, color }: { name: IconName; size?: number; color: string }) {
  return <SymbolView name={ICONS[name]} size={size} tintColor={color} resizeMode="scaleAspectFit" />;
}
