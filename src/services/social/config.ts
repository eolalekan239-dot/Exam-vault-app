/**
 * Campus social settings, read from public EXPO_PUBLIC_ variables (see .env.example).
 *
 * Expo writes EXPO_PUBLIC_ variables into the app when it's bundled, so each one has to be
 * read as `process.env.EXPO_PUBLIC_NAME`, spelled out. They are public by design: anyone can
 * read them from the app, and row level security is what protects the data. A secret key
 * would give every reader full access, so a key that looks like one (service_role or
 * sb_secret_) is refused and campus social stays off.
 */
const rawUrl = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
// The anon key, or the newer "publishable" key that `eas integrations:supabase:connect` writes.
const rawKey = (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '').trim();

/** The role a Supabase JWT key was made for ("anon", "service_role"), if it is one. */
export function jwtRole(token: string): string | undefined {
  const part = token.split('.')[1];
  if (!part) return undefined;
  try {
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
    const payload = JSON.parse(atob(base64)) as { role?: unknown };
    return typeof payload.role === 'string' ? payload.role : undefined;
  } catch {
    return undefined;
  }
}

/** True for keys that must never be in an app: service_role JWTs and sb_secret_ keys. */
export function isSecretKey(key: string) {
  return key.startsWith('sb_secret_') || jwtRole(key) === 'service_role';
}

export const SUPABASE_URL = rawUrl;
export const SUPABASE_KEY = rawKey;
/** A secret key was put in the app's settings and was ignored. */
export const SECRET_KEY_REFUSED = rawKey !== '' && isSecretKey(rawKey);
/** Both settings are present and the key is a public one. */
export const SOCIAL_CONFIGURED = /^https:\/\/[^\s/]+$/.test(rawUrl) && rawKey.length >= 20 && !SECRET_KEY_REFUSED;

/** Feed photos: unsigned uploads to Cloudinary through the "exam-vault" preset, images only. */
export const CLOUDINARY = {
  cloud: (process.env.EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME ?? '').trim() || 'uplyffq',
  preset: (process.env.EXPO_PUBLIC_CLOUDINARY_UPLOAD_PRESET ?? '').trim() || 'exam-vault',
  folder: 'campus_social',
};

export function cloudinaryUploadUrl() {
  return `https://api.cloudinary.com/v1_1/${encodeURIComponent(CLOUDINARY.cloud)}/auto/upload`;
}

/** Avatars and small files go to this Supabase Storage bucket. */
export const STORAGE_BUCKET = 'campus-files';
/** 10 MB: the bucket refuses anything bigger, so the app checks before uploading. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/**
 * Remote push needs a development or store build and a server that sends the pushes, so it
 * stays off until EXPO_PUBLIC_REMOTE_PUSH=on. In-app notifications work without it.
 */
export const REMOTE_PUSH_ON = process.env.EXPO_PUBLIC_REMOTE_PUSH === 'on';
