import { router } from 'expo-router';

/**
 * Turn what the user typed into a URL: add https:// when missing, and treat
 * text that doesn't look like an address as a web search.
 */
export function normalizeUrl(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) return text;
  if (!/\s/.test(text) && /^[\w-]+(\.[\w-]+)+(\/.*)?$/.test(text)) return `https://${text}`;
  return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
}

export function hostOf(url: string) {
  const match = /^https?:\/\/([^/?#]+)/i.exec(url);
  return match ? match[1].replace(/^www\./, '') : url;
}

/** Open a page in the in-app portal browser. */
export function openPortal(url: string, title?: string) {
  router.push({ pathname: '/portal', params: { url, title: title ?? '' } });
}

/** A web link typed by the user, or null when it doesn't look like one. Empty text gives undefined. */
export function parseLink(input: string): string | null | undefined {
  const text = input.trim();
  if (!text) return undefined;
  if (/^https?:\/\/\S+$/i.test(text)) return text;
  if (!/\s/.test(text) && /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(text)) return `https://${text}`;
  return null;
}
