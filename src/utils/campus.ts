/**
 * Campus map places: their categories, search, and the file classmates share them with.
 */
import type { IconName } from '@/components/icon';
import type { CampusCategory, CampusPin } from '@/store/types';
import { placeColor } from '@/theme/tokens';
import { distanceMeters, isValidPoint } from '@/utils/geo';

export const CAMPUS_CATEGORIES: { value: CampusCategory; label: string; one: string; icon: IconName; color: string }[] = [
  { value: 'faculty', label: 'Faculties', one: 'Faculty', icon: 'graduation', color: placeColor.faculty },
  { value: 'department', label: 'Departments', one: 'Department', icon: 'building', color: placeColor.department },
  { value: 'lecture_theatre', label: 'Lecture theatres', one: 'Lecture theatre', icon: 'lectureTheatre', color: placeColor.lecture_theatre },
  { value: 'exam', label: 'Exam/ICT', one: 'Exam hall or ICT centre', icon: 'computer', color: placeColor.exam },
  { value: 'library', label: 'Library', one: 'Library', icon: 'book', color: placeColor.library },
  { value: 'hostel', label: 'Hostels', one: 'Hostel', icon: 'hostel', color: placeColor.hostel },
  { value: 'admin', label: 'Admin', one: 'Admin office', icon: 'school', color: placeColor.admin },
  { value: 'gate', label: 'Gates', one: 'Gate', icon: 'gate', color: placeColor.gate },
  { value: 'medical', label: 'Medical', one: 'Medical centre', icon: 'medical', color: placeColor.medical },
  { value: 'bank_atm', label: 'Banks & ATMs', one: 'Bank or ATM', icon: 'bank', color: placeColor.bank_atm },
  { value: 'food', label: 'Food', one: 'Food', icon: 'food', color: placeColor.food },
  { value: 'security', label: 'Security', one: 'Security post', icon: 'security', color: placeColor.security },
  { value: 'parking', label: 'Parking', one: 'Parking', icon: 'parking', color: placeColor.parking },
  { value: 'other', label: 'Other', one: 'Other place', icon: 'pin', color: placeColor.other },
];

const BY_VALUE = new Map(CAMPUS_CATEGORIES.map((c) => [c.value, c]));

export function categoryInfo(category: CampusCategory) {
  return BY_VALUE.get(category) ?? CAMPUS_CATEGORIES[CAMPUS_CATEGORIES.length - 1];
}

/** Places most students need, to fill the form in one tap. */
export const COMMON_PLACES: { name: string; category: CampusCategory }[] = [
  { name: 'My faculty', category: 'faculty' },
  { name: 'My department', category: 'department' },
  { name: 'Exam hall', category: 'exam' },
  { name: 'CBT / ICT centre', category: 'exam' },
  { name: 'Main library', category: 'library' },
  { name: 'My hostel', category: 'hostel' },
  { name: 'Senate building', category: 'admin' },
  { name: 'Bursary', category: 'admin' },
  { name: 'Health centre', category: 'medical' },
  { name: 'Main gate', category: 'gate' },
  { name: 'Cafeteria', category: 'food' },
  { name: 'ATM', category: 'bank_atm' },
];

export const MAX_NAME = 80;
export const MAX_NOTE = 300;

/** Whether a place matches what the student typed in the search box. */
export function matchesPin(pin: CampusPin, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const info = categoryInfo(pin.category);
  return `${pin.name}\n${pin.note ?? ''}\n${info.label}\n${info.one}`.toLowerCase().includes(q);
}

/* ------------------------------------------------------------ sharing */

export const CAMPUS_FORMAT = 'examvault-campus/1';

export type CampusPlace = Omit<CampusPin, 'id'>;

export type CampusFile = { format: typeof CAMPUS_FORMAT; schoolId: string; school: string; places: CampusPlace[] };

/** The file a student sends classmates so they get the same places. */
export function campusFile(schoolId: string, school: string, pins: CampusPin[]): CampusFile {
  return {
    format: CAMPUS_FORMAT,
    schoolId,
    school,
    places: pins.map(({ name, category, lat, lon, note }) => ({ name, category, lat, lon, ...(note ? { note } : null) })),
  };
}

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** A place from a shared file, or null when it isn't usable. */
export function readPlace(raw: unknown): CampusPlace | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const name = text(value.name, MAX_NAME);
  const point = { lat: Number(value.lat), lon: Number(value.lon) };
  if (!name || !isValidPoint(point)) return null;
  const category = BY_VALUE.has(value.category as CampusCategory) ? (value.category as CampusCategory) : 'other';
  const note = text(value.note, MAX_NOTE);
  return { name, category, lat: point.lat, lon: point.lon, ...(note ? { note } : null) };
}

export type ParsedCampusFile = { schoolId?: string; school?: string; places: CampusPlace[]; skipped: number; error?: string };

/** Reads a shared campus file. Anything that isn't one comes back with an error to show. */
export function parseCampusFile(source: string): ParsedCampusFile {
  let json: unknown;
  try {
    json = JSON.parse(source);
  } catch {
    return { places: [], skipped: 0, error: "That file isn't a campus map." };
  }
  const file = json as Partial<Record<keyof CampusFile, unknown>> | null;
  if (!file || typeof file !== 'object' || file.format !== CAMPUS_FORMAT || !Array.isArray(file.places)) {
    return { places: [], skipped: 0, error: "That file isn't an SchoolVault campus map." };
  }
  const places = file.places.map(readPlace).filter((p): p is CampusPlace => !!p);
  return {
    schoolId: typeof file.schoolId === 'string' ? file.schoolId : undefined,
    school: typeof file.school === 'string' ? text(file.school, 120) : undefined,
    places,
    skipped: file.places.length - places.length,
    error: places.length ? undefined : 'That campus map has no places in it.',
  };
}

/** The places that aren't on the map yet: a place with the same name within 25 m counts as there. */
export function newPlaces(existing: CampusPlace[], incoming: CampusPlace[]) {
  const kept: CampusPlace[] = [];
  for (const place of incoming) {
    const name = place.name.toLowerCase();
    const known = [...existing, ...kept].some((p) => p.name.toLowerCase() === name && distanceMeters(p, place) <= 25);
    if (!known) kept.push(place);
  }
  return kept;
}
