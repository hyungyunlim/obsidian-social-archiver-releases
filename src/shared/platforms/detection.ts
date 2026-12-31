/**
 * AUTO-GENERATED FILE - DO NOT EDIT DIRECTLY
 *
 * Source: shared/platforms/detection.ts
 * Generated: 2026-12-31T06:25:03.275Z
 *
 * To modify, edit the source file in shared/platforms/ and run:
 *   npm run sync:shared
 */

/**
 * Platform Detection Utilities - Single Source of Truth
 *
 * These functions are used by both Plugin and Workers.
 * Any changes here will be synced to both codebases.
 */

import type { Platform } from './types';
import { PLATFORM_DEFINITIONS, type PlatformDefinition } from './definitions';
import { extractKoreanMapPlaceId } from './map-places';
import { extractWeiboPostId } from './weibo-ids';

function extractRedditCommentIdFromPathname(pathname: string): string | null {
  const segments = pathname.split('/').filter(Boolean);
  const commentsIndex = segments.findIndex(segment => segment.toLowerCase() === 'comments');
  if (commentsIndex === -1) return null;

  const firstSegmentAfterPostId = segments[commentsIndex + 2];
  const secondSegmentAfterPostId = segments[commentsIndex + 3];
  if (!firstSegmentAfterPostId || !secondSegmentAfterPostId) return null;

  const commentId = secondSegmentAfterPostId.replace(/\.json$/i, '');
  return /^[A-Za-z0-9_]+$/.test(commentId) ? commentId : null;
}

/**
 * Detection order for platforms
 *
 * Order matters! More specific patterns should be checked first.
 * Mastodon is last because its pattern is very generic.
 */
const DETECTION_ORDER: Platform[] = [
  'facebook',
  'linkedin',
  'instagram',
  'tiktok',
  'x',
  'threads',
  'youtube',
  'reddit',
  'pinterest',
  'substack',
  'tumblr',
  'medium', // Must be before mastodon (medium.com/@user looks like mastodon pattern)
  'velog', // Korean developer blog platform
  'kidsnote', // Korean daycare report service (account-connected)
  'webtoons', // Global webtoons.com - must be before naver-webtoon (different domain)
  'naver-webtoon', // Must be before 'naver' - more specific pattern (comic.naver.com)
  'navermap', // Must be before 'naver' - map place URLs are a distinct archive identity
  'naver', // Korean portal - blog, cafe, news (must be before blog/mastodon)
  'brunch', // Korean publishing platform by Kakao
  'xiaohongshu', // Chinese lifestyle SNS - covers xhslink/xhs.cn/rednote share domains
  'weibo', // Sina Weibo - weibo.com / m.weibo.cn (host-anchored)
  'chatgpt', // AI chat share links (feedback #139) — host-anchored, before the generic tail
  'claude',
  'gemini',
  'perplexity',
  'grok',
  'adventai',
  'spotify', // Music links (feedback #222) — host-anchored
  'applemusic',
  'bluesky',
  'googlemaps',
  'kakaomap',
  'podcast', // Podcast RSS feeds (feeds.simplecast.com, etc.) - must be before blog
  'blog', // GitHub Pages / Jekyll blogs (*.github.io)
  'mastodon', // Must be last - generic pattern
];

/**
 * Detect platform from URL
 *
 * This is the single source of truth for platform detection.
 * All other detectPlatform implementations should call this function.
 *
 * @param url - URL to detect platform from
 * @returns Platform identifier or 'post' if unknown
 *
 * @example
 * detectPlatform('https://twitter.com/user/status/123') // 'x'
 * detectPlatform('https://www.facebook.com/post/456') // 'facebook'
 * detectPlatform('https://unknown.com') // 'post'
 */
export function detectPlatform(rawUrl: string): Platform {
  // Host-anchored patterns (`^`) must not be defeated by whitespace around a pasted URL.
  const url = rawUrl.trim();
  for (const platformId of DETECTION_ORDER) {
    const def = PLATFORM_DEFINITIONS[platformId];
    if (def?.urlPattern.test(url)) {
      return platformId;
    }
  }

  // Fallback: valid HTTP(S) URLs that don't match any known platform => 'web'
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return 'web';
    }
  } catch {
    // Not a valid URL - fall through to 'post'
  }

  return 'post'; // Default fallback for non-URL text input
}

/**
 * Get human-readable platform name
 *
 * @param platform - Platform identifier
 * @returns Display name (e.g., 'Facebook', 'X (Twitter)')
 */
export function getPlatformName(platform: Platform): string {
  return PLATFORM_DEFINITIONS[platform]?.displayName ?? platform;
}

/**
 * Get platform emoji icon
 *
 * @param platform - Platform identifier
 * @returns Emoji character
 */
export function getPlatformEmoji(platform: Platform): string {
  return PLATFORM_DEFINITIONS[platform]?.emoji ?? '📄';
}

/**
 * Get BrightData dataset ID for platform
 *
 * @param platform - Platform identifier
 * @returns Dataset ID or null if not available
 */
export function getBrightDataDataset(platform: Platform): string | null {
  return PLATFORM_DEFINITIONS[platform]?.brightDataDatasetId ?? null;
}

/**
 * Check if platform is supported for archiving
 *
 * 'post' is the fallback for user-created posts and unknown URLs,
 * so it's not considered a "supported" platform for external archiving.
 *
 * @param platform - Platform identifier
 * @returns true if platform supports external archiving
 */
export function isSupportedPlatform(platform: Platform): boolean {
  return platform !== 'post';
}

/**
 * Get platform by domain
 *
 * Useful for detecting platform from domain alone.
 *
 * @param domain - Domain name (e.g., 'facebook.com', 'www.twitter.com')
 * @returns Platform identifier or null if not found
 */
export function getPlatformByDomain(domain: string): Platform | null {
  const normalizedDomain = domain.toLowerCase().replace(/^www\./, '');

  for (const [id, def] of Object.entries(PLATFORM_DEFINITIONS)) {
    if (
      def.domains.some(
        (d) => normalizedDomain === d || normalizedDomain.endsWith(`.${d}`)
      )
    ) {
      return id as Platform;
    }
  }

  return null;
}

/**
 * Get platform definition
 *
 * @param platform - Platform identifier
 * @returns Full platform definition
 */
export function getPlatformConfig(platform: Platform): PlatformDefinition {
  return PLATFORM_DEFINITIONS[platform];
}

/**
 * Check if platform supports a specific feature
 *
 * @param platform - Platform identifier
 * @param feature - Feature to check
 * @returns true if platform supports the feature
 */
export function platformSupportsFeature(
  platform: Platform,
  feature: keyof PlatformDefinition['features']
): boolean {
  return PLATFORM_DEFINITIONS[platform]?.features[feature] ?? false;
}

/**
 * Check if platform allows custom domains
 *
 * Currently only Mastodon allows custom domains (federated instances).
 *
 * @param platform - Platform identifier
 * @returns true if platform allows custom domains
 */
export function platformAllowsCustomDomains(platform: Platform): boolean {
  return PLATFORM_DEFINITIONS[platform]?.allowCustomDomains ?? false;
}

/**
 * Get platform's maximum media size
 *
 * @param platform - Platform identifier
 * @returns Maximum size in bytes or undefined
 */
export function getPlatformMaxMediaSize(platform: Platform): number | undefined {
  return PLATFORM_DEFINITIONS[platform]?.maxMediaSize;
}

/**
 * Get platform's rate limit configuration
 *
 * @param platform - Platform identifier
 * @returns Rate limit config or undefined
 */
export function getPlatformRateLimit(
  platform: Platform
): PlatformDefinition['rateLimit'] | undefined {
  return PLATFORM_DEFINITIONS[platform]?.rateLimit;
}

/**
 * Extract post ID from a URL for a given platform.
 *
 * Used for server-side dedup: if a post is already archived in D1,
 * we can skip the expensive external API call and return the cached result.
 *
 * Returns null if the post ID cannot be extracted (fail-open: proceed without dedup).
 *
 * @param platform - Already-detected platform identifier
 * @param url - The original URL to extract from
 * @returns Extracted post ID string, or null
 */
export function extractPostIdFromUrl(platform: Platform, url: string): string | null {
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname;

    switch (platform) {
      case 'instagram': {
        // /p/{code}/, /reel/{code}/, /reels/{code}/, /tv/{code}/ — one shortcode namespace
        const m = pathname.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
        return m?.[1] ?? null;
      }

      case 'x': {
        // /user/status/{id} or /i/web/status/{id}
        const m = pathname.match(/\/status\/(\d+)/);
        return m?.[1] ?? null;
      }

      case 'facebook': {
        // Multiple formats:
        // /posts/{id}, /permalink/{id}, /photo?fbid={id}
        // pfbid in URL path, /videos/{id}/, /{pageId}/posts/{id}
        // /share/{p|v|r}/{code}, story_fbid/fbid/v query params
        const pfbidMatch = pathname.match(/(pfbid[A-Za-z0-9]+)/);
        if (pfbidMatch) return pfbidMatch[1] ?? null;

        const storyFbid = parsed.searchParams.get('story_fbid');
        if (storyFbid) return storyFbid;

        const fbid = parsed.searchParams.get('fbid');
        if (fbid) return fbid;

        const v = parsed.searchParams.get('v');
        if (v) return v;

        // /posts/{id} or /permalink/{id} or /videos/{id} or /reel/{id}, the id
        // possibly behind a title slug: /posts/{title-slug}/{id}
        // `reel` matters for the already-archived lookup: FacebookDirectService
        // stores reels under the id in the URL, and without it every reel fell
        // through to `null` and the duplicate check never fired (feedback #120).
        const postMatch = pathname.match(/\/(?:posts|permalink|videos|reel)\/(?:[^/]+\/)?(\d+)/);
        if (postMatch) return postMatch[1] ?? null;

        // /{user}/posts/{id}
        const userPostMatch = pathname.match(/\/[^/]+\/posts\/(\d+)/);
        if (userPostMatch) return userPostMatch[1] ?? null;

        // /share/p/{code}, /share/v/{code}, /share/r/{code}
        const shareMatch = pathname.match(/\/share\/[pvr]\/([A-Za-z0-9]+)/);
        if (shareMatch) return shareMatch[1] ?? null;

        return null;
      }

      case 'tiktok': {
        // /@user/video/{id}, /video/{id}, /@user/photo/{id}, or /photo/{id}
        const m = pathname.match(/\/(?:video|photo)\/(\d+)/);
        return m?.[1] ?? null;
      }

      case 'youtube': {
        // ?v={id} or /shorts/{id} or youtu.be/{id} or /live/{id}
        const v = parsed.searchParams.get('v');
        if (v) return v;

        const shortMatch = pathname.match(/\/(?:shorts|live|embed)\/([A-Za-z0-9_-]+)/);
        if (shortMatch) return shortMatch[1] ?? null;

        // youtu.be/{id}
        if (parsed.hostname === 'youtu.be') {
          const id = pathname.slice(1).split('/')[0];
          return id || null;
        }

        return null;
      }

      case 'reddit': {
        // Reddit comment permalinks are independently archiveable content.
        // Treat /comments/{postId}/{title-or-comment}/{commentId} as commentId,
        // while plain post URLs keep using postId for dedup.
        const commentId = extractRedditCommentIdFromPathname(pathname);
        if (commentId) return commentId;

        // /r/{sub}/comments/{id}/
        const m = pathname.match(/\/comments\/([A-Za-z0-9_]+)/);
        return m?.[1] ?? null;
      }

      case 'threads': {
        // /@user/post/{code}
        const m = pathname.match(/\/post\/([A-Za-z0-9_-]+)/);
        return m?.[1] ?? null;
      }

      case 'pinterest': {
        // /pin/{id}/
        const m = pathname.match(/\/pin\/(\d+)/);
        return m?.[1] ?? null;
      }

      case 'bluesky': {
        // /profile/{did}/post/{rkey}
        const m = pathname.match(/\/post\/([A-Za-z0-9]+)/);
        return m?.[1] ?? null;
      }

      case 'mastodon': {
        // /@user/{id} or /users/{user}/statuses/{id}
        const statusMatch = pathname.match(/^\/users\/[^/]+\/statuses\/(\d+)\/?$/);
        if (statusMatch) return statusMatch[1] ?? null;

        const atMatch = pathname.match(/^\/@[^/]+\/(\d+)\/?$/);
        return atMatch?.[1] ?? null;
      }

      case 'linkedin': {
        // /posts/{slug} or activity/ugcPost/share IDs in URL
        const activityMatch = url.match(/(?:activity|ugcPost|share)-(\d+)/);
        if (activityMatch) return activityMatch[1] ?? null;

        // /feed/update/urn:li:activity:{id}, share:{id}, ugcPost:{id}, or groupPost:{groupId}-{id}
        const urnMatch = pathname.match(/urn:li:(?:activity|share|ugcPost|groupPost):(?:\d+-)?(\d+)/);
        if (urnMatch) return urnMatch[1] ?? null;

        // /posts/{slug}
        const postMatch = pathname.match(/\/posts\/([A-Za-z0-9_-]+)/);
        if (postMatch) return postMatch[1] ?? null;

        return null;
      }

      case 'velog': {
        // /@username/<slug>  →  "username/decodedSlug"
        // Author qualifier prevents D1 dedup collision when different authors
        // happen to use the same slug.
        // Profile URL (/@user with no slug) → null
        const m = pathname.match(/^\/@([A-Za-z0-9_-]+)\/([^/]+)\/?$/);
        if (!m?.[1] || !m?.[2]) return null;
        let slug = m[2];
        try {
          slug = decodeURIComponent(slug);
        } catch {
          /* preserve raw on malformed percent-encoding */
        }
        return `${m[1]}/${slug}`;
      }

      case 'medium': {
        // /@user/title-<hash> or /<publication>/title-<hash>
        // The trailing hex hash is globally unique on Medium, so no
        // author qualifier is needed.
        const m = pathname.match(/-([a-f0-9]{10,})\/?$/i);
        return m?.[1] ?? null;
      }

      case 'brunch': {
        // /@username/<numericPostId>
        // Numeric IDs are scoped per-author on Brunch → qualify with author
        // to prevent D1 dedup collision across authors.
        const m = pathname.match(/^\/@([A-Za-z0-9_-]+)\/(\d+)\/?$/);
        if (!m?.[1] || !m?.[2]) return null;
        return `${m[1]}/${m[2]}`;
      }

      case 'naver':
        return extractNaverPostId(parsed);

      case 'xiaohongshu': {
        // /explore/<24hex> and legacy /discovery/item/<24hex>; profile-scoped
        // /user/profile/<uid>/<noteId> uses the second 24-hex segment.
        // Share links (xhslink.*, xhs.cn) carry no id — they must be resolved first.
        // End-anchored: without it `/explore/<24hex>abcdef` would silently
        // truncate to a plausible-looking id.
        const direct = pathname.match(/\/(?:explore|discovery\/item)\/([0-9a-f]{24})(?:\/|$)/i);
        if (direct?.[1]) return direct[1].toLowerCase();
        const scoped = pathname.match(/\/user\/profile\/[0-9a-f]{24}\/([0-9a-f]{24})(?:\/|$)/i);
        return scoped?.[1]?.toLowerCase() ?? null;
      }

      case 'weibo':
        // Canonicalised to the numeric mid — see weibo-ids.ts.
        return extractWeiboPostId(url);

      case 'navermap':
      case 'kakaomap':
        return extractKoreanMapPlaceId(platform, url);

      default:
        return null;
    }
  } catch {
    return null;
  }
}

const NAVER_ID_SEGMENT = /^[A-Za-z0-9_-]+$/;

/**
 * The post_id the Naver direct services store, so a re-share of a saved
 * Naver post hits the server's "already archived" check instead of being
 * charged again (feedback #270): cafe `cafe-{cafeUrl}-{articleId}`
 * (NaverCafeDirectService), blog `blog-{blogId}-{logNo}`
 * (NaverBlogDirectService). Mirrors those services' URL parsing.
 *
 * ponytail: cafeId-only cafe URLs (/ca-fe/cafes/{id}/…) and news return null —
 * their stored id needs an upstream lookup (cafe URL name) or is a web hash.
 */
function extractNaverPostId(parsed: URL): string | null {
  const hostname = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname;

  if (hostname === 'cafe.naver.com' || hostname === 'm.cafe.naver.com') {
    const web = pathname.match(/^\/(?:ca-fe|f-e)\/web\/cafes\/([^/]+)\/articles\/(\d+)$/);
    if (web?.[1] && web[2]) {
      const cafeKey = decodeURIComponent(web[1]);
      if (parsed.searchParams.get('useCafeId') === 'true' || /^\d+$/.test(cafeKey)) return null;
      return NAVER_ID_SEGMENT.test(cafeKey) ? `cafe-${cafeKey}-${web[2]}` : null;
    }
    const legacy = pathname.match(/^\/([A-Za-z0-9_-]+)\/(?:articles\/)?(\d+)$/);
    return legacy?.[1] && legacy[2] ? `cafe-${legacy[1]}-${legacy[2]}` : null;
  }

  if (hostname === 'blog.naver.com' || hostname === 'm.blog.naver.com') {
    const path = pathname.match(/^\/([A-Za-z0-9_-]+)\/(\d+)$/);
    if (path?.[1] && path[2]) return `blog-${path[1]}-${path[2]}`;
    if (/^\/PostView\.(?:naver|nhn)$/i.test(pathname)) {
      const blogId = parsed.searchParams.get('blogId');
      const logNo = parsed.searchParams.get('logNo');
      if (blogId && NAVER_ID_SEGMENT.test(blogId) && logNo && /^\d+$/.test(logNo)) {
        return `blog-${blogId}-${logNo}`;
      }
    }
  }

  return null;
}
