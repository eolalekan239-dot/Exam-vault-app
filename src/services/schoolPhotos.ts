/**
 * School photos: one approved photo of each school's gate, main building or landmark, with its
 * credit, shown behind the school card in School Hub and the welcome card on Home.
 *
 * Where they come from:
 * - a starter set bundled with the app (src/data/school-photos.json), so they show at once;
 * - Supabase `school_photos`, where admins approve new ones (see scripts/school-images). Once
 *   downloaded, the list is kept on the phone, so photos already seen work offline.
 * When Supabase has answered, its list wins, so a photo an admin removes goes away everywhere.
 * Until the table exists (the SQL isn't run yet) or with no connection, the starter set stays.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Image, type ImageSource } from 'expo-image';
import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import starter from '@/data/school-photos.json';
import { getSupabase } from '@/services/social/client';
import { useStore } from '@/store/app-store';

export type PhotoSource = 'wikimedia' | 'openverse' | 'flickr' | 'mapillary' | 'official' | 'user' | 'google' | 'team';

export type SchoolPhoto = {
  schoolId: string;
  url: string;
  /** A photo bundled with the app (a `require`d image): shown from the phone, never downloaded. */
  asset?: number;
  width?: number;
  height?: number;
  /** A tiny blurred stand-in that shows while the photo loads. */
  blurhash?: string;
  /** What it shows: "main gate", "senate building", "library"… */
  subject?: string;
  title?: string;
  author: string;
  licence: string;
  licenceUrl?: string;
  source: PhotoSource;
  /** The page the photo comes from: its Commons or Flickr page, or the school's own page. */
  sourceLink?: string;
  /** For a photo from the school's website: who gave permission and when. */
  permission?: { grantedBy: string; date: string };
  /**
   * A live Google Maps photo, shown only while the school has no approved photo. Never saved:
   * its credits show on the card, with links to the photographer, the photo and Google's report page.
   */
  live?: { authors: { name: string; uri: string | null }[]; googleMapsUri: string | null; flagContentUri: string | null };
};

type Row = {
  school_id: string;
  url: string;
  width: number | null;
  height: number | null;
  blurhash: string | null;
  subject: string | null;
  title: string | null;
  author: string;
  licence: string;
  licence_url: string | null;
  source: PhotoSource;
  source_link: string | null;
  permission_granted_by: string | null;
  permission_date: string | null;
};

const COLUMNS =
  'school_id, url, width, height, blurhash, subject, title, author, licence, licence_url, source, source_link, permission_granted_by, permission_date';
const CACHE_KEY = 'schoolvault:school-photos:v1';
/** How often to ask Supabase for newly approved photos. */
const REFRESH_MS = 6 * 60 * 60 * 1000;

/**
 * Wikimedia asks apps that load its images to say who they are, and slows down requests that
 * don't. On a phone School Vault names itself; a browser sends its own name and can't change it.
 */
const APP_HEADERS: Record<string, string> | undefined =
  Platform.OS === 'web' ? undefined : { 'User-Agent': 'SchoolVault/1.0 (+https://www.examvault.com.ng)' };

/** The request headers for a photo: School Vault's name for Wikimedia images on a phone, else none. */
export function photoHeaders(url: string): Record<string, string> | undefined {
  return APP_HEADERS && /^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(url) ? APP_HEADERS : undefined;
}

/** An image source for a photo URL, with the headers it needs. */
export function photoSource(url: string): { uri: string; headers?: Record<string, string> } {
  const headers = photoHeaders(url);
  return headers ? { uri: url, headers } : { uri: url };
}

export const SOURCE_LABEL: Record<PhotoSource, string> = {
  wikimedia: 'Wikimedia Commons',
  openverse: 'Openverse',
  flickr: 'Flickr',
  mapillary: 'Mapillary',
  official: "The school's website",
  user: 'A School Vault student',
  google: 'Google Maps',
  team: 'The School Vault team',
};

/**
 * Photos the School Vault team picked for a school, bundled with the app. For its school, one of
 * these always wins over the starter set and Supabase, and shows offline from the first launch.
 */
const TEAM_PHOTOS: Readonly<Record<string, SchoolPhoto>> = {
  fulokoja: {
    schoolId: 'fulokoja',
    url: 'bundled:fulokoja',
    asset: require('@/assets/images/schools/fulokoja.jpg'),
    width: 1200,
    height: 801,
    blurhash: 'L,F?9MbIjboeyGoMfioLS*a#axf6',
    subject: 'main gate',
    title: 'Federal University Lokoja main gate',
    author: '',
    licence: '',
    source: 'team',
  },
};

/** What an image view loads for a photo: the bundled file, or the URL with the headers it needs. */
export function photoImageSource(photo: SchoolPhoto): ImageSource | number {
  return photo.asset ?? photoSource(photo.url);
}

function fromRow(row: Row): SchoolPhoto {
  return {
    schoolId: row.school_id,
    url: row.url,
    ...(row.width ? { width: row.width } : null),
    ...(row.height ? { height: row.height } : null),
    ...(row.blurhash ? { blurhash: row.blurhash } : null),
    ...(row.subject ? { subject: row.subject } : null),
    ...(row.title ? { title: row.title } : null),
    author: row.author,
    licence: row.licence,
    ...(row.licence_url ? { licenceUrl: row.licence_url } : null),
    source: row.source,
    ...(row.source_link ? { sourceLink: row.source_link } : null),
    ...(row.permission_granted_by && row.permission_date ? { permission: { grantedBy: row.permission_granted_by, date: row.permission_date } } : null),
  };
}

function toMap(list: SchoolPhoto[]) {
  return new Map(list.filter((p) => p && p.schoolId && /^https:\/\//.test(p.url)).map((p) => [p.schoolId, p]));
}

// The list in use: replaced, never changed in place, so screens see each change.
let photos: ReadonlyMap<string, SchoolPhoto> = toMap(starter as SchoolPhoto[]);
let fetchedAt = 0;
let started = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function publish(next: ReadonlyMap<string, SchoolPhoto>) {
  photos = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const snapshot = () => photos;

/** Reads the list kept on the phone, then asks Supabase if it's older than a few hours. */
export function loadSchoolPhotos(force = false): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    if (!started) {
      started = true;
      try {
        const raw = await AsyncStorage.getItem(CACHE_KEY);
        if (raw) {
          const saved = JSON.parse(raw) as { at: number; photos: SchoolPhoto[] };
          if (Array.isArray(saved.photos)) {
            fetchedAt = saved.at || 0;
            publish(toMap(saved.photos));
          }
        }
      } catch {
        // A broken copy is ignored; the starter set stays.
      }
    }
    if (!force && Date.now() - fetchedAt < REFRESH_MS) return;
    const sb = getSupabase();
    if (!sb) return;
    try {
      const { data, error } = await sb.from('school_photos').select(COLUMNS).limit(2000);
      // No table yet, or offline: keep what we have.
      if (error || !Array.isArray(data)) return;
      const list = (data as Row[]).map(fromRow);
      fetchedAt = Date.now();
      publish(toMap(list));
      await AsyncStorage.setItem(CACHE_KEY, JSON.stringify({ at: fetchedAt, photos: list }));
    } catch {
      // Offline: the copy on the phone stays.
    }
  })().finally(() => {
    loading = null;
  });
  return loading;
}

/** The approved photo for a school, if there is one. */
export function schoolPhotoFor(schoolId: string | null | undefined): SchoolPhoto | null {
  return (schoolId && (TEAM_PHOTOS[schoolId] ?? photos.get(schoolId))) || null;
}

/**
 * The approved photo for a school, and whether to show it: not with Data saver on, unless it is
 * bundled with the app and costs no data. Home and School Hub both read the school picked in the
 * store, so a "Change" updates both at once. A downloaded photo is fetched ahead into the disk
 * cache, so it is there offline next time.
 */
export function useSchoolPhoto(schoolId: string | null | undefined) {
  const list = useSyncExternalStore(subscribe, snapshot, snapshot);
  const { data } = useStore();
  const dataSaver = !!data.dataSaver;
  const photo = (schoolId && (TEAM_PHOTOS[schoolId] ?? list.get(schoolId))) || null;
  const url = photo && !photo.asset && !dataSaver ? photo.url : null;

  useEffect(() => {
    void loadSchoolPhotos();
  }, []);

  useEffect(() => {
    if (url) void Image.prefetch(url, { cachePolicy: 'disk', headers: photoHeaders(url) }).catch(() => false);
  }, [url]);

  return { photo, show: !!photo && (!dataSaver || !!photo.asset), dataSaver };
}

/** Called after an admin approves or rejects a photo, so the change shows straight away. */
export function refreshSchoolPhotos() {
  return loadSchoolPhotos(true);
}
