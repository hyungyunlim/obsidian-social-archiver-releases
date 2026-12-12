export interface ArchiveOptions {
  enableAI: boolean;
  downloadMedia: boolean;
  removeTracking: boolean;
  generateShareLink: boolean;
  deepResearch: boolean;
  includeComments?: boolean;             // Include platform comments in note (default: true)
  includeTranscript?: boolean;           // YouTube: include full transcript
  includeFormattedTranscript?: boolean;  // YouTube: include formatted transcript with timestamps
  comment?: string;                      // User's personal note/comment
  pinterestBoard?: boolean;              // Pinterest board URL handling
  naverCookie?: string;                  // Naver: cookie for private cafe access
}

export interface ArchiveResult {
  success: boolean;
  filePath?: string;
  shareUrl?: string;
  creditsUsed: number;
  error?: string;
}

export interface YamlFrontmatter {
  share: boolean;
  shareUrl?: string;
  sharePassword?: string;
  shareMode?: 'full' | 'preview'; // How to display shared post
  platform: string;
  // User-posted content fields (platform: 'post')
  postedAt?: string; // When the note was posted (YYYY-MM-DD HH:mm)
  originalPath?: string; // Original note path for duplicate detection
  author: string;
  authorUrl: string;
  /** Vault-local Obsidian wikilink to the matching author note. */
  authorNote?: string;
  originalUrl: string;
  published: string; // Original post date in YYYY-MM-DD HH:mm format
  archived: string; // Date when archived (YYYY-MM-DD format)
  lastModified: string; // YYYY-MM-DD format
  download_time?: number; // Time taken to archive in seconds
  archive?: boolean; // Whether the post is archived (hidden from timeline)
  comment?: string; // User's personal note/comment
  like?: boolean; // User's personal like (for sorting/filtering)
  hasTranscript?: boolean; // YouTube: has full transcript text
  hasFormattedTranscript?: boolean; // YouTube: has formatted transcript with timestamps
  videoId?: string; // YouTube video ID
  duration?: number; // YouTube video duration in seconds
  likes?: number; // Engagement metrics
  comments?: number;
  shares?: number;
  views?: number;
  tags: string[];
  archiveTags?: string[];
  ai_summary?: string;
  sentiment?: string;
  topics?: string[];
  subscribed?: boolean;       // true if post was auto-archived via subscription
  subscriptionId?: string;    // ID of the subscription that triggered this archive
  // Podcast-specific fields
  audioUrl?: string;          // Podcast episode audio URL
  audioSize?: number;         // Audio file size in bytes
  audioType?: string;         // Audio MIME type (e.g., audio/mpeg)
  episode?: number;           // Podcast episode number
  season?: number;            // Podcast season number
  subtitle?: string;          // Episode subtitle
  hosts?: string[];           // Podcast hosts
  guests?: string[];          // Podcast guests
  explicit?: boolean;         // Explicit content flag
  downloadedUrls?: string[];  // URLs that have been downloaded or declined (format: "downloaded:URL" or "declined:URL")
  // Brunch series/book fields (also used for episode in podcasts and webtoons)
  series?: string;            // Series/brunchbook/webtoon title
  seriesUrl?: string;         // Series/brunchbook/webtoon URL
  seriesId?: string;          // Series/brunchbook/webtoon ID
  totalEpisodes?: number;     // Total episodes in series
  // Note: episode field above is shared with podcasts
  // Webtoon-specific fields
  starScore?: number;         // Webtoon episode rating (0-10)
  genre?: string[];           // Webtoon genres (e.g., ["판타지", "액션"])
  ageRating?: string;         // Age rating (e.g., "15세 이용가")
  finished?: boolean;         // Is the series completed
  publishDay?: string;        // Publish day (e.g., "토요웹툰")
  commentCount?: number;      // Webtoon episode comment count
  // Whisper transcription fields
  transcribedUrls?: string[]; // Audio paths that have been transcribed or declined (format: "transcribed:path" or "declined:path")
  transcription?: {
    model: string;            // Whisper model used
    language: string;         // Detected/specified language
    duration: number;         // Audio duration in seconds
    transcribedAt: string;    // ISO timestamp of transcription
    processingTime: number;   // Processing time in ms
    hasWordTimestamps: boolean;
  };
  // Multi-language transcript fields
  transcriptionLanguage?: string;    // Original transcript language ISO code
  transcriptionModel?: string;       // Whisper model used for server/local transcript
  transcriptionDuration?: number;    // Audio/video duration in seconds
  transcriptionTime?: string;        // ISO timestamp of transcript completion
  transcriptionProcessingTime?: number; // Processing time in ms
  transcriptResultId?: string;       // Current server transcript result id
  transcriptResultIds?: string[];    // Completed transcript result markers
  transcriptLanguages?: string[];    // All available transcript language ISO codes (e.g., ['en', 'ko', 'ja'])
  transcriptLanguage?: string;       // Language of the original (unlabeled) transcript section (T10)
  transcriptDefaultLanguage?: string; // Tab opened first; written only when it differs from transcriptLanguage (L10)
  isArticle?: boolean;               // X article (long-form) post marker
  /**
   * Recognized publisher attribution (web archives only).
   * Slug from `shared/icons/publisher-lookup.ts`. Emitted only when the
   * worker resolves a known publisher from `originalUrl`.
   */
  publisher?: string;
  /**
   * Display name paired with `publisher`. Emitted alongside the slug for
   * surfaces that prefer to render the publisher name without re-resolving
   * the registry.
   */
  publisherName?: string;
  location?: string;
  latitude?: number;
  longitude?: number;
  coordinates?: string;
  locationSource?: string;
  locationExternalId?: string;
  locationAddress?: string;
  locationUrl?: string;
  locationCategory?: string;
  locationPlaceKind?: import('../shared/platforms/place-kinds').PlaceKind;
  locations?: Array<Record<string, unknown>>;
  locationCount?: number;
  /**
   * Normalized store host for a commerce archive ("gymshark.com",
   * "brand.naver.com/lgcaremall"). The Shopping view's grouping key; the full
   * snapshot lives in the `%% sa:product %%` body block.
   */
  productSource?: string;
  // Mobile Annotation Sync fields
  /** Stable server archive ID used as primary lookup key for annotation sync */
  sourceArchiveId?: string;
  /** Number of user notes attached to this archive in the mobile app */
  userNoteCount?: number;
  /** Conflict-safe server note revision used by fallback reconciliation. */
  notesRevision?: number;
  /** Number of text highlights attached to this archive in the mobile app */
  userHighlightCount?: number;
  /** True when at least one note, highlight or video/audio mark exists for this archive */
  hasAnnotations?: boolean;
  // Large Media Guard fields (see prd-large-media-guard.md)
  /**
   * True when the user intentionally removed top-level local media from this
   * note. Local attachments have been deleted and the main media section has
   * been rewritten to remote render/link form. Re-download is possible when
   * {@link mediaSourceUrls} is present.
   */
  mediaDetached?: boolean;
  /**
   * Skip the large-video threshold prompt for this archive on subsequent
   * foreground archive flows (e.g. after the user chose an explicit action).
   */
  mediaPromptSuppressed?: boolean;
  /**
   * Ordered list of top-level media source URLs for the main post. Preserved
   * so that detach/re-download can reconstruct the media section even after
   * local attachments have been removed. MVP: main post top-level media only.
   */
  mediaSourceUrls?: string[];
  /** Human-readable diagnostics for media candidate selection at archive time. */
  mediaSelection?: string[];
  [key: string]: unknown; // Allow custom fields
}

export interface ArchiveProgress {
  stage: 'fetching' | 'processing' | 'downloading' | 'saving' | 'complete';
  progress: number; // 0-100
  message: string;
}

export interface CreditUsage {
  basic: 1;
  withAI: 3;
  deepResearch: 5;
}
