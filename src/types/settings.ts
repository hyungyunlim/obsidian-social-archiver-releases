import { Platform } from 'obsidian';
import { TIMELINE_PLATFORM_IDS } from '../constants/timelinePlatforms';
import type { AICommentSettings } from './ai-comment';
import type { LocalAICommentPendingUpload } from './ai-comment-job';
import { DEFAULT_AI_COMMENT_SETTINGS } from './ai-comment';
import { DEFAULT_BYOK_SETTINGS, normalizeByokSettings, type ByokSettings } from './byok-settings';
import type { PluginTTSProviderId } from '../services/tts/types';
import type { SeriesCurrentEpisodeState } from './series';
import type { TagDefinition } from './tag';
import type { BatchMode } from './batch-transcription';

// API endpoint - automatically switches based on build mode and platform
// Development (Desktop): http://localhost:8787
// Production (or Mobile): https://social-archiver-api.social-archive.org
// Note: Always use production URL in builds to avoid localhost connection issues
const BASE_API_ENDPOINT = 'https://social-archiver-api.social-archive.org';
const PRODUCTION_API = 'https://social-archiver-api.social-archive.org';

/**
 * Get the appropriate API endpoint based on platform
 * Mobile devices always use production API (localhost not accessible)
 */
export function getAPIEndpoint(): string {
  if (Platform.isMobile) {
    return PRODUCTION_API;
  }
  return BASE_API_ENDPOINT;
}

// Legacy export for compatibility
// Use BASE_API_ENDPOINT directly to avoid Platform initialization issues at build time
export const API_ENDPOINT = BASE_API_ENDPOINT;

// Share Web URL - automatically switches based on build mode
// Development: http://localhost:5173
// Production: https://social-archive.org
export const SHARE_WEB_URL = import.meta.env.VITE_SHARE_WEB_URL || 'https://social-archive.org';

// Media download modes
export type MediaDownloadMode = 'text-only' | 'images-only' | 'images-and-videos';

// Archive folder organization
export type ArchiveOrganizationMode = 'platform-year-month' | 'platform-only' | 'flat';

export function isArchiveOrganizationMode(value: unknown): value is ArchiveOrganizationMode {
  return value === 'platform-year-month' || value === 'platform-only' || value === 'flat';
}

export interface ManagedArchiveTagRule {
  tagRoot: string;
  tagOrganization: ArchiveOrganizationMode;
}

function normalizeManagedArchiveTagRoot(value: string): string {
  return value
    .split('/')
    .map((segment) => segment
      .trim()
      .replace(/^#+/, '')
      .replace(/[\\/]+/g, '-')
      .replace(/\s+/g, '-'))
    .filter(Boolean)
    .join('/');
}

export function normalizeArchiveTagRuleHistory(value: unknown): ManagedArchiveTagRule[] {
  if (!Array.isArray(value)) return [];

  const normalized: ManagedArchiveTagRule[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const tagRoot = typeof record.tagRoot === 'string'
      ? normalizeManagedArchiveTagRoot(record.tagRoot)
      : '';
    const tagOrganization = isArchiveOrganizationMode(record.tagOrganization)
      ? record.tagOrganization
      : null;
    if (!tagRoot || !tagOrganization) continue;
    const key = `${tagRoot.toLowerCase()}\u0000${tagOrganization}`;
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push({ tagRoot, tagOrganization });
    if (normalized.length >= 20) break;
  }
  return normalized;
}

export function getVaultOrganizationStrategy(mode?: ArchiveOrganizationMode): 'platform' | 'platform-only' | 'flat' {
  switch (mode) {
    case 'platform-only':
      return 'platform-only';
    case 'flat':
      return 'flat';
    case 'platform-year-month':
    default:
      return 'platform';
  }
}

// Share mode types
export type ShareMode = 'full' | 'preview';

export type ViewLocation = 'sidebar' | 'main';
export type ViewLocationOverride = 'default' | ViewLocation;

// User tier types
export type UserTier = 'beta-free' | 'free' | 'pro' | 'admin';

// Tier-specific limits and capabilities
export const TIER_LIMITS = {
  'beta-free': { videoUpload: false, shareExpiry: null }, // Beta: no expiry
  'free': { videoUpload: false, shareExpiry: 30 }, // 30 days
  'pro': { videoUpload: false, shareExpiry: 365 }, // 1 year
  'admin': { videoUpload: true, shareExpiry: null }, // No expiry, video allowed
} as const;

/**
 * Platform timing statistics
 * Tracks performance metrics for each social media platform
 */
export interface PlatformTiming {
  total: number;          // Total time in ms across all requests
  count: number;          // Number of requests
  success: number;        // Successful requests
  failed: number;         // Failed requests
  avg: number;            // Average time in ms
  min: number;            // Minimum time in ms
  max: number;            // Maximum time in ms
  avgSuccessRate: number; // Average success rate (%)
}

export interface ArchiveQuotaSummary {
  period: string;
  used: number;
  limit: number;
  remaining: number;
  resetAt: string;
  unlimited?: boolean;
}

/** Enabled profile subscriptions vs plan cap (GET /api/user/usage). */
export interface SubscriptionQuotaSummary {
  used: number;
  limit: number;
  remaining: number;
}

export interface AIActionQuotaSummary {
  period: string;
  used: number;
  reserved: number;
  limit: number;
  remaining: number;
  resetAt: string;
  unlimited?: boolean;
  breakdown?: readonly CloudCreditBreakdownItem[];
}

export interface CloudCreditBreakdownItem {
  actionType: string;
  used: number;
  reserved: number;
}

export type CloudCreditQuotaSummary = AIActionQuotaSummary;

export interface BillingPolicySummary {
  betaFreeSunsetAt?: string | null;
  betaFreeSunsetActive?: boolean;
}

export interface BillingUsageSummary {
  plan: string;
  archiveQuota: ArchiveQuotaSummary;
  aiActionQuota?: AIActionQuotaSummary;
  cloudCreditQuota?: CloudCreditQuotaSummary;
  subscriptionQuota?: SubscriptionQuotaSummary;
  billing?: {
    entitlementActive?: boolean;
    source?: string;
    entitlementId?: string | null;
    revenuecatCustomerId?: string | null;
    currentPeriodEnd?: string | null;
    willRenew?: boolean | null;
  };
  policy?: BillingPolicySummary;
}

// Whisper model types
export type WhisperModelType = 'tiny' | 'base' | 'small' | 'medium' | 'large';

// Whisper variant types (CLI implementations)
export type WhisperVariantType = 'auto' | 'faster-whisper' | 'openai-whisper' | 'whisper.cpp';

/**
 * Transcription settings for Whisper-based audio transcription
 */
export interface TranscriptionSettings {
  enabled: boolean;                    // Feature toggle
  preferredVariant: WhisperVariantType; // Whisper variant to use ('auto' = auto-detect)
  preferredModel: WhisperModelType;    // Whisper model to use
  language: string;                    // 'auto' or ISO language code
  customWhisperPath?: string;          // Custom binary path
  forceEnableCustomPath?: boolean;     // Skip validation for custom path (ARM64/edge cases)
  batchMode?: BatchMode;              // Batch transcription mode ('transcribe-only' | 'download-and-transcribe')
}

/**
 * Webtoon streaming settings for controlling episode loading behavior
 */
export interface WebtoonStreamingSettings {
  /** View mode: 'stream-first' loads immediately via proxy, 'download-first' waits for vault download */
  viewMode: 'stream-first' | 'download-first';
  /** Download episodes to vault in background while streaming */
  backgroundDownload: boolean;
  /** Prefetch next episode URLs when reaching end of current episode */
  prefetchNextEpisode: boolean;
  /** Load lower quality images to reduce data usage on mobile networks (mobile-only) */
  mobileDataSaver: boolean;
}

export type TimelineArchiveTab = 'inbox' | 'archive' | 'all';
export type TimelineSortBy = 'published' | 'archived';
export type TimelineViewMode = 'timeline' | 'gallery' | 'mosaic';

/** Mosaic view column width bounds (px) — shared by the zoom slider and migration clamp. */
export const MOSAIC_COLUMN_WIDTH_MIN = 160;
export const MOSAIC_COLUMN_WIDTH_MAX = 400;
export const MOSAIC_COLUMN_WIDTH_DEFAULT = 240;

export interface TimelineFilterPreferences {
  platforms: string[];
  likedOnly: boolean;
  commentedOnly: boolean;
  sharedOnly: boolean;
  localOnlyOnly: boolean;
  /** Tri-state transcribed quick filter: true / false / null (off). */
  transcribed?: boolean | null;
  includeArchived: boolean;
  searchQuery: string;
  dateRange: {
    start: string | null;
    end: string | null;
  };
  activeTab: TimelineArchiveTab;
}

export function createDefaultTimelineFilters(): TimelineFilterPreferences {
  return {
    platforms: [...TIMELINE_PLATFORM_IDS],
    likedOnly: false,
    commentedOnly: false,
    sharedOnly: false,
    localOnlyOnly: false,
    transcribed: null,
    includeArchived: false,
    searchQuery: '',
    dateRange: {
      start: null,
      end: null
    },
    activeTab: 'inbox',
  };
}

export function isTimelineSortBy(value: unknown): value is TimelineSortBy {
  return value === 'published' || value === 'archived';
}

export interface FrontmatterFieldVisibility {
  authorDetails: boolean;
  engagement: boolean;
  aiAnalysis: boolean;
  externalLinks: boolean;
  location: boolean;
  subscription: boolean;
  seriesInfo: boolean;
  podcastInfo: boolean;
  reblogInfo: boolean;
  mediaMetadata: boolean;
  workflow: boolean;
}

export type FrontmatterPropertyType = 'text' | 'number' | 'checkbox' | 'date' | 'date-time' | 'list';

export interface CustomFrontmatterProperty {
  id: string;
  key: string;
  type?: FrontmatterPropertyType;
  value: string; // text/number/list value (list uses newline-separated values)
  template?: string; // optional override template for checkbox/date/date-time
  checked?: boolean; // checkbox default when template is empty
  dateValue?: string; // YYYY-MM-DD
  dateTimeValue?: string; // YYYY-MM-DDTHH:mm
  enabled: boolean;
}

export const FRONTMATTER_CORE_LOCKED_FIELDS = [
  'platform',
  'author',
  'authorUrl',
  'authorNote',
  'published',
  'archived',
  'lastModified',
  'tags',
  'archiveTags',
] as const;

const FRONTMATTER_CORE_LOCKED_FIELD_SET = new Set<string>(FRONTMATTER_CORE_LOCKED_FIELDS);
const FRONTMATTER_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]*$/;

export const DEFAULT_FRONTMATTER_PROPERTY_ORDER: string[] = [
  'share',
  'platform',
  'author',
  'authorUrl',
  'authorNote',
  'authorHandle',
  'authorAvatar',
  'authorFollowers',
  'authorPostsCount',
  'authorBio',
  'authorVerified',
  'published',
  'archived',
  'lastModified',
  'archive',
  'tags',
  'archiveTags',
  'originalUrl',
  'title',
  'hasTranscript',
  'hasFormattedTranscript',
  'videoId',
  'duration',
  'likes',
  'comments',
  'shares',
  'views',
  'linkPreviews',
  'processedUrls',
  'ai_summary',
  'sentiment',
  'topics',
  'subscribed',
  'subscriptionId',
  'community',
  'communityUrl',
  'isReblog',
  'originalAuthor',
  'originalAuthorHandle',
  'originalAuthorUrl',
  'originalPostUrl',
  'originalAuthorAvatar',
  'externalLink',
  'externalLinkTitle',
  'externalLinkDescription',
  'externalLinkImage',
  'latitude',
  'longitude',
  'location',
  'coordinates',
  'channelTitle',
  'audioUrl',
  'audioSize',
  'audioType',
  'episode',
  'season',
  'subtitle',
  'hosts',
  'guests',
  'explicit',
  'series',
  'seriesUrl',
  'seriesId',
  'totalEpisodes',
  'starScore',
  'genre',
  'ageRating',
  'finished',
  'publishDay',
  'commentCount',
  'media_expired',
  'media_expired_urls',
  'mediaSourceUrls',
  'mediaDetached',
  'mediaPromptSuppressed',
  'videoDownloaded',
  'videoDownloadFailed',
  'videoDownloadFailedCount',
  'videoDownloadFailedUrls',
  'videoTranscribed',
  'videoTranscriptionRequestedAt',
  'videoTranscriptionError',
  'videoTranscribedAt',
  'download_time',
  'comment',
  'archiveStatus',
  'errorMessage',
];

export function normalizeFrontmatterPropertyOrder(
  propertyOrder: string[] | undefined,
  customProperties: CustomFrontmatterProperty[] | undefined
): string[] {
  const normalizeKeys = (keys: string[]): string[] => {
    const seen = new Set<string>();
    const normalized: string[] = [];

    for (const key of keys) {
      const trimmed = String(key || '').trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      normalized.push(trimmed);
    }

    return normalized;
  };

  const customKeys = Array.isArray(customProperties)
    ? customProperties.map((property) => String(property.key || '').trim()).filter(Boolean)
    : [];
  const customKeySet = new Set(customKeys);
  const defaultKeySet = new Set(DEFAULT_FRONTMATTER_PROPERTY_ORDER);
  const configured = Array.isArray(propertyOrder)
    ? propertyOrder.filter((key) => {
        const trimmed = String(key || '').trim();
        return defaultKeySet.has(trimmed) || customKeySet.has(trimmed);
      })
    : [];

  return normalizeKeys([
    ...configured,
    ...DEFAULT_FRONTMATTER_PROPERTY_ORDER,
    ...customKeys,
  ]);
}

export function normalizeFrontmatterFieldAliases(
  fieldAliases: Record<string, unknown> | undefined
): Record<string, string> {
  if (!fieldAliases || typeof fieldAliases !== 'object') {
    return {};
  }

  const normalized: Record<string, string> = {};
  const defaultKeySet = new Set(DEFAULT_FRONTMATTER_PROPERTY_ORDER);

  for (const [rawSource, rawTarget] of Object.entries(fieldAliases)) {
    const source = String(rawSource || '').trim();
    const target = typeof rawTarget === 'string' ? rawTarget.trim() : '';

    if (!source || !target) continue;
    if (!defaultKeySet.has(source)) continue;
    if (FRONTMATTER_CORE_LOCKED_FIELD_SET.has(source)) continue;
    if (source === target) continue;
    if (FRONTMATTER_CORE_LOCKED_FIELD_SET.has(target)) continue;
    if (!FRONTMATTER_KEY_PATTERN.test(target)) continue;

    normalized[source] = target;
  }

  return normalized;
}

export interface FrontmatterCustomizationSettings {
  enabled: boolean;
  fieldVisibility: FrontmatterFieldVisibility;
  customProperties: CustomFrontmatterProperty[];
  fieldAliases?: Record<string, string>;
  propertyOrder?: string[];
  tagRoot?: string;
  tagOrganization?: ArchiveOrganizationMode;
  archiveTagRuleHistory?: ManagedArchiveTagRule[];
}

export const DEFAULT_FRONTMATTER_CUSTOMIZATION_SETTINGS: FrontmatterCustomizationSettings = {
  enabled: true,
  fieldVisibility: {
    authorDetails: true,
    engagement: true,
    aiAnalysis: true,
    externalLinks: true,
    location: true,
    subscription: true,
    seriesInfo: true,
    podcastInfo: true,
    reblogInfo: true,
    mediaMetadata: true,
    workflow: true,
  },
  customProperties: [],
  fieldAliases: {},
  propertyOrder: [...DEFAULT_FRONTMATTER_PROPERTY_ORDER],
  tagRoot: '',
  tagOrganization: 'flat',
  archiveTagRuleHistory: [],
};

export interface DeleteSyncSettings {
  outboundEnabled: boolean;
  inboundEnabled: boolean;
  confirmBeforeServerDelete: boolean;
}

export interface PendingArchiveDeleteEntry {
  archiveId: string;
  username: string;
  queuedAt: string;
  retryCount: number;
  lastAttemptAt?: string;
  lastError?: string;
  originalPath?: string;
}

/**
 * Local-deletion tombstone: the user deleted an archive note in the vault
 * but the deletion did NOT reach the server (outbound delete sync off, queue
 * overflow, "Keep on Server", or a terminal 403). Library sync and queue/WS
 * ingest must not re-import a matching server archive unless the server copy
 * was re-archived after the local deletion (`archivedAt > deletedAt`).
 */
export interface LocalArchiveDeleteTombstone {
  archiveId?: string;
  originalUrl?: string;
  username: string;
  deletedAt: string; // ISO 8601
}

/**
 * Queue entry for outbound composed-post sync (create or update).
 * Persisted in settings so it survives plugin restart.
 */
export interface PendingComposedPostSyncEntry {
  op: 'create' | 'update';
  filePath: string;
  clientPostId: string;
  /** Set after first successful create; required for update operations. */
  sourceArchiveId?: string;
  queuedAt: string;
  retryCount: number;
  lastAttemptAt?: string;
  lastError?: string;
}

export interface ArchiveLibrarySyncSettings {
  completedAt: string;
  resumeOffset: number;
  runAnchorTime: string;
  lastServerTime: string;
  lastStatus: 'idle' | 'running' | 'error' | 'completed';
  lastError: string;
}

/**
 * Pull-sync cursor for the `## Linked archives` managed section.
 *
 * `lastServerTime` is the `serverTime` returned by the most recent successful
 * `GET /api/user/archive-link-relations` page — fed back as `updatedAfter` on
 * the next pull (delta-sync convention, mirrors ArchiveLibrarySyncSettings).
 */
export interface LinkRelationsSyncSettings {
  lastServerTime?: string;
}

/**
 * Text-to-Speech settings for Reader Mode
 */
export interface PluginTTSSettings {
  /** Active TTS provider. */
  provider: PluginTTSProviderId;
  /** Speech rate (0.5 - 2.0). */
  speed: number;
  /** Selected voice identifier (provider-specific). */
  voiceId: string;
  /** Language override (BCP-47). Empty = auto-detect. */
  language: string;
  /** Enable sentence highlighting during playback. */
  highlightEnabled: boolean;
  /** Enable auto-scroll to follow highlighted sentence. */
  scrollSyncEnabled: boolean;
  /** Supertonic quality preset (FR-07). */
  supertonicQuality: 'fast' | 'balanced' | 'high';
}

export const DEFAULT_TTS_SETTINGS: PluginTTSSettings = {
  provider: 'azure',
  speed: 1.0,
  voiceId: '',
  language: '',
  highlightEnabled: true,
  scrollSyncEnabled: true,
  supertonicQuality: 'balanced',
};

/**
 * Durable summary of the most recent local→account archive import run.
 * Rendered in the settings "Local archives" section so the outcome survives
 * the transient completion Notice.
 * See .taskmaster/docs/prd-plugin-anonymous-local-mode.md (S4.8, S6).
 */
export interface LocalImportLastResult {
  at: string; // ISO timestamp of run completion
  imported: number;
  duplicates: number; // already on server; sourceArchiveId backfilled
  partialMedia: number; // archives created but with some media uploads failed
  failed: number; // items that could not be imported in this run
  remaining: number; // local-only notes still in the vault after the run
  stopReason: 'completed' | 'quota' | 'error';
}

export interface SocialArchiverSettings {
  // API Configuration
  workerUrl: string; // Cloudflare Worker URL for API

  // Authentication (Magic Link)
  authToken: string; // JWT auth token from magic link verification
  username: string; // Reserved username from signup
  email: string; // Verified email address
  isVerified: boolean; // Whether email/username is verified
  /**
   * Unique device identifier for multi-device support.
   * Per-device: persisted in localStorage via `DeviceScopedIdStorage`, NOT in
   * data.json (which travels across devices with vault sync). The in-memory
   * value is overlaid from localStorage in `loadSettings()` and stripped to
   * '' on every save.
   */
  deviceId: string;
  userAvatar: string; // Avatar URL for user-created posts (optional)

  // Anonymous (logged-out) local mode
  localClipCount: number; // clips received via op=clip; drives onboarding card state
  localImportLastResult?: LocalImportLastResult; // last local→account import summary
  /**
   * Auto-upload new browser clips to the account (PRD Phase C). Paid plans
   * only — each upload consumes monthly archive quota, so free users keep
   * the explicit import flow. Ignored while logged out.
   */
  autoUploadLocalClips: boolean;

  // Storage Settings
  archivePath: string;
  mediaPath: string;
  fileNameFormat: string;
  archiveOrganization: ArchiveOrganizationMode;

  // Feature Toggles
  autoArchive: boolean;
  downloadMedia: MediaDownloadMode;
  includeComments: boolean; // Include platform comments in archived notes (default: true)
  includeHashtagsAsObsidianTags: boolean; // Render extracted hashtags as Obsidian native tags (default: true)
  frontmatter: FrontmatterCustomizationSettings; // Frontmatter customization (field visibility + custom properties)

  // Privacy Settings
  anonymizeAuthors: boolean;

  // Author Profile Management Settings
  downloadAuthorAvatars: boolean; // Save author profile images locally (default: true)
  updateAuthorMetadata: boolean; // Track followers, posts count, bio on each archive (default: true)
  overwriteAuthorAvatar: boolean; // Replace local avatar if new URL is provided (default: false)

  // Tag Management
  tagDefinitions: TagDefinition[]; // User-defined tag definitions (name, color, sortOrder)
  mirrorArchiveTagsToObsidianTags: boolean; // Also write Social Archiver archiveTags into Obsidian's native tags field
  /** Write the collections a note is in to its `archiveCollections` property (prd-collections-obsidian-plugin O6). Off by default. */
  collectionPropertyMirror: boolean;
  pendingTagDeleteIds?: string[]; // Tag ids deleted locally but not yet confirmed deleted on the server (retried before each definition pull)
  pendingArchiveTagSyncs?: Record<string, string[]>; // archiveId → archiveTags the server last confirmed, for a local edit whose push failed (replayed before the startup tag backfill)
  savedProfileNotes?: Record<string, string>; // authorKey → savedAt whose profile note the saved-profile catch-up already wrote or found; it never writes that one again (deleted/moved notes stay gone)

  // Sharing Settings
  shareMode: ShareMode; // 'full' or 'preview' mode for shared posts
  sharePreviewLength: number; // Character limit for preview mode (default: 280)
  copyShareLinkAsReaderMode: boolean; // New share links are stored as Reader; links never carry #reader (default: true)

  // Advanced Settings
  requestTimeout: number;
  maxRetries: number;
  jobCheckInterval: number; // Background job check interval in milliseconds (default: 5 minutes)

  // Usage Tracking (synced from server)
  tier: UserTier; // User's subscription tier
  creditsUsed: number; // Credits consumed this month
  creditResetDate: string; // ISO date when credits will reset (first day of next month)
  byPlatform: Record<string, number>; // Archive count per platform (sourced from D1 user_archives)
  byCountry: Record<string, number>; // Credits by country
  timingByPlatform: Record<string, PlatformTiming>; // Performance metrics by platform
  billingUsage?: BillingUsageSummary; // Archive quota and billing status from /api/user/usage
  lastUsed: string; // Last archive timestamp

  // Timeline View Settings
  timelineSortBy: TimelineSortBy;
  defaultTimelineSortBy: TimelineSortBy;
  timelineSortOrder: 'newest' | 'oldest';
  timelineViewMode: TimelineViewMode;
  mosaicColumnWidth: number; // Mosaic view target column width in px (160-400, default 240)
  timelineFilters: TimelineFilterPreferences;
  enableLazyLoad: boolean; // Enable IntersectionObserver lazy loading (default: true)
  seriesCurrentEpisode: SeriesCurrentEpisodeState; // Track current episode per series (seriesId -> episode number)
  webtoonEpisodeSortOrder: 'asc' | 'desc'; // Episode list sort order: 'asc' (oldest first) or 'desc' (newest first)

  // Transcription Settings (Whisper)
  transcription: TranscriptionSettings;

  // AI Comment Settings
  aiComment: AICommentSettings;
  aiCommentPendingUploads: Record<string, LocalAICommentPendingUpload>;

  /** AI with the user's own API keys. Secret names only — keys live in SecretStorage. */
  byok: ByokSettings;

  // Text-to-Speech Settings
  tts: PluginTTSSettings;

  // Multi-Device Sync Settings
  enableServerPendingJobs: boolean; // Enable server-side pending job sync for cross-device recovery (default: true)
  /**
   * Registered sync client ID for multi-client sync.
   * Per-device: persisted in localStorage via `DeviceScopedIdStorage`, NOT in
   * data.json — a synced data.json would copy one device's client id onto
   * another, causing endless runtime-mismatch re-registration. Overlaid from
   * localStorage in `loadSettings()` and stripped to '' on every save.
   */
  syncClientId: string;

  /**
   * Set when the user explicitly disconnects this vault as a sync client
   * (Settings → Mobile sync → Disconnect). Blocks the automatic sync-client
   * registration that runs after a successful login, so a token-expiry
   * re-login cannot silently re-enable library sync. Cleared on any
   * successful registration (explicit Connect).
   */
  syncDisconnectedByUser: boolean;

  // Mobile Annotation Sync Settings
  /** Sync highlights and notes from mobile app to vault (opt-in beta, default: false) */
  enableMobileAnnotationSync: boolean;

  // Media Repair Settings
  /**
   * When a server `media_preserved` repair event arrives for an archive whose
   * note was deleted locally, recreate the note from the repaired media.
   * Default OFF (opt-in): repairs only patch existing notes' sentinel media
   * regions; deleted notes are left deleted unless this is enabled.
   */
  recreateLocallyDeletedNotesOnRepair: boolean;

  // Linked Archives Section Settings
  /**
   * Render a managed `## Linked archives` section (server archive_link_relations
   * → `[[wikilinks]]`) on synced archive notes, powering Obsidian graph view.
   * Default ON. Turning OFF stops all section writes + pull-sync + WS handling
   * but leaves existing sections in place.
   */
  enableLinkedArchivesSection: boolean;

  /** Pull-sync cursor for the Linked archives section. */
  linkRelationsSync?: LinkRelationsSyncSettings;

  /**
   * ISO timestamp of the last completed mention-wikilink backfill sweep
   * (informational; the version below is the actual gate).
   */
  mentionWikilinkBackfillDoneAt?: string;

  /**
   * Highest completed mention-wikilink backfill version. Bumped when the
   * token→wikilink conversion rules change in a way that requires re-rendering
   * annotation blocks that would otherwise never re-render (v2: unresolved
   * tokens are kept verbatim instead of being stripped to plain text).
   */
  mentionWikilinkBackfillVersion?: number;

  /**
   * ISO timestamp set once the one-time body link→wikilink backfill completed
   * (full relation pull re-sweep so pre-existing relations get the body
   * conversion pass). Unset/empty = pending; retried on foreground catch-up.
   */
  bodyWikilinkBackfillDoneAt?: string;

  /**
   * One-time migration marker: moves the legacy `locations` object-array out of
   * frontmatter (which Obsidian's Properties editor flags as invalid) and into
   * the hidden `%% sa:locations %%` body block. Bumped when the migration runs.
   */
  locationBodyBlockMigrationVersion?: number;

  /**
   * One-time full library reconcile marker for archive-state/delete drift.
   * This forces existing vault notes to re-read server `isBookmarked` and
   * apply server-deleted tombstones after fixes to degraded WS / startup delta
   * behavior.
   */
  archiveStateReconcileBackfillDoneAt?: string;
  archiveStateReconcileBackfillVersion?: number;
  /**
   * One-time commerce reconcile: bumped to PRODUCT_RECONCILE_BACKFILL_VERSION
   * once a full library sweep has pulled `productSource` and the product block
   * onto notes that predate commerce support.
   */
  productReconcileBackfillDoneAt?: string;
  productReconcileBackfillVersion?: number;
  /**
   * One-time place reconcile: bumped to LOCATION_RECONCILE_BACKFILL_VERSION once
   * a full library sweep has pulled server-owned place data onto notes whose
   * confirms happened while this client was closed.
   */
  locationReconcileBackfillDoneAt?: string;
  locationReconcileBackfillVersion?: number;
  /** Set once the library cursor was rewound to {@link MEDIA_MARKS_LIVE_AT} (see `migrateSettings`). */
  mediaMarksCursorRewound?: boolean;

  // Delete Sync Settings
  deleteSync: DeleteSyncSettings;
  pendingArchiveDeletes: PendingArchiveDeleteEntry[];
  localArchiveDeleteTombstones: LocalArchiveDeleteTombstone[];

  // Composed Post Sync Queue
  pendingComposedPostSyncs: PendingComposedPostSyncEntry[];
  /**
   * Username whose composed notes were moved onto two-way sync in this vault
   * (prd-plugin-my-posts-two-way-sync §5.6). Set only after a run with no
   * failed row; another account runs it again.
   */
  composedPostMigrationDoneFor?: string;
  /** Archived notes' `<` moved to `\<` in this vault (AngleBracketNoteRepairService). */
  angleBracketRepairDone?: boolean;

  // Archive Library Sync Settings
  archiveLibrarySync: ArchiveLibrarySyncSettings;

  // Release Notes Settings
  lastSeenVersion: string; // Last version user has seen release notes for
  showReleaseNotes: boolean; // Show release notes modal after updates (default: true)
  debugAlwaysShowReleaseNotes: boolean; // DEV: Always show release notes on load (default: false)

  // Today's review
  reviewStatusBar: boolean; // Show today's remaining review count in the status bar (default: true)

  // Naver Settings
  naverCookie: string; // Built from nidAut + nidSes (legacy, kept for API compatibility)
  nidAut: string; // NID_AUT cookie value
  nidSes: string; // NID_SES cookie value

  // Webtoon Streaming Settings
  webtoonStreaming: WebtoonStreamingSettings;
  webtoonStreamingNoticeShown: boolean; // Track if first-time streaming mode notice was shown

  // Reddit Sync Settings
  redditConnected: boolean; // Whether Reddit account is connected via OAuth
  redditUsername: string; // Connected Reddit username (e.g., "spez")
  redditSyncEnabled: boolean; // Whether automatic sync is enabled
  redditSyncFolder: string; // Folder for synced Reddit saved posts

  // Cross-Post Settings
  crossPostThreadsEnabled: boolean; // Remember Threads toggle state in PostComposer (default: false)

  // Author Notes Settings (Experimental)
  enableAuthorNotes: boolean; // Create vault-native author note files (default: false)
  authorNotesPath: string; // Folder for author note files (default: 'Social Authors')
  enableAuthorNoteLinks: boolean; // Add author-note wikilinks to archive note frontmatter
  authorNoteLinkAliasFormat: string; // Alias template for author-note wikilinks

  // Instagram Saved Import Settings (Experimental — PRD §12.1)
  /**
   * Gate for the Instagram Saved Posts import feature. When false:
   * - the "Import Instagram Saved Export" command is not registered
   * - the import ribbon icon is hidden
   * Default: false (experimental opt-in, parity with Chrome extension feature flag).
   */
  instagramImportEnabled: boolean;

  // Large Media Guard Settings
  /**
   * Prompt before downloading a top-level video larger than this size (MB)
   * during a foreground archive. 0 disables the prompt.
   * @default 100
   */
  largeVideoPromptThresholdMB: number;

  // In-App Notice Channel Settings
  /**
   * Per-id local dismiss state for the in-app notice channel.
   * Server-resolved notices whose id appears here are hidden from the
   * timeline banner stack on this device, except `sticky` notices which
   * ignore local dismissal entirely.
   *
   * Storage rules (PRD §Dismiss Persistence):
   *   - Notice ids only — never the payload bodies.
   *   - Capped at 200 ids; oldest entries are dropped first.
   *   - Set-merged on dismiss to mitigate last-writer-wins loss when
   *     multiple synced desktops dismiss different notices simultaneously.
   *
   * @default []
   */
  dismissedNoticeIds: string[];

  // View Location Settings
  viewLocationDefault: ViewLocation;
  timelineLocation: ViewLocationOverride;
  authorDetailLocation: ViewLocationOverride;
  /** @deprecated Use viewLocationDefault / timelineLocation instead */
  timelineOpenInMainTab?: boolean;
  /** @deprecated Use viewLocationDefault / authorDetailLocation instead */
  authorDetailOpenInMainTab?: boolean;
  /** @deprecated Use viewLocationDefault / timelineLocation instead */
  timelineLocationDesktop?: ViewLocation;
  /** @deprecated Use viewLocationDefault / timelineLocation instead */
  timelineLocationMobile?: ViewLocation;
  /** @deprecated Use viewLocationDefault / authorDetailLocation instead */
  authorDetailLocationDesktop?: ViewLocation;
  /** @deprecated Use viewLocationDefault / authorDetailLocation instead */
  authorDetailLocationMobile?: ViewLocation;

  // Legacy fields (deprecated but kept for migration)
  /** @deprecated Use authToken instead */
  apiKey?: string;
  /** @deprecated No longer used */
  licenseKey?: string;
  /** @deprecated Use creditsUsed with tier limits instead */
  creditsRemaining?: number;
}

export const DEFAULT_SETTINGS: SocialArchiverSettings = {
  // API Configuration
  workerUrl: API_ENDPOINT,

  // Authentication (Magic Link)
  authToken: '',
  username: '',
  email: '',
  isVerified: false,
  deviceId: '', // Will be generated on first run
  userAvatar: '', // No avatar by default

  // Anonymous (logged-out) local mode
  localClipCount: 0,
  autoUploadLocalClips: false,

  // Storage Settings
  archivePath: 'Social Archives',
  mediaPath: 'attachments/social-archives',
  fileNameFormat: '{published_date} - {author} - {title} ({short_id})',
  archiveOrganization: 'platform-year-month',

  // Feature Toggles
  autoArchive: false,
  downloadMedia: 'images-and-videos',
  includeComments: true, // Include platform comments by default
  includeHashtagsAsObsidianTags: true, // Render extracted hashtags as Obsidian native tags by default
  frontmatter: DEFAULT_FRONTMATTER_CUSTOMIZATION_SETTINGS,

  // Privacy Settings
  anonymizeAuthors: false,

  // Author Profile Management Settings
  downloadAuthorAvatars: true, // Enabled by default for offline access
  updateAuthorMetadata: true, // Enabled by default for author statistics
  overwriteAuthorAvatar: false, // Keep existing avatars by default

  // Tag Management
  tagDefinitions: [], // No tags by default
  mirrorArchiveTagsToObsidianTags: false, // Keep server-synced archive tags separate by default
  collectionPropertyMirror: false, // Notes stay untouched unless the user opts in
  pendingTagDeleteIds: [], // No unpushed tag deletions by default
  pendingArchiveTagSyncs: {}, // No unpushed archive tag edits by default

  // Sharing Settings
  shareMode: 'preview', // Default to preview mode for copyright safety
  sharePreviewLength: 280, // Twitter-like character limit (always includes platform link in preview)
  copyShareLinkAsReaderMode: true, // Default: new share links open in Reader

  // Advanced Settings
  requestTimeout: 30000,
  maxRetries: 3,
  jobCheckInterval: 300000, // 5 minutes (5 * 60 * 1000ms)

  // Usage Tracking (synced from server)
  tier: 'free',
  creditsUsed: 0,
  creditResetDate: new Date().toISOString(),
  byPlatform: {},
  byCountry: {},
  timingByPlatform: {},
  billingUsage: undefined,
  lastUsed: new Date().toISOString(),

  // Timeline View Settings
  timelineSortBy: 'published',
  defaultTimelineSortBy: 'published',
  timelineSortOrder: 'newest',
  timelineViewMode: 'timeline',
  mosaicColumnWidth: MOSAIC_COLUMN_WIDTH_DEFAULT,
  timelineFilters: createDefaultTimelineFilters(),
  enableLazyLoad: true, // Lazy loading enabled by default for performance
  seriesCurrentEpisode: {}, // Empty by default, populated as user navigates series
  webtoonEpisodeSortOrder: 'asc', // Default: oldest first (ascending episode numbers)

  // Transcription Settings (Whisper)
  transcription: {
    enabled: true,
    preferredVariant: 'auto',
    preferredModel: 'small',
    language: 'auto',
    customWhisperPath: undefined,
    batchMode: 'transcribe-only'
  },

  // AI Comment Settings
  aiComment: DEFAULT_AI_COMMENT_SETTINGS,
  aiCommentPendingUploads: {},

  byok: DEFAULT_BYOK_SETTINGS,

  // Text-to-Speech Settings
  tts: DEFAULT_TTS_SETTINGS,

  // Multi-Device Sync Settings
  enableServerPendingJobs: true, // Enabled by default for cross-device recovery
  syncClientId: '', // Empty until registered
  syncDisconnectedByUser: false, // Only set by an explicit user Disconnect

  // Mobile Annotation Sync Settings
  enableMobileAnnotationSync: true, // Phase 3: default ON; opt-out via UI (migration respects explicit false)

  // Media Repair Settings
  recreateLocallyDeletedNotesOnRepair: false, // opt-in: default OFF

  // Linked Archives Section Settings
  enableLinkedArchivesSection: true, // default ON; opt-out via UI (migration respects explicit false)
  linkRelationsSync: { lastServerTime: '' },

  // Delete Sync Settings
  deleteSync: {
    outboundEnabled: false, // Safety default: vault file deletions do NOT propagate to server
    inboundEnabled: true,
    confirmBeforeServerDelete: true,
  },
  pendingArchiveDeletes: [],
  localArchiveDeleteTombstones: [],

  // Composed Post Sync Queue
  pendingComposedPostSyncs: [],

  // Archive Library Sync Settings
  archiveLibrarySync: {
    completedAt: '',
    resumeOffset: 0,
    runAnchorTime: '',
    lastServerTime: '',
    lastStatus: 'idle',
    lastError: '',
  },

  // Release Notes Settings
  lastSeenVersion: '', // Empty for first-time users (will be set on first load)
  showReleaseNotes: true, // Show release notes by default
  debugAlwaysShowReleaseNotes: false, // DEV: Always show release notes on load

  // Today's review
  reviewStatusBar: true,

  // Naver Settings
  naverCookie: '', // Built from nidAut + nidSes
  nidAut: '', // Empty by default
  nidSes: '', // Empty by default

  // Webtoon Streaming Settings
  webtoonStreaming: {
    viewMode: 'stream-first', // Immediate loading via proxy (faster UX)
    backgroundDownload: true, // Save to vault for offline access
    prefetchNextEpisode: true, // Pre-load next episode for seamless transitions
    mobileDataSaver: false // Disabled by default, mobile-only feature
  },
  webtoonStreamingNoticeShown: false, // First-time notice not yet shown

  // Reddit Sync Settings
  redditConnected: false, // Not connected by default
  redditUsername: '', // Empty until connected
  redditSyncEnabled: false, // Sync disabled until user enables
  redditSyncFolder: 'Social Archives/Reddit Saved', // Default folder for Reddit saved posts

  // Cross-Post Settings
  crossPostThreadsEnabled: false, // Threads toggle off by default

  // Author Notes Settings (Experimental)
  enableAuthorNotes: false, // Disabled by default (experimental)
  authorNotesPath: 'Social Authors', // Default: outside archivePath
  enableAuthorNoteLinks: false, // Existing vaults remain unchanged until explicitly enabled
  authorNoteLinkAliasFormat: '{author}',

  // Instagram Saved Import Settings (Experimental — PRD §12.1)
  instagramImportEnabled: false, // Disabled by default (experimental)

  // Large Media Guard Settings
  largeVideoPromptThresholdMB: 100, // Prompt before downloading top-level videos larger than 100MB

  // In-App Notice Channel Settings
  dismissedNoticeIds: [], // Per-id local dismissals for the in-app notice channel

  // View Location Settings
  viewLocationDefault: 'sidebar',
  timelineLocation: 'default',
  authorDetailLocation: 'default',

  // Legacy fields (for migration compatibility)
  apiKey: '',
  licenseKey: '',
  creditsRemaining: 10
};

/**
 * Resolve a view location override against the default.
 */
export function resolveViewLocation(
  override: ViewLocationOverride,
  defaultLocation: ViewLocation,
): ViewLocation {
  return override === 'default' ? defaultLocation : override;
}

/**
 * Migrate legacy settings to new authentication structure
 * Handles backward compatibility for existing users
 *
 * @param settings - Current settings (may be legacy format)
 * @returns Migrated settings with all required fields
 */
/** When the server started storing video marks (D1 0227, 2026-12-11). */
export const MEDIA_MARKS_LIVE_AT = '2026-12-11T00:00:00.000Z';

export function migrateSettings(settings: Partial<SocialArchiverSettings>): SocialArchiverSettings {
  const migrated = { ...DEFAULT_SETTINGS, ...settings };
  // Record cast for accessing legacy/deprecated fields during migration without lint warnings
  const legacy = migrated as unknown as Record<string, unknown>;

  // Migrate legacy apiKey to authToken if authToken is empty
  if (!migrated.authToken && legacy['apiKey']) {
    migrated.authToken = legacy['apiKey'] as string;
  }

  // Ensure deviceId exists (generate if needed)
  if (!migrated.deviceId) {
    migrated.deviceId = generateDeviceId();
  }

  // Migrate legacy credit tracking
  if (typeof legacy['creditsRemaining'] === 'number' && migrated.creditsUsed === 0) {
    // Convert creditsRemaining to creditsUsed (inverse logic)
    const freeLimit = 10;
    migrated.creditsUsed = Math.max(0, freeLimit - legacy['creditsRemaining']);
  }

  // Initialize empty tracking objects if missing
  if (!migrated.byPlatform) migrated.byPlatform = {};
  if (!migrated.byCountry) migrated.byCountry = {};
  if (!migrated.timingByPlatform) migrated.timingByPlatform = {};

  // Set default tier if missing
  if (!migrated.tier) migrated.tier = 'free';

  // Ensure lastUsed timestamp exists
  if (!migrated.lastUsed) migrated.lastUsed = new Date().toISOString();

  if (!migrated.timelineViewMode) {
    migrated.timelineViewMode = 'timeline';
  }

  // Mosaic column width: falsy-guard + clamp to the valid slider range.
  if (
    typeof migrated.mosaicColumnWidth !== 'number' ||
    !Number.isFinite(migrated.mosaicColumnWidth)
  ) {
    migrated.mosaicColumnWidth = MOSAIC_COLUMN_WIDTH_DEFAULT;
  } else {
    migrated.mosaicColumnWidth = Math.min(
      MOSAIC_COLUMN_WIDTH_MAX,
      Math.max(MOSAIC_COLUMN_WIDTH_MIN, migrated.mosaicColumnWidth)
    );
  }

  if (!isTimelineSortBy(migrated.timelineSortBy)) {
    migrated.timelineSortBy = DEFAULT_SETTINGS.timelineSortBy;
  }
  if (!isTimelineSortBy(settings.defaultTimelineSortBy)) {
    migrated.defaultTimelineSortBy = isTimelineSortBy(settings.timelineSortBy)
      ? settings.timelineSortBy
      : DEFAULT_SETTINGS.defaultTimelineSortBy;
  }

  if (!migrated.timelineFilters) {
    migrated.timelineFilters = createDefaultTimelineFilters();
  } else {
    const hadActiveTab = 'activeTab' in migrated.timelineFilters && migrated.timelineFilters.activeTab;
    const defaults = createDefaultTimelineFilters();
    const persistedPlatforms = Array.isArray(migrated.timelineFilters.platforms)
      ? migrated.timelineFilters.platforms.filter((platform): platform is typeof TIMELINE_PLATFORM_IDS[number] =>
          TIMELINE_PLATFORM_IDS.includes(platform as typeof TIMELINE_PLATFORM_IDS[number])
        )
      : [];
    const mergedPlatforms = Array.from(new Set([...persistedPlatforms, ...TIMELINE_PLATFORM_IDS]));

    migrated.timelineFilters = {
      ...defaults,
      ...migrated.timelineFilters,
      platforms: mergedPlatforms,
      dateRange: {
        start: migrated.timelineFilters.dateRange?.start ?? defaults.dateRange.start,
        end: migrated.timelineFilters.dateRange?.end ?? defaults.dateRange.end
      }
    };

    if (!hadActiveTab) {
      migrated.timelineFilters.activeTab = migrated.timelineFilters.includeArchived ? 'all' : 'inbox';
    }
  }

  // Initialize transcription settings if missing (migration)
  if (!migrated.transcription) {
    migrated.transcription = DEFAULT_SETTINGS.transcription;
  } else {
    // Ensure all transcription fields exist with defaults
    migrated.transcription = {
      ...DEFAULT_SETTINGS.transcription,
      ...migrated.transcription
    };
  }

  // Initialize AI comment settings if missing (migration)
  if (!migrated.aiComment) {
    migrated.aiComment = DEFAULT_AI_COMMENT_SETTINGS;
  } else {
    // Merge with defaults to ensure all fields exist
    migrated.aiComment = {
      ...DEFAULT_AI_COMMENT_SETTINGS,
      ...migrated.aiComment,
      // Deep merge nested objects
      platformVisibility: {
        ...DEFAULT_AI_COMMENT_SETTINGS.platformVisibility,
        ...(migrated.aiComment.platformVisibility || {}),
      },
      vaultContext: {
        ...DEFAULT_AI_COMMENT_SETTINGS.vaultContext,
        ...(migrated.aiComment.vaultContext || {}),
      },
    };
  }

  migrated.byok = normalizeByokSettings(migrated.byok);

  // Initialize release notes settings if missing (migration)
  if (migrated.lastSeenVersion === undefined) {
    migrated.lastSeenVersion = '';
  }
  if (migrated.showReleaseNotes === undefined) {
    migrated.showReleaseNotes = true;
  }
  if (migrated.debugAlwaysShowReleaseNotes === undefined) {
    migrated.debugAlwaysShowReleaseNotes = false;
  }
  if (migrated.reviewStatusBar === undefined) {
    migrated.reviewStatusBar = true;
  }

  // Initialize series current episode state if missing (migration)
  if (!migrated.seriesCurrentEpisode) {
    migrated.seriesCurrentEpisode = {};
  }

  // Initialize Naver settings if missing (migration)
  if (migrated.naverCookie === undefined) {
    migrated.naverCookie = '';
  }
  if (migrated.nidAut === undefined) {
    migrated.nidAut = '';
  }
  if (migrated.nidSes === undefined) {
    migrated.nidSes = '';
  }

  // Migrate from old naverCookie format to separate fields
  if (migrated.naverCookie && (!migrated.nidAut || !migrated.nidSes)) {
    const nidAutMatch = migrated.naverCookie.match(/NID_AUT\s*=\s*([^;]+)/i);
    const nidSesMatch = migrated.naverCookie.match(/NID_SES\s*=\s*([^;]+)/i);
    if (nidAutMatch?.[1] && !migrated.nidAut) {
      migrated.nidAut = nidAutMatch[1].trim();
    }
    if (nidSesMatch?.[1] && !migrated.nidSes) {
      migrated.nidSes = nidSesMatch[1].trim();
    }
  }

  // Initialize webtoon streaming settings if missing (migration)
  if (!migrated.webtoonStreaming) {
    migrated.webtoonStreaming = DEFAULT_SETTINGS.webtoonStreaming;
  } else {
    // Merge with defaults to ensure all fields exist
    migrated.webtoonStreaming = {
      ...DEFAULT_SETTINGS.webtoonStreaming,
      ...migrated.webtoonStreaming
    };
  }

  // Initialize webtoon streaming notice shown flag if missing
  if (migrated.webtoonStreamingNoticeShown === undefined) {
    migrated.webtoonStreamingNoticeShown = false;
  }

  // Initialize Reddit sync settings if missing (migration)
  if (migrated.redditConnected === undefined) {
    migrated.redditConnected = false;
  }
  if (migrated.redditUsername === undefined) {
    migrated.redditUsername = '';
  }
  if (migrated.redditSyncEnabled === undefined) {
    migrated.redditSyncEnabled = false;
  }
  if (migrated.redditSyncFolder === undefined) {
    migrated.redditSyncFolder = DEFAULT_SETTINGS.redditSyncFolder;
  }

  // Initialize includeComments if missing (migration)
  if (migrated.includeComments === undefined) {
    migrated.includeComments = true;
  }

  // Initialize includeHashtagsAsObsidianTags if missing (migration)
  if (migrated.includeHashtagsAsObsidianTags === undefined) {
    migrated.includeHashtagsAsObsidianTags = true;
  }

  // Initialize archive organization mode if missing/invalid (migration)
  if (!isArchiveOrganizationMode(migrated.archiveOrganization)) {
    migrated.archiveOrganization = DEFAULT_SETTINGS.archiveOrganization;
  }

  // Migrate old fileNameFormat default to new token-based format
  if (migrated.fileNameFormat === '[YYYY-MM-DD] {platform}-{slug}-{shortId}') {
    migrated.fileNameFormat = DEFAULT_SETTINGS.fileNameFormat;
  }

  // Initialize frontmatter customization settings if missing (migration)
  if (!migrated.frontmatter) {
    migrated.frontmatter = {
      ...DEFAULT_FRONTMATTER_CUSTOMIZATION_SETTINGS,
      fieldVisibility: { ...DEFAULT_FRONTMATTER_CUSTOMIZATION_SETTINGS.fieldVisibility },
      customProperties: [],
      fieldAliases: {},
      propertyOrder: [...DEFAULT_FRONTMATTER_PROPERTY_ORDER],
      tagRoot: '',
      tagOrganization: DEFAULT_FRONTMATTER_CUSTOMIZATION_SETTINGS.tagOrganization,
      archiveTagRuleHistory: [],
    };
  } else {
    const normalizedCustomProperties = Array.isArray(migrated.frontmatter.customProperties)
      ? migrated.frontmatter.customProperties.map((property) => ({
          ...property,
          type: property.type || 'text',
          value: typeof property.value === 'string' ? property.value : '',
          template: typeof property.template === 'string' ? property.template : '',
          checked: property.checked === true,
          dateValue: typeof property.dateValue === 'string' ? property.dateValue : '',
          dateTimeValue: typeof property.dateTimeValue === 'string' ? property.dateTimeValue : '',
          enabled: property.enabled !== false,
        }))
      : [];

    migrated.frontmatter = {
      ...DEFAULT_FRONTMATTER_CUSTOMIZATION_SETTINGS,
      ...migrated.frontmatter,
      fieldVisibility: {
        ...DEFAULT_FRONTMATTER_CUSTOMIZATION_SETTINGS.fieldVisibility,
        ...(migrated.frontmatter.fieldVisibility || {}),
      },
      customProperties: normalizedCustomProperties,
      fieldAliases: normalizeFrontmatterFieldAliases(migrated.frontmatter.fieldAliases),
      propertyOrder: normalizeFrontmatterPropertyOrder(
        migrated.frontmatter.propertyOrder,
        normalizedCustomProperties
      ),
      tagRoot: typeof migrated.frontmatter.tagRoot === 'string'
        ? migrated.frontmatter.tagRoot
        : DEFAULT_FRONTMATTER_CUSTOMIZATION_SETTINGS.tagRoot,
      tagOrganization: isArchiveOrganizationMode(migrated.frontmatter.tagOrganization)
        ? migrated.frontmatter.tagOrganization
        : DEFAULT_FRONTMATTER_CUSTOMIZATION_SETTINGS.tagOrganization,
      archiveTagRuleHistory: normalizeArchiveTagRuleHistory(
        migrated.frontmatter.archiveTagRuleHistory
      ),
    };
  }

  migrated.enableAuthorNoteLinks = migrated.enableAuthorNoteLinks === true;
  migrated.authorNoteLinkAliasFormat = typeof migrated.authorNoteLinkAliasFormat === 'string'
    && migrated.authorNoteLinkAliasFormat.trim()
    ? migrated.authorNoteLinkAliasFormat
    : DEFAULT_SETTINGS.authorNoteLinkAliasFormat;

  // Initialize TTS settings if missing (migration)
  if (!migrated.tts) {
    migrated.tts = DEFAULT_TTS_SETTINGS;
  } else {
    // Clean up deprecated Azure key/region fields from older settings
    const ttsRaw = migrated.tts as unknown as Record<string, unknown>;
    const cleanTts = { ...ttsRaw };
    delete cleanTts.azureApiKey;
    delete cleanTts.azureRegion;
    delete cleanTts.azureVoiceByLang;
    migrated.tts = {
      ...DEFAULT_TTS_SETTINGS,
      ...cleanTts,
    };

    // Ensure supertonicQuality exists (FR-07 migration)
    if (!migrated.tts.supertonicQuality) {
      migrated.tts.supertonicQuality = 'balanced';
    }
  }

  // Initialize multi-client sync settings if missing (migration)
  if (migrated.syncClientId === undefined) {
    migrated.syncClientId = '';
  }
  if (!Array.isArray(migrated.pendingTagDeleteIds)) {
    migrated.pendingTagDeleteIds = [];
  }
  if (
    !migrated.pendingArchiveTagSyncs
    || typeof migrated.pendingArchiveTagSyncs !== 'object'
    || Array.isArray(migrated.pendingArchiveTagSyncs)
  ) {
    migrated.pendingArchiveTagSyncs = {};
  }
  if (!migrated.aiCommentPendingUploads || typeof migrated.aiCommentPendingUploads !== 'object') {
    migrated.aiCommentPendingUploads = {};
  }

  // Phase 3 migration: enableMobileAnnotationSync default ON.
  // Respect explicit opt-out (false) if the key is present in the raw settings;
  // if the key is absent (existing users without a persisted value), enable it.
  // This migration is idempotent — running it twice produces the same result
  // because once the key is written to settings, subsequent loads will see it.
  if (!('enableMobileAnnotationSync' in (settings as object))) {
    migrated.enableMobileAnnotationSync = true;
  } else if (migrated.enableMobileAnnotationSync === undefined) {
    // Key present but value is undefined (edge case) — default ON
    migrated.enableMobileAnnotationSync = true;
  }

  if (migrated.collectionPropertyMirror === undefined) {
    migrated.collectionPropertyMirror = false;
  }
  if (migrated.mirrorArchiveTagsToObsidianTags === undefined) {
    migrated.mirrorArchiveTagsToObsidianTags = false;
  }

  // Linked Archives section: default ON. Respect an explicit opt-out (false)
  // when the key is present; enable for existing users without a persisted
  // value. Idempotent — once written, subsequent loads see the key.
  if (!('enableLinkedArchivesSection' in (settings as object))) {
    migrated.enableLinkedArchivesSection = true;
  } else if (migrated.enableLinkedArchivesSection === undefined) {
    migrated.enableLinkedArchivesSection = true;
  }

  // Initialize linked-archives pull-sync cursor if missing (migration)
  if (migrated.linkRelationsSync === undefined || typeof migrated.linkRelationsSync !== 'object') {
    migrated.linkRelationsSync = { lastServerTime: '' };
  }

  // Initialize archive library sync settings if missing (migration)
  if (migrated.archiveLibrarySync === undefined) {
    migrated.archiveLibrarySync = DEFAULT_SETTINGS.archiveLibrarySync;
  }

  // ponytail: one-time rewind of the library cursor to when media marks went live. An older plugin
  // synced those archives and dropped `mediaMarks`, so their notes would never get the "Media marks"
  // list. A delta sweep from that day, not a full walk. Safe to delete once 4.14 is old news.
  if (!migrated.mediaMarksCursorRewound) {
    const sync = migrated.archiveLibrarySync;
    if (sync.lastServerTime && sync.lastServerTime > MEDIA_MARKS_LIVE_AT) {
      migrated.archiveLibrarySync = { ...sync, lastServerTime: MEDIA_MARKS_LIVE_AT };
    }
    migrated.mediaMarksCursorRewound = true;
  }

  // Initialize large-media guard threshold if missing (migration)
  if (
    migrated.largeVideoPromptThresholdMB === undefined ||
    migrated.largeVideoPromptThresholdMB === null ||
    typeof migrated.largeVideoPromptThresholdMB !== 'number' ||
    !Number.isFinite(migrated.largeVideoPromptThresholdMB) ||
    migrated.largeVideoPromptThresholdMB < 0
  ) {
    migrated.largeVideoPromptThresholdMB = DEFAULT_SETTINGS.largeVideoPromptThresholdMB;
  }

  // Initialize composed post sync queue if missing (migration)
  if (!Array.isArray(migrated.pendingComposedPostSyncs)) {
    migrated.pendingComposedPostSyncs = [];
  }

  // Initialize in-app notice channel dismiss state (migration).
  // Coerce to array of unique strings, then trim to the most recent 200
  // (drop from the head — oldest entries — to honor PRD §Dismiss Persistence).
  if (!Array.isArray(migrated.dismissedNoticeIds)) {
    migrated.dismissedNoticeIds = [];
  } else {
    const seen = new Set<string>();
    const normalized: string[] = [];
    for (const raw of migrated.dismissedNoticeIds) {
      if (typeof raw !== 'string') continue;
      const trimmed = raw.trim();
      if (!trimmed) continue;
      if (seen.has(trimmed)) continue;
      seen.add(trimmed);
      normalized.push(trimmed);
    }
    migrated.dismissedNoticeIds = normalized.length > 200
      ? normalized.slice(normalized.length - 200)
      : normalized;
  }

  // Migrate legacy view location settings to unified default + override model
  // Priority: new fields > v3.2.3 per-platform fields > v3.2.2 boolean fields
  if (!settings.viewLocationDefault) {
    if (legacy['timelineLocationDesktop']) {
      migrated.viewLocationDefault = legacy['timelineLocationDesktop'] as ViewLocation;
    } else if (legacy['timelineOpenInMainTab'] !== undefined) {
      migrated.viewLocationDefault = legacy['timelineOpenInMainTab'] ? 'main' : 'sidebar';
    }
  }
  if (!settings.timelineLocation) {
    if (legacy['timelineLocationDesktop'] && legacy['timelineLocationDesktop'] !== migrated.viewLocationDefault) {
      migrated.timelineLocation = legacy['timelineLocationDesktop'] as ViewLocation;
    }
  }
  if (!settings.authorDetailLocation) {
    if (legacy['authorDetailLocationDesktop']) {
      const adLoc = legacy['authorDetailLocationDesktop'] as ViewLocation;
      migrated.authorDetailLocation = adLoc === migrated.viewLocationDefault ? 'default' : adLoc;
    } else if (legacy['authorDetailOpenInMainTab'] !== undefined) {
      const adLoc: ViewLocation = legacy['authorDetailOpenInMainTab'] ? 'main' : 'sidebar';
      migrated.authorDetailLocation = adLoc === migrated.viewLocationDefault ? 'default' : adLoc;
    }
  }

  return migrated;
}

/**
 * Generate a unique device ID for this installation
 * Uses crypto.randomUUID() if available, otherwise fallback to timestamp-based ID
 */
function generateDeviceId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }

  // Fallback: timestamp + random string
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).substring(2, 15);
  return `device-${timestamp}-${random}`;
}

/**
 * Check if settings need migration
 *
 * @param settings - Settings to check
 * @returns true if migration is needed
 */
export function needsMigration(settings: Partial<SocialArchiverSettings>): boolean {
  // Check for missing new fields
  if (!settings.deviceId) return true;
  if (settings.tier === undefined) return true;
  if (settings.authToken === undefined && (settings as unknown as Record<string, unknown>)['apiKey']) return true;
  if (!settings.byPlatform) return true;
  if (!settings.byCountry) return true;
  if (!settings.timingByPlatform) return true;
  if (!settings.archiveOrganization) return true;
  if (!settings.frontmatter) return true;
  if (!settings.defaultTimelineSortBy) return true;

  return false;
}
