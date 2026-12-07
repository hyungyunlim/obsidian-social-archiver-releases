/**
 * AUTO-GENERATED FILE - DO NOT EDIT DIRECTLY
 *
 * Source: shared/platforms/profile-link.ts
 * Generated: 2026-12-07T14:06:14.757Z
 *
 * To modify, edit the source file in shared/platforms/ and run:
 *   npm run sync:shared
 */

/**
 * Profile links: a URL that names an account on Instagram, X, Facebook,
 * TikTok, YouTube or Bluesky rather than a post. Every client routes a match
 * to its profile sheet (Save, Attach to author, Subscribe…) instead of
 * archiving it (.taskmaster/docs/prd-accounts-authors-profile-archive.md §4.1).
 *
 * UI word "Account" = code word "profile" / `authorKey`. UI word "Author" =
 * `user_authors` (= `creator_group_id`).
 *
 * A TS twin of the share-sheet ports (mobile-app/plugins/ShareProfileLink.swift,
 * mobile-app/plugins/android-share-activity/kotlin/ShareProfileLink.kt);
 * mobile-app/plugins/share-profile-links.tsv pins all four, the fourth being the
 * app's getSubscriptionTargetUrl (mobile-app/src/utils/subscriptionTargetUrl.ts).
 * Change them together.
 *
 * Import-free, so every sync target compiles it unchanged. Consumers import the
 * file directly; it is deliberately not in the platforms barrel.
 */

export type ProfileLinkPlatform = 'instagram' | 'x' | 'facebook' | 'tiktok' | 'youtube' | 'bluesky';

export interface ProfileLink {
  platform: ProfileLinkPlatform;
  /** The input, trimmed, with `https://` added when it had no http(s) scheme. */
  url: string;
  /**
   * For display: the account id from the path (Facebook `profile.php`: the
   * `id` parameter), without a leading `@`, case as typed — compare
   * case-insensitively. Null when the URL carries none.
   */
  handle: string | null;
}

/** Host tables of ShareProfileLink.swift. Anything else (mobile.twitter.com, youtu.be, threads) is not a profile link. */
const HOSTS: ReadonlyArray<readonly [ProfileLinkPlatform, readonly string[]]> = [
  ['instagram', ['instagram.com', 'www.instagram.com']],
  ['x', ['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com']],
  ['facebook', ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'forum.facebook.com']],
  ['tiktok', ['tiktok.com', 'www.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com']],
  ['youtube', ['youtube.com', 'www.youtube.com', 'm.youtube.com']],
  ['bluesky', ['bsky.app', 'bsky.social']],
];

/**
 * First path segments that are site pages, not accounts, on the platforms
 * where an account is a bare single segment. Each is the union of the server's
 * *_RESERVED_PATHS (workers/src/utils/profile-url.ts) and the extension's X
 * page filter (chrome-extension/src/shared/x/x-page-url.ts
 * RESERVED_FIRST_SEGMENTS), so every client agrees.
 * Lowercase, sorted; the Swift and Kotlin ports carry the same lists. TikTok,
 * YouTube and Bluesky need none: their account paths carry a marker (`@`,
 * `channel/`, `profile/`).
 */
const INSTAGRAM_RESERVED = new Set([
  'about', 'accounts', 'api', 'developer', 'direct', 'directory', 'download', 'emails', 'explore',
  'help', 'legal', 'live', 'nametag', 'p', 'press', 'reel', 'reels', 'stories', 'tv',
]);
const X_RESERVED = new Set([
  'about', 'account', 'api', 'compose', 'download', 'explore', 'hashtag', 'help', 'home', 'i',
  'intent', 'jobs', 'lists', 'login', 'logout', 'messages', 'moments', 'notifications', 'privacy',
  'search', 'settings', 'share', 'signup', 'topics', 'tos', 'who_to_follow',
]);
const FACEBOOK_RESERVED = new Set([
  'about', 'ads', 'advertising', 'bookmarks', 'business', 'developers', 'download', 'events',
  'feeds', 'friends', 'gaming', 'groups', 'help', 'legal', 'login', 'marketplace', 'memories',
  'messages', 'notifications', 'pages', 'payments', 'permalink', 'photo', 'photos', 'policies',
  'posts', 'privacy', 'profile', 'recover', 'reel', 'reels', 'saved', 'search', 'settings',
  'share', 'sharer', 'stories', 'story', 'video', 'videos', 'watch',
]);

/**
 * The app's Facebook post pattern (url-validation.ts): a profile-shaped URL
 * that matches it, such as permalink.php?…, is a post.
 */
const FACEBOOK_POST =
  /facebook\.com\/(?:(?:[A-Za-z0-9.]+\/)?(?:posts|videos|photos|watch|reel|share(?:\/[pvr])?)\/[A-Za-z0-9/?=&]+|(?:story|permalink|photo)\.php\?|groups\/[A-Za-z0-9._-]+\/(?:posts|permalink)\/\d+)/i;

/**
 * Whether `url`'s path names an account on `platform` (the platform is the
 * caller's, from the host). Also answers 'mastodon' (`/@x`, `/users/x`), which
 * has no host table, so detectProfileLink never returns it.
 */
export function isDirectProfilePath(platform: string, url: URL): boolean {
  const path = url.pathname;
  const parts = path.split('/').filter(Boolean);
  const first = parts[0]?.toLowerCase() ?? '';

  switch (platform) {
    case 'instagram':
      return parts.length === 1 && !INSTAGRAM_RESERVED.has(first);
    case 'x':
      return parts.length === 1 && !X_RESERVED.has(first);
    case 'facebook':
      return ((parts.length === 1 && !FACEBOOK_RESERVED.has(first)) || (parts.length === 2 && parts[0] === 'people')
        || path === '/profile.php')
        && !FACEBOOK_POST.test(url.href);
    case 'tiktok':
      return /^\/@[^/]+\/?$/i.test(path);
    case 'youtube':
      return /^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)\/?$/i.test(path);
    case 'bluesky':
      return /^\/profile\/[^/]+\/?$/i.test(path);
    case 'mastodon':
      return /^\/(@[^/]+|users\/[^/]+)\/?$/i.test(path);
    default:
      return false;
  }
}

/** The profile link `raw` names, or null when it is not one (a post, another site, not a URL). */
export function detectProfileLink(raw: string): ProfileLink | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const url = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const platform = HOSTS.find(([, hosts]) => hosts.includes(host))?.[0];
  if (!platform || !isDirectProfilePath(platform, parsed)) return null;

  return { platform, url, handle: handleOf(platform, parsed) };
}

/** Every accepted path ends in the account id (`/x`, `/@x`, `/channel/x`, `/people/x`, `/profile/x`), except profile.php?id=. */
function handleOf(platform: ProfileLinkPlatform, url: URL): string | null {
  const parts = url.pathname.split('/').filter(Boolean);
  const last = parts[parts.length - 1];
  const segment = platform === 'facebook' && last?.toLowerCase() === 'profile.php' ? url.searchParams.get('id') : last;
  if (!segment) return null;

  let value = segment;
  try {
    value = decodeURIComponent(segment);
  } catch {
    // ponytail: a malformed %-escape stays as typed; it is display text only.
  }
  return value.replace(/^@/, '') || null;
}
