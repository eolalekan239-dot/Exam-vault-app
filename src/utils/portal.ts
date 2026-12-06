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

/**
 * Why a page didn't load, in plain words, from the web view's error text
 * (Android gives codes like net::ERR_NAME_NOT_RESOLVED, iOS gives sentences).
 */
export function describeLoadError(description: string, url: string): string {
  const host = hostOf(url);
  if (/INTERNET_DISCONNECTED|appears to be offline|not connected to the internet/i.test(description)) {
    return "Your phone isn't connected to the internet.";
  }
  if (/NAME_NOT_RESOLVED|hostname could not be found/i.test(description)) {
    return `${host} couldn't be found. The site may be down, or its address may have changed.`;
  }
  if (/TIMED_OUT|timed out/i.test(description)) {
    return `${host} took too long to answer. The school's server may be busy or down.`;
  }
  if (/CLEARTEXT_NOT_PERMITTED/i.test(description)) {
    return `${host} isn't a secure (https) site, so it can only open in your browser.`;
  }
  if (/SSL|certificate|CERT_/i.test(description)) {
    return `${host} has a problem with its security certificate. Your browser can still open it and show you the warning.`;
  }
  if (/CONNECTION_REFUSED|CONNECTION_RESET|CONNECTION_CLOSED|ADDRESS_UNREACHABLE|could not connect/i.test(description)) {
    return `${host} isn't accepting connections right now. The site may be down.`;
  }
  return `${host} didn't load.`;
}

/** True when a page failed because the phone has no internet, not because of the site. */
export function isOfflineError(description: string) {
  return /INTERNET_DISCONNECTED|NETWORK_CHANGED|appears to be offline|not connected to the internet|-1009\b/i.test(description);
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
