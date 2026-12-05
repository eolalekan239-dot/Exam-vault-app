import type { IconName } from '@/components/icon';
import type { PageKind, PostKind } from '@/store/types';

export const PAGE_KINDS: { kind: PageKind; label: string; icon: IconName; hint: string; example: string }[] = [
  {
    kind: 'lecturer',
    label: 'Lecturer',
    icon: 'person',
    hint: 'Updates, lessons and online classes for your students',
    example: 'e.g. Dr. Adeyemi, Physics',
  },
  {
    kind: 'course',
    label: 'Course',
    icon: 'syllabus',
    hint: 'One course: materials, past questions and class links',
    example: 'e.g. PHY 101 General Physics I',
  },
  {
    kind: 'student',
    label: 'Class',
    icon: 'people',
    hint: 'Your class or study group: reminders and shared notes',
    example: 'e.g. 200L Microbiology class',
  },
];

export const PAGE_KIND_LABEL: Record<PageKind, string> = {
  lecturer: 'Lecturer page',
  course: 'Course page',
  student: 'Class page',
};

export const POST_KINDS: { kind: PostKind; label: string; icon: IconName }[] = [
  { kind: 'update', label: 'Update', icon: 'news' },
  { kind: 'announcement', label: 'Announcement', icon: 'megaphone' },
  { kind: 'lesson', label: 'Lesson', icon: 'lightbulb' },
  { kind: 'class', label: 'Online class', icon: 'video' },
  { kind: 'material', label: 'Material', icon: 'attachment' },
];

export const POST_KIND_LABEL: Record<PostKind, string> = {
  update: 'Update',
  announcement: 'Announcement',
  lesson: 'Lesson',
  class: 'Online class',
  material: 'Material',
};
