import { Plugin, Notice, Platform as ObsidianPlatform, Events, TFile, TFolder, type WorkspaceLeaf, type BasesAllOptions } from 'obsidian';
import { SocialArchiverSettingTab } from './settings/SettingTab';
import { SocialArchiverSettings, DEFAULT_SETTINGS, API_ENDPOINT, migrateSettings, getVaultOrganizationStrategy, resolveViewLocation } from './types/settings';
import { WorkersAPIClient } from './services/WorkersAPIClient';
import { DeviceScopedIdStorage } from './services/DeviceScopedIdStorage';
import { ArchiveOrchestrator } from './services/ArchiveOrchestrator';
import { VaultManager } from './services/VaultManager';
import { MarkdownConverter } from './services/MarkdownConverter';
import { LinkPreviewExtractor } from './services/LinkPreviewExtractor';
import { PendingJobsManager, type PendingJob } from './services/PendingJobsManager';
import { CrawlJobTracker } from './services/CrawlJobTracker';
import { ArchiveJobTracker } from './services/ArchiveJobTracker';
import { RealtimeClient } from './services/RealtimeClient';
import { SubscriptionManager, type PendingPost } from './services/SubscriptionManager';
import { NaverSubscriptionPoller } from './services/NaverSubscriptionPoller';
import { BrunchSubscriptionPoller } from './services/BrunchSubscriptionPoller';
import { WebtoonSyncService } from './services/WebtoonSyncService';
import { AuthorAvatarService } from './services/AuthorAvatarService';
import { AuthorNoteService } from './services/AuthorNoteService';
import { TagStore } from './services/TagStore';
import { CollectionStore } from './services/collections/CollectionStore';
import { CollectionService } from './services/collections/CollectionService';
import { CollectionSyncService } from './plugin/sync/CollectionSyncService';
import { CollectionRealtimeListener } from './plugin/realtime/CollectionRealtimeListener';
import { CollectionActivityNotifier } from './plugin/collections/CollectionActivityNotifier';
import { CollectionUiActions } from './plugin/collections/CollectionUiActions';
import { CollectionPropertyMirror } from './plugin/collections/CollectionPropertyMirror';
import { writeCollectionBase } from './plugin/collections/CollectionBaseWriter';
import { registerCollectionCommands, registerCollectionFileMenu } from './plugin/collections/CollectionCommands';
import { toCollectionDisplayMode } from './services/collections/collectionDisplayMode';
import type { PostData, Platform } from './types/post';
import { ClipPayloadError } from './types/clip';
import { CLIP_BATCH_MAX_POST_COUNT, ClipBatchError, isValidClipBatchId } from './types/clip-batch';
import type { AuthorCatalogEntry } from './types/author-catalog';
import type { UserArchive } from './services/WorkersAPIClient';
import { TimelineView, VIEW_TYPE_TIMELINE } from './views/TimelineView';
import { AuthorDetailView, VIEW_TYPE_AUTHOR_DETAIL } from './views/AuthorDetailView';
import { MediaGalleryView, VIEW_TYPE_MEDIA_GALLERY } from './views/MediaGalleryView';
import { MediaGalleryView2, VIEW_TYPE_MEDIA_GALLERY_2 } from './views/MediaGalleryView2';
import { ArchiveModal } from './modals/ArchiveModal';
import { WebtoonArchiveModal } from './modals/WebtoonArchiveModal';
import { ReleaseNotesModal } from './modals/ReleaseNotesModal';
import { InstagramImportModal } from './modals/InstagramImportModal';
import type { ImportOrchestrator } from './types/import';
import { NaverWebtoonLocalService } from './services/NaverWebtoonLocalService';
import { currentLang, t } from './i18n';
import { showConfirmModal } from './utils/confirm-modal';
import {
  checkReleaseNotes,
  fetchReleaseNoteUpdates,
  toReleaseNoteLocale,
} from './plugin/release-notes/releaseNoteUpdates';
import { completeAuthentication, showAuthError, showAuthSuccess, refreshUserCredits, refreshUserBillingUsage, isAuthenticated, isPaidPlan } from './utils/auth';
import { showAccountRequiredNotice } from './utils/accountGate';
import {
  IMPORT_MODE_FRONTMATTER_KEY,
  IMPORT_MODE_LOCAL_ONLY,
  type LocalOnlyNoteRef,
} from './services/import/local/LocalArchiveScanner';
import { normalizeUrlForDedup } from './utils/url';

import { ProcessManager } from './services/ProcessManager';
import nodeRequire from './utils/nodeRequire';
import { buildExtendedPath } from './utils/ai-cli';
import { StandaloneCliDetector, type StandaloneCliDetection } from './utils/standalone-cli';
import {
  StandaloneCliExecutorSupervisor,
  type CliExecutorSnapshot,
} from './plugin/executor/StandaloneCliExecutorSupervisor';
import { cliExecutorConfigDir, vaultExecutorKey } from './plugin/executor/cliExecutorConfigDir';
import { YtDlpDetector } from './utils/yt-dlp';
import { detectPlatform } from '@/shared/platforms';
import type { TranscriptionResult } from './types/transcription';
import { TranscriptFormatter } from './services/markdown/formatters/TranscriptFormatter';
import { parseTranscriptSections } from './services/markdown/TranscriptSectionManager';
import { LocationBodyBlock } from './services/markdown/LocationBodyBlock';
import { ArchiveLocationSchema, type ArchiveLocation } from './types/archive-location';
import { BatchTranscriptionManager, type BatchTranscriptionManagerDeps } from './services/BatchTranscriptionManager';
import { BatchTranscriptionNotice } from './ui/BatchTranscriptionNotice';
import type { BatchMode, BatchStartOptions } from './types/batch-transcription';
import { EditorTTSController } from './services/tts/EditorTTSController';
import { FEATURE_EDITOR_TTS_ENABLED } from './shared/constants';
import { ArchiveLookupService } from './services/ArchiveLookupService';
import { ReviewFeature } from './plugin/review/ReviewFeature';
import { AnnotationSyncService } from './services/AnnotationSyncService';
import { AnnotationRenderer } from './services/AnnotationRenderer';
import { AnnotationSectionManager } from './services/AnnotationSectionManager';
import { HighlightBodyMarker } from './services/HighlightBodyMarker';
import { LinkRelationSyncService } from './plugin/sync/LinkRelationSyncService';
import { SyncRateLimitCoordinator } from './plugin/sync/SyncRateLimitCoordinator';
import { LinkedArchivesRenderer } from './services/LinkedArchivesRenderer';
import { LinkedArchivesSectionManager } from './services/LinkedArchivesSectionManager';
import { AnnotationFallbackPoller } from './services/AnnotationFallbackPoller';

// Extracted modules
import { registerCommands, registerEditorTTSMenu } from './plugin/commands/CommandRegistry';
import { CliRegistry } from './plugin/cli/CliRegistry';
import { ArchiveCliService } from './plugin/cli/ArchiveCliService';
import { RealtimeEventBridge, type WsProfileMetadataMessage } from './plugin/realtime/RealtimeEventBridge';
import { MobileSyncService } from './plugin/mobile/MobileSyncService';
import { SyncQueueConsumer } from './plugin/sync/SyncQueueConsumer';
import { LocalArchiveCoordinator } from './plugin/local-archive/LocalArchiveCoordinator';
import { MediaPathResolver } from './plugin/media/MediaPathResolver';
import { LargeMediaGuardService } from './plugin/media/LargeMediaGuardService';
import { DetachedMediaService } from './plugin/media/DetachedMediaService';
import { InlineImageLocalizer } from './plugin/media/InlineImageLocalizer';
import { createLogger } from './services/Logger';
import { LogLevel } from './types/logger';
import { PendingJobOrchestrator } from './plugin/jobs/PendingJobOrchestrator';
import { ArchiveCompletionService } from './plugin/jobs/ArchiveCompletionService';
import { ensureFolderExists as ensureFolderExistsUtil } from './plugin/utils/ensureFolderExists';
import { SubscriptionSyncService, type SyncSubscriptionResult } from './plugin/subscriptions/SubscriptionSyncService';
import { convertUserArchiveToPostData } from './plugin/mobile/UserArchiveConverter';
import { BatchGoogleMapsArchiver } from './plugin/jobs/BatchGoogleMapsArchiver';
import { PostShareService } from './plugin/session/PostShareService';
import { ArchiveLibrarySyncService, type ArchiveLibrarySyncMode } from './plugin/sync/ArchiveLibrarySyncService';
import { ArchiveDeleteSyncService } from './plugin/sync/ArchiveDeleteSyncService';
import { ComposedPostSyncService } from './plugin/sync/ComposedPostSyncService';
import { EditorPresence, isFileOpenInEditor } from './plugin/sync/composed/EditorPresence';
import { ComposedPostPullWriter } from './plugin/sync/composed/ComposedPostPullWriter';
import { ComposedConflictCopyWriter } from './plugin/sync/composed/ComposedConflictCopyWriter';
import { ComposedPostReconciler } from './plugin/sync/composed/ComposedPostReconciler';
import { ComposedPostMigrationService } from './plugin/sync/composed/ComposedPostMigrationService';
import { AngleBracketNoteRepairService } from './plugin/maintenance/AngleBracketNoteRepairService';
import { isComposedServerRow } from './plugin/sync/composed/composedNote';
import { getForegroundSyncDeferral } from './plugin/sync/foregroundSyncDeferral';
import { AnnotationOutboundService } from './plugin/sync/AnnotationOutboundService';
import { ArchiveTagOutboundService } from './plugin/sync/ArchiveTagOutboundService';
import { AuthorProfileOutboundService } from './plugin/sync/AuthorProfileOutboundService';
import { AuthorProfileSyncService } from './plugin/sync/AuthorProfileSyncService';
import { ProfileNoteWriter } from './plugin/profiles/ProfileNoteWriter';
import { SavedProfileNoteCatchUp } from './plugin/profiles/SavedProfileNoteCatchUp';
import { ArchiveStateSyncService } from './plugin/sync/ArchiveStateSyncService';
import { LocationFrontmatterSyncService } from './plugin/sync/LocationFrontmatterSyncService';
import { ProductFrontmatterSyncService } from './plugin/sync/ProductFrontmatterSyncService';
import { ArchiveStateOutboundService } from './plugin/sync/ArchiveStateOutboundService';
import { LikeStateSyncService } from './plugin/sync/LikeStateSyncService';
import { ShareStateSyncService } from './plugin/sync/ShareStateSyncService';
import { CommentStateSyncService } from './plugin/sync/CommentStateSyncService';
import { LikeStateOutboundService } from './plugin/sync/LikeStateOutboundService';
import { BulkArchiveActionAccumulator } from './plugin/sync/BulkArchiveActionAccumulator';
import { RemoteArchiveIngestService } from './plugin/sync/RemoteArchiveIngestService';
import {
  ArchiveStateBackfillService,
  type ArchiveStateBackfillResult,
} from './plugin/sync/ArchiveStateBackfillService';
import {
  ArchiveDeleteBackfillService,
  type ArchiveDeleteBackfillResult,
} from './plugin/sync/ArchiveDeleteBackfillService';
import { ArchiveTagBackfillService } from './plugin/sync/ArchiveTagBackfillService';
import { MediaPlaceholderGenerator } from './services/MediaPlaceholderGenerator';
import { NoticesService } from './services/NoticesService';
import { NoticeTelemetryService } from './services/NoticeTelemetryService';
import { createBillingEventsStore, type BillingEventsStore } from './stores/billingEventsStore';
import {
  createBillingEventNoticer,
  type BillingEventNoticer,
} from './plugin/billing/billingEventNoticer';
import { DesktopCapabilityReporter } from './plugin/ai-comment/DesktopCapabilityReporter';
import { AICommentJobProcessor } from './plugin/ai-comment/AICommentJobProcessor';
import { ByokService, setByokService } from './services/byok/ByokService';
import { clearPostChatSessions } from './services/byok/postChatSessions';
import { NoteMentionAsker, pluginNoteId, type NoteMentionChat } from './services/byok/NoteMentionAsker';
import { chatPanelOptionsFor } from './components/timeline/aiConversationEntries';
import { ByokKeyStore } from './services/byok/ByokKeyStore';
import { createObsidianByokStore } from './services/byok/ObsidianByokStore';
import { createObsidianByokTransport, fetchByokModelCatalog } from './services/byok/ObsidianByokTransport';
import { openByokConsentModal } from './modals/ByokConsentModal';
import { ByokResearchRunner, type DeepResearchRecord, type ResearchNoticeAction } from './services/byok/ByokResearchRunner';
import { pluginAICommentSaver, type AICommentTarget } from './services/ai-comment/AICommentSaver';
import { AICommentService } from './services/AICommentService';
import { PostDataParser } from './components/timeline/parsers/PostDataParser';
import { TranscriptionCapabilityReporter } from './plugin/transcription/TranscriptionCapabilityReporter';
import { TranscriptionJobProcessor, type PendingTranscriptUploadRecord } from './plugin/transcription/TranscriptionJobProcessor';
import { CaptionVariantSyncService } from './plugin/transcription/CaptionVariantSyncService';
import { UnifiedExecutorScheduler, createProcessorDispatch } from './plugin/executor/UnifiedExecutorScheduler';
import {
  BACKLOG_ERROR_BACKOFF_MAX_MS,
  BACKLOG_POLL_MS,
  createBacklogPoll,
  passthroughClaim,
} from './plugin/executor/UnifiedExecutorTransport';
import { LocalLockRegistry } from './plugin/locks/LocalLockRegistry';

// Import styles for Vite to process
import './styles/index.css';

const FOREGROUND_SYNC_CATCH_UP_DEBOUNCE_MS = 750;
const FOREGROUND_SYNC_CATCH_UP_USER_BUSY_RETRY_MS = 10_000;
const FOREGROUND_SYNC_CATCH_UP_MEDIA_MAX_DEFER_MS = 30 * 60 * 1000;
const FOREGROUND_SYNC_CATCH_UP_MIN_INTERVAL_MS = 30_000;
/** Least time between archive-tag catch-ups after WebSocket reconnects. */
const ARCHIVE_TAG_CATCH_UP_GAP_MS = 5 * 60 * 1000;
const ARCHIVE_LIBRARY_SYNC_MEDIA_RETRY_MS = 10_000;
const ARCHIVE_STATE_RECONCILE_BACKFILL_VERSION = 6;
/**
 * Forces exactly one full library reconcile so existing notes pick up commerce
 * data (`productSource` + the `%% sa:product %%` block).
 *
 * Needed because nothing else would ever walk them. The delta sweep only
 * returns archives the server has touched since `lastServerTime`, and it
 * refreshes `completedAt` on every run — so the 7-day staleness rule that
 * triggers a full sweep never fires again for an established vault. Without
 * this, commerce archived before the feature shipped would stay invisible in
 * Shopping forever.
 *
 * Bump only to force another full sweep on every user's next launch. It is
 * expensive: a complete paginated walk of the library per client.
 */
const PRODUCT_RECONCILE_BACKFILL_VERSION = 1;
/**
 * Forces one full library reconcile so existing notes converge on server-owned
 * place data.
 *
 * Same reasoning as the commerce gate above, and the same reason it is needed:
 * `ArchiveLibrarySyncService` documents the location reconcile as the catch-up
 * for place confirms made on other devices while this client was offline — but
 * that catch-up only runs during a full sweep, and a full sweep never happens
 * again once delta catch-up has refreshed `completedAt`. The live WS path covers
 * confirms made while Obsidian is open; nothing covered the rest.
 *
 * Bump to force another full sweep. Expensive: a complete paginated walk per
 * client.
 */
const LOCATION_RECONCILE_BACKFILL_VERSION = 1;
const ARCHIVE_RECONCILE_TOMBSTONE_START = '1970-01-01T00:00:00.000Z';
type ForegroundSyncCatchUpTrigger = 'focus' | 'visibilitychange' | 'online';

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

export default class SocialArchiverPlugin extends Plugin {
  settings: SocialArchiverSettings = DEFAULT_SETTINGS;
  private apiClient?: WorkersAPIClient;
  private reviewFeature?: ReviewFeature;
  private orchestrator?: ArchiveOrchestrator;

  /**
   * Per-device storage for `syncClientId`/`deviceId` (localStorage-backed).
   * These ids must NOT travel through vault-synced data.json — see
   * `DeviceScopedIdStorage` for the rationale. Lazily created so it is
   * available from the first `loadSettings()` call.
   */
  private _deviceIdStorage?: DeviceScopedIdStorage;
  private get deviceIdStorage(): DeviceScopedIdStorage {
    if (!this._deviceIdStorage) {
      this._deviceIdStorage = new DeviceScopedIdStorage(this.app);
    }
    return this._deviceIdStorage;
  }

  /** Ribbon icon element for the Instagram Saved import feature (PRD §12.1 gate). */
  private instagramImportRibbonEl: HTMLElement | null = null;

  /**
   * Lazily-instantiated Instagram Saved import orchestrator. Created on first
   * modal open so the core module's side-effects (state store, worker timer)
   * don't run for users who never use the feature.
   */
  private importOrchestrator?: ImportOrchestrator;

  /**
   * In-flight guard for the local→account import (PRD S4): the modal keeps
   * running after close, so concurrent runs would double-submit the same
   * notes. Set/cleared by ImportLocalArchivesModal around its run.
   */
  public localArchiveImportRunning = false;

  /**
   * In-flight guard for clip-batch inbox processing (PRD §5.3): one batch at
   * a time, shared between the `op=clip-batch` deep link and the inbox sweep
   * (startup + command). Concurrent triggers set `clipBatchSweepQueued` so a
   * follow-up sweep drains whatever they referred to as soon as the active
   * run finishes (PRD §5.3: "the deep-link handler queues a sweep if one is
   * already running").
   */
  private clipBatchRunning = false;
  /** Follow-up sweep requested while a clip-batch run was in flight. */
  private clipBatchSweepQueued = false;
  public linkPreviewExtractor!: LinkPreviewExtractor; // Link preview URL extractor
  private settingTab?: SocialArchiverSettingTab; // Settings tab reference for refresh
  public events: Events = new Events();
  public pendingJobsManager!: PendingJobsManager; // Pending jobs manager for async archiving
  private jobCheckInterval?: number; // Background job checker interval ID
  private realtimeClient?: RealtimeClient; // WebSocket client for real-time job updates
  private annotationFallbackPoller?: AnnotationFallbackPoller; // Public-WS fallback polling (§5.8)
  public processingJobs: Set<string> = new Set(); // Track jobs being processed to prevent concurrent processing
  public subscriptionManager?: SubscriptionManager; // Subscription management service
  private subscriptionManagerReadyPromise?: Promise<SubscriptionManager>; // Single-flight guard for startup/view restore races
  public naverPoller?: NaverSubscriptionPoller; // Naver Blog/Cafe local subscription poller
  public brunchPoller?: BrunchSubscriptionPoller; // Brunch local subscription poller
  public webtoonSyncService?: WebtoonSyncService; // Webtoon offline sync service
  private syncDebounceTimer?: number; // Debounce timer for subscription sync
  private isSyncingSubscriptions = false; // Track if sync is in progress
  private authorAvatarService?: AuthorAvatarService; // Author avatar download service
  private authorNoteService?: AuthorNoteService; // Author note CRUD service

  /** Public accessor for author note lookups (e.g., tooltip preview). */
  public getAuthorNoteService(): AuthorNoteService | undefined {
    return this.authorNoteService;
  }

  public async ensureSubscriptionManagerReady(): Promise<SubscriptionManager> {
    if (!this.settings.authToken) {
      throw new Error('Sign in before creating subscriptions.');
    }

    if (this.subscriptionManager?.isInitialized) {
      this.subscriptionManager.setAuthToken(this.settings.authToken);
      return this.subscriptionManager;
    }

    if (!this.subscriptionManagerReadyPromise) {
      this.subscriptionManagerReadyPromise = (async () => {
        if (!this.subscriptionManager) {
          this.subscriptionManager = new SubscriptionManager({
            apiBaseUrl: API_ENDPOINT,
            authToken: this.settings.authToken,
            enablePolling: false,
          });
        } else {
          this.subscriptionManager.setAuthToken(this.settings.authToken);
        }

        if (!this.subscriptionManager.isInitialized) {
          await this.subscriptionManager.initialize();
        }

        return this.subscriptionManager;
      })().finally(() => {
        this.subscriptionManagerReadyPromise = undefined;
      });
    }

    return this.subscriptionManagerReadyPromise;
  }
  private wsPostBatchTimer?: number; // Timer for batching WebSocket posts
  private recentlyArchivedUrls = new Set<string>(); // Dedup guard for ws:client_sync (tracks URLs archived locally)
  private pendingTimeouts = new Set<number>(); // Track setTimeout IDs for cleanup on unload
  private foregroundSyncCatchUpTimer?: number; // Debounced app foreground/resume catch-up timer
  private foregroundSyncCatchUpInFlight = false; // Single-flight guard for foreground catch-up
  private lastForegroundSyncCatchUpAt = 0; // Throttle frequent focus/visibility events
  private foregroundSyncMediaDeferredSince?: number; // Media playback can defer foreground catch-up for up to 30 minutes
  private archiveQueueLocks = new Set<string>(); // Dedup guard for archive submission race conditions
  private wsPostBatchCount = 0; // Count of posts in current batch
  private currentCrawlWorkerJobId?: string; // Track workerJobId for current profile crawl batch
  public crawlJobTracker!: CrawlJobTracker; // Profile crawl progress tracker
  public archiveJobTracker!: ArchiveJobTracker; // Archive progress tracker for banner UI
  public tagStore!: TagStore; // User-defined tag management
  /** Collections (prd-collections-obsidian-plugin): created once, re-scoped to the signed-in user on every init. */
  public collectionStore!: CollectionStore;
  public collectionSync!: CollectionSyncService;
  public collectionService!: CollectionService;
  public collectionUi!: CollectionUiActions;
  private collectionRealtimeListener?: CollectionRealtimeListener;
  private collectionPropertyMirror?: CollectionPropertyMirror;
  public batchTranscriptionManager: BatchTranscriptionManager | null = null;
  private batchTranscriptionNotice: BatchTranscriptionNotice | null = null;
  /**
   * Obsidian CLI registry (initialized in `onload()` after `initializeServices()`).
   * `undefined` when the host runtime predates Obsidian 1.12.2 — plugin still loads.
   */
  public cliRegistry?: CliRegistry;
  /**
   * Lazily-constructed CLI archive service. Single source of truth for
   * queue-mode PendingJob construction; also used by ArchiveModal so the
   * UI and the CLI build identical payloads. Created on first access.
   */
  private _archiveCliService?: ArchiveCliService;
  get archiveCliService(): ArchiveCliService {
    if (!this._archiveCliService) {
      this._archiveCliService = new ArchiveCliService(this);
    }
    return this._archiveCliService;
  }
  private readonly transcriptFormatter = new TranscriptFormatter();
  private editorTTSController?: EditorTTSController;
  private archiveLookupService?: ArchiveLookupService; // File lookup by sourceArchiveId / originalUrl

  /** Public accessor for archive file lookups (e.g., mention-link resolution). */
  public getArchiveLookupService(): ArchiveLookupService | undefined {
    return this.archiveLookupService;
  }
  private annotationSyncService?: AnnotationSyncService; // Mobile annotation sync orchestrator
  public linkRelationSyncService?: LinkRelationSyncService; // Managed `## Linked archives` section sync
  public annotationOutboundService?: AnnotationOutboundService; // Outbound comment → server sync
  private archiveTagOutboundService?: ArchiveTagOutboundService; // Outbound archiveTags → server sync
  /** When the archive-tag catch-up last started (0: not yet this session). */
  private archiveTagCatchUpAt = 0;
  private authorProfileOutboundService?: AuthorProfileOutboundService; // Outbound author note profile edits → server sync
  private archiveStateSyncService?: ArchiveStateSyncService; // Inbound isBookmarked → fm.archive sync
  private archiveStateOutboundService?: ArchiveStateOutboundService; // Outbound fm.archive → server isBookmarked sync
  private likeStateSyncService?: LikeStateSyncService; // Inbound isLiked → fm.like sync
  private likeStateOutboundService?: LikeStateOutboundService; // Outbound fm.like → server isLiked sync
  private shareStateSyncService?: ShareStateSyncService; // Inbound shareUrl → fm.share/fm.shareUrl sync
  private commentStateSyncService?: CommentStateSyncService; // Inbound hasCommentUpdate → managed `## 💬 Comments` section sync
  private locationFrontmatterSyncService?: LocationFrontmatterSyncService; // Inbound place confirms → location frontmatter (Places P3c)
  private productFrontmatterSyncService?: ProductFrontmatterSyncService; // Inbound commerce enrichment → product frontmatter + body block
  private bulkArchiveActionAccumulator?: BulkArchiveActionAccumulator; // Shared accumulator for batching outbound like/archive API calls
  private authorProfileSyncService?: AuthorProfileSyncService; // Inbound/startup synced author profile application
  private remoteArchiveIngestService?: RemoteArchiveIngestService; // Shared single-archive fetch+save for WS events
  private readonly localLockRegistry = new LocalLockRegistry();

  // Extracted module instances
  private realtimeEventBridge?: RealtimeEventBridge;
  private mobileSyncService?: MobileSyncService;
  private syncQueueConsumer?: SyncQueueConsumer;
  private localArchiveCoordinator?: LocalArchiveCoordinator;
  public archiveLibrarySyncService?: ArchiveLibrarySyncService;
  private mediaPathResolver!: MediaPathResolver;
  public largeMediaGuardService?: LargeMediaGuardService; // Large Media Guard prevention prompt (prd-large-media-guard.md)
  public detachedMediaService?: DetachedMediaService; // Large Media Guard remediation (detach/re-download)
  private inlineImageLocalizer?: InlineImageLocalizer; // Article body images → vault (prd-inline-image-preservation.md)
  private pendingJobOrchestrator?: PendingJobOrchestrator;
  private archiveCompletionService?: ArchiveCompletionService;
  private subscriptionSyncService?: SubscriptionSyncService;
  private batchGoogleMapsArchiver?: BatchGoogleMapsArchiver;
  private postShareService?: PostShareService;
  public archiveDeleteSyncService: ArchiveDeleteSyncService | null = null;
  /** Composer post outbound sync. One per plugin: the composer and the edit watcher share its queue pass, timers and fingerprints. */
  public composedPostSync?: ComposedPostSyncService;
  /** Which notes are open in an editor: composed-post pulls wait, pushes wait longer. */
  private composedPresence?: EditorPresence;
  /** Inbound two-way sync of composed posts (pull / conflict copy / hand to push). */
  private composedReconciler?: ComposedPostReconciler;
  /** One-time move of existing composed notes onto two-way sync, and the diverged-post actions. */
  public composedPostMigration?: ComposedPostMigrationService;
  private angleBracketNoteRepair?: AngleBracketNoteRepairService;
  private aiCommentCapabilityReporter?: DesktopCapabilityReporter;
  public aiCommentJobProcessor?: AICommentJobProcessor;
  /** AI with the user's own provider keys (also reachable via getByokService()). */
  public byokService?: ByokService;
  /** Quick and deep research saved as `research` AI comments; polls deep jobs this device started. */
  public byokResearchRunner?: ByokResearchRunner;
  /** "@Claude …" in a note: asks the AIs a saved note newly mentions; the answers reply under the note. */
  public noteMentionAsker?: NoteMentionAsker;
  /** `social-archiver executor` child that serves this vault instead of the built-in processor. */
  private cliExecutorSupervisor?: StandaloneCliExecutorSupervisor;
  private cliDelegationActive = false;
  private cliDetection: StandaloneCliDetection | null = null;
  private unifiedExecutorScheduler: UnifiedExecutorScheduler | null = null;
  private transcriptionCapabilityReporter?: TranscriptionCapabilityReporter;
  public transcriptionJobProcessor?: TranscriptionJobProcessor;
  public captionVariantSyncService?: CaptionVariantSyncService;

  /** In-app notice channel client (server-driven banner notifications). */
  public noticesService?: NoticesService;
  /** Best-effort analytics adapter for notice impression/CTA/dismiss. */
  public noticeTelemetry?: NoticeTelemetryService;

  /**
   * Plugin-owned billing-events store, populated by Phase B+C of
   * `.taskmaster/docs/prd-billing-lifecycle-notifications-plugin.md`.
   * The field is declared with definite-assignment so Phase D component
   * (BillingEventsSection.svelte) can typecheck against `BillingEventsStore`
   * while Phase B+C wires the actual implementation in `onload()`.
   */
  public billingEventsStore!: BillingEventsStore;

  /**
   * Plugin-session-only Notice dedupe for high-severity billing events.
   * Reset on logout alongside `billingEventsStore.clear()`.
   * PRD `.taskmaster/docs/prd-billing-lifecycle-notifications-plugin.md` §6.4.
   */
  private billingEventNoticer?: BillingEventNoticer;

  /**
   * Schedule a tracked setTimeout that will be auto-cleared on plugin unload.
   * Prevents memory leaks from orphaned timeout callbacks.
   */
  scheduleTrackedTimeout(callback: () => void, delay: number): number {
    const id = window.setTimeout(() => {
      this.pendingTimeouts.delete(id);
      callback();
    }, delay);
    this.pendingTimeouts.add(id);
    return id;
  }

  private registerForegroundSyncCatchUpHandlers(): void {
    if (typeof window !== 'undefined') {
      this.registerDomEvent(window, 'focus', () => {
        this.scheduleForegroundSyncCatchUp('focus');
      });

      this.registerDomEvent(window, 'online', () => {
        this.scheduleForegroundSyncCatchUp('online');
      });
    }

    if (typeof activeDocument !== 'undefined') {
      this.registerDomEvent(activeDocument, 'visibilitychange', () => {
        if (!activeDocument.hidden) {
          this.scheduleForegroundSyncCatchUp('visibilitychange');
        }
      });
    }
  }

  private scheduleForegroundSyncCatchUp(
    trigger: ForegroundSyncCatchUpTrigger,
    delayMs = FOREGROUND_SYNC_CATCH_UP_DEBOUNCE_MS,
  ): void {
    if (!this.settings.authToken || !this.settings.syncClientId) return;
    const doc = this.getActiveDomDocument();
    if (doc?.hidden) return;
    if (this.foregroundSyncCatchUpTimer !== undefined) return;

    this.foregroundSyncCatchUpTimer = this.scheduleTrackedTimeout(() => {
      this.foregroundSyncCatchUpTimer = undefined;
      void this.runForegroundSyncCatchUp(trigger);
    }, delayMs);
  }

  private async runForegroundSyncCatchUp(trigger: ForegroundSyncCatchUpTrigger): Promise<void> {
    if (this.foregroundSyncCatchUpInFlight) return;
    if (this.shouldDelayForegroundSyncCatchUp()) {
      this.scheduleForegroundSyncCatchUp(
        trigger,
        FOREGROUND_SYNC_CATCH_UP_USER_BUSY_RETRY_MS,
      );
      return;
    }

    const now = Date.now();
    if (now - this.lastForegroundSyncCatchUpAt < FOREGROUND_SYNC_CATCH_UP_MIN_INTERVAL_MS) {
      return;
    }

    if (!this.settings.authToken || !this.settings.syncClientId) return;

    this.lastForegroundSyncCatchUpAt = now;
    this.foregroundSyncCatchUpInFlight = true;

    try {
      console.debug('[Social Archiver] Foreground sync catch-up starting', { trigger });

      if (this.realtimeClient && !this.realtimeClient.isConnected()) {
        void this.realtimeClient.connect().catch((error) => {
          console.debug('[Social Archiver] Foreground WebSocket reconnect failed:', error);
        });
      }

      await this.runForegroundSyncStep('desktop executor capabilities', () =>
        this.refreshDesktopAICommentExecutor(`foreground-${trigger}`, {
          reconnectRealtime: this.realtimeClient?.getChannelMode() !== 'private',
        })
      );

      await this.runForegroundSyncStep('pending mobile sync queue', () =>
        this.syncQueueConsumer?.consume() ?? Promise.resolve()
      );

      await this.runForegroundSyncStep('subscription pending posts', () =>
        this.syncSubscriptionPosts(`foreground-${trigger}`).then(() => undefined)
      );

      await this.runForegroundSyncStep('author profile sync', async () => {
        await this.authorProfileSyncService?.syncAllFromServer();
        this.refreshTimelineView();
      });

      await this.runForegroundSyncStep('archive library delta catch-up', () =>
        this.archiveLibrarySyncService?.startDeltaSync('delta-catch-up') ?? Promise.resolve()
      );

      await this.runForegroundSyncStep('collections sync', async () => {
        await this.collectionSync?.performSync();
      });

      // After the library delta sync settles (local files exist/are up to date),
      // pull link-relation deltas and re-render `## Linked archives` sections.
      // Feature-gated + fail-soft inside the service.
      await this.runForegroundSyncStep('linked archives pull-sync', async () => {
        const relationSync = this.linkRelationSyncService;
        if (!relationSync) return;

        // One-time full re-sweep: relations that synced BEFORE the body
        // link→wikilink pass shipped sit behind the cursor and would never
        // re-apply. Clearing the cursor makes this pull re-render every
        // relation-touched archive (idempotent); the marker is stamped only
        // once the sweep repersisted a cursor (i.e. it actually completed).
        const needsBodyBackfill = !this.settings.bodyWikilinkBackfillDoneAt;
        if (needsBodyBackfill && this.settings.linkRelationsSync?.lastServerTime) {
          this.settings.linkRelationsSync.lastServerTime = '';
        }

        await relationSync.pullSync();

        if (needsBodyBackfill && this.settings.linkRelationsSync?.lastServerTime) {
          this.settings.bodyWikilinkBackfillDoneAt = new Date().toISOString();
          await this.saveSettings();
        }
      });

      // One-time backfill: annotation blocks rendered BEFORE the mention
      // token→wikilink conversion shipped still hold raw `socialarchiver://`
      // links (re-renders only fire on annotation changes, so untouched
      // archives never converge on their own). Re-sync those files once.
      await this.runForegroundSyncStep('mention wikilink backfill', () =>
        this.runMentionWikilinkBackfill()
      );

      // One-time LOCAL migration: relocate legacy `locations` object-arrays from
      // frontmatter (Obsidian flags them as invalid) into the hidden body block.
      await this.runForegroundSyncStep('location body-block migration', () =>
        this.runLocationBlockMigration()
      );
    } finally {
      this.foregroundSyncCatchUpInFlight = false;
    }
  }

  /**
   * One-time (per BACKFILL VERSION) sweep re-rendering the managed annotation
   * block of every annotated archive, so conversion-rule changes propagate to
   * blocks that would otherwise never re-render:
   *   v1 — convert stale raw `socialarchiver://` tokens to `[[wikilinks]]`.
   *   v2 — restore tokens that v1 wrongly stripped to plain text (unresolved
   *        mentions now KEEP the token; the timeline resolves it at render
   *        time — author mentions open the detail view from token params).
   *
   * The server's note content is the source of truth (raw tokens preserved
   * there), so a re-render always reconstructs the correct block. Idempotent
   * per archive; the version is stamped only when an API client exists so an
   * offline boot retries on the next foreground catch-up.
   */
  /** Expose the API client to services (e.g. TagStore server-delete push). */
  /** Today's review — the settings tab's Review section reads and flips it. */
  getReviewFeature(): ReviewFeature | undefined {
    return this.reviewFeature;
  }

  getApiClient(): WorkersAPIClient | undefined {
    return this.apiClient;
  }

  private async runMentionWikilinkBackfill(): Promise<void> {
    const BACKFILL_VERSION = 2;
    if (!this.settings.enableMobileAnnotationSync) return;
    if ((this.settings.mentionWikilinkBackfillVersion ?? 0) >= BACKFILL_VERSION) return;
    if (!this.annotationSyncService) return;
    if (!this.apiClient || !this.settings.authToken) return;

    const annotatedIds: string[] = [];
    const archivePath = this.settings.archivePath;
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (!file.path.startsWith(`${archivePath}/`)) continue;
      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
      const sourceArchiveId = fm?.sourceArchiveId as string | undefined;
      if (!sourceArchiveId) continue;
      if (!fm?.hasAnnotations && !(typeof fm?.userNoteCount === 'number' && fm.userNoteCount > 0)) continue;
      annotatedIds.push(sourceArchiveId);
    }

    if (annotatedIds.length > 0) {
      console.debug(`[Social Archiver] Mention wikilink backfill v${BACKFILL_VERSION}: re-syncing ${annotatedIds.length} archive(s)`);
      for (const archiveId of annotatedIds) {
        await this.annotationSyncService.resyncArchive(archiveId);
        await new Promise((resolve) => window.setTimeout(resolve, 400));
      }
    }

    this.settings.mentionWikilinkBackfillVersion = BACKFILL_VERSION;
    this.settings.mentionWikilinkBackfillDoneAt = new Date().toISOString();
    await this.saveSettings();
  }

  /**
   * One-time, LOCAL migration: move the legacy `locations` object-array out of
   * note frontmatter (Obsidian's Properties editor flags object-arrays as
   * invalid) and into the hidden `%% sa:locations %%` body block. No server call
   * — the array is already in the note. Idempotent + version-gated.
   */
  private async runLocationBlockMigration(): Promise<void> {
    const MIGRATION_VERSION = 1;
    if ((this.settings.locationBodyBlockMigrationVersion ?? 0) >= MIGRATION_VERSION) return;

    const archivePath = this.settings.archivePath;
    let migrated = 0;
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (!file.path.startsWith(`${archivePath}/`)) continue;
      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
      const legacy: unknown = fm?.['locations'];
      if (!Array.isArray(legacy) || legacy.length === 0) continue;

      const locations = (legacy as unknown[])
        .map((item) => ArchiveLocationSchema.safeParse(item))
        .filter((r): r is { success: true; data: ArchiveLocation } => r.success)
        .map((r) => r.data);

      try {
        if (locations.length > 0) {
          await this.app.vault.process(file, (content) => LocationBodyBlock.upsert(content, locations));
        }
        // Strip the object-array (and its count) from frontmatter regardless — an
        // all-invalid legacy array is just cleaned up.
        await this.app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
          delete frontmatter['locations'];
          delete frontmatter['locationCount'];
        });
        migrated += 1;
      } catch (error) {
        console.warn('[Social Archiver] Location block migration failed for', file.path,
          error instanceof Error ? error.message : String(error));
      }
    }

    if (migrated > 0) {
      console.debug(`[Social Archiver] Location block migration: moved ${migrated} note(s) to the body block`);
    }
    this.settings.locationBodyBlockMigrationVersion = MIGRATION_VERSION;
    await this.saveSettings();
  }

  private async runForegroundSyncStep(label: string, action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      console.warn(
        `[Social Archiver] Foreground catch-up step failed: ${label}`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  private getActiveDomDocument(): Document | null {
    if (typeof activeDocument !== 'undefined') return activeDocument;
    return null;
  }

  private shouldDelayForegroundSyncCatchUp(): boolean {
    const doc = this.getActiveDomDocument();
    if (!doc) return false;
    if (doc.hidden) return true;

    const deferral = getForegroundSyncDeferral(doc);
    if (!deferral.shouldDefer) {
      this.foregroundSyncMediaDeferredSince = undefined;
      return false;
    }

    if (deferral.reason !== 'media-playback') {
      this.foregroundSyncMediaDeferredSince = undefined;
      return true;
    }

    const now = Date.now();
    this.foregroundSyncMediaDeferredSince ??= now;
    if (now - this.foregroundSyncMediaDeferredSince < FOREGROUND_SYNC_CATCH_UP_MEDIA_MAX_DEFER_MS) {
      return true;
    }

    this.foregroundSyncMediaDeferredSince = undefined;
    return false;
  }

  private shouldDelayArchiveLibrarySyncForMediaPlayback(): boolean {
    const doc = this.getActiveDomDocument();
    if (!doc || doc.hidden) return false;

    return getForegroundSyncDeferral(doc).reason === 'media-playback';
  }

  private scheduleArchiveLibrarySyncWhenTimelineIdle(mode?: ArchiveLibrarySyncMode): void {
    this.scheduleTrackedTimeout((): void => {
      void this.startArchiveLibrarySyncWhenTimelineIdle(mode);
    }, ARCHIVE_LIBRARY_SYNC_MEDIA_RETRY_MS);
  }

  private scheduleArchiveStateReconcileBackfillWhenTimelineIdle(): void {
    this.scheduleTrackedTimeout((): void => {
      void this.startArchiveStateReconcileBackfillWhenTimelineIdle();
    }, ARCHIVE_LIBRARY_SYNC_MEDIA_RETRY_MS);
  }

  private async startArchiveLibrarySyncWhenTimelineIdle(mode?: ArchiveLibrarySyncMode): Promise<void> {
    if (this.shouldDelayArchiveLibrarySyncForMediaPlayback()) {
      console.debug('[Social Archiver] [LibrarySync] Deferring auto-start while timeline media is playing');
      this.scheduleArchiveLibrarySyncWhenTimelineIdle(mode);
      return;
    }

    await this.archiveDeleteSyncService?.flushPendingDeletes();
    await this.archiveLibrarySyncService?.startSync(mode);
    await this.completeArchiveStateReconcileBackfillIfCompleted();
    await this.completeProductReconcileBackfillIfCompleted();
    await this.completeLocationReconcileBackfillIfCompleted();
  }

  private async startArchiveStateReconcileBackfillWhenTimelineIdle(): Promise<void> {
    if (this.shouldDelayArchiveLibrarySyncForMediaPlayback()) {
      console.debug('[Social Archiver] [LibrarySync] Deferring archive-state reconcile backfill while timeline media is playing');
      this.scheduleArchiveStateReconcileBackfillWhenTimelineIdle();
      return;
    }

    await this.archiveDeleteSyncService?.flushPendingDeletes();
    if (this.settings.archiveLibrarySync) {
      this.settings.archiveLibrarySync.resumeOffset = 0;
      this.settings.archiveLibrarySync.runAnchorTime = '';
      await this.saveSettingsPartial({}, { reinitialize: false, notify: false });
    }
    await this.archiveLibrarySyncService?.startSync('manual-reconcile');
    await this.completeArchiveStateReconcileBackfillIfCompleted();
    await this.completeProductReconcileBackfillIfCompleted();
    await this.completeLocationReconcileBackfillIfCompleted();
  }

  private needsArchiveStateReconcileBackfill(): boolean {
    return (this.settings.archiveStateReconcileBackfillVersion ?? 0) <
      ARCHIVE_STATE_RECONCILE_BACKFILL_VERSION;
  }

  private needsProductReconcileBackfill(): boolean {
    return (this.settings.productReconcileBackfillVersion ?? 0) <
      PRODUCT_RECONCILE_BACKFILL_VERSION;
  }

  private needsLocationReconcileBackfill(): boolean {
    return (this.settings.locationReconcileBackfillVersion ?? 0) <
      LOCATION_RECONCILE_BACKFILL_VERSION;
  }

  /**
   * Stamp the commerce backfill once a full sweep has actually finished.
   *
   * Gated on `phase === 'completed'` so an aborted or errored run retries on the
   * next launch rather than marking the back catalogue healed when it is not.
   */
  private async completeProductReconcileBackfillIfCompleted(): Promise<void> {
    if (this.archiveLibrarySyncService?.getState().phase !== 'completed') return;
    if (!this.needsProductReconcileBackfill()) return;

    this.settings.productReconcileBackfillVersion = PRODUCT_RECONCILE_BACKFILL_VERSION;
    this.settings.productReconcileBackfillDoneAt = new Date().toISOString();
    await this.saveSettingsPartial({}, { reinitialize: false, notify: false });
  }

  /**
   * Stamp the place backfill once a full sweep has actually finished. Gated on
   * `phase === 'completed'` so an aborted run retries rather than marking the
   * back catalogue healed when it is not.
   */
  private async completeLocationReconcileBackfillIfCompleted(): Promise<void> {
    if (this.archiveLibrarySyncService?.getState().phase !== 'completed') return;
    if (!this.needsLocationReconcileBackfill()) return;

    this.settings.locationReconcileBackfillVersion = LOCATION_RECONCILE_BACKFILL_VERSION;
    this.settings.locationReconcileBackfillDoneAt = new Date().toISOString();
    await this.saveSettingsPartial({}, { reinitialize: false, notify: false });
  }

  private async completeArchiveStateReconcileBackfillIfCompleted(): Promise<void> {
    if (this.archiveLibrarySyncService?.getState().phase !== 'completed') return;
    if (!this.needsArchiveStateReconcileBackfill()) return;
    if (!await this.reconcileArchiveStatesFromServer('backfill')) return;
    if (!await this.reconcileServerDeletedArchivesForBackfill()) return;

    this.settings.archiveStateReconcileBackfillVersion = ARCHIVE_STATE_RECONCILE_BACKFILL_VERSION;
    this.settings.archiveStateReconcileBackfillDoneAt = new Date().toISOString();
    await this.saveSettingsPartial({}, { reinitialize: false, notify: false });
  }

  async reconcileArchiveStatesFromServer(
    trigger: 'backfill' | 'cli-sync' | 'manual' = 'manual',
  ): Promise<ArchiveStateBackfillResult | null> {
    if (!this.apiClient || !this.archiveStateSyncService) {
      console.warn('[Social Archiver] [ArchiveStateBackfill] Skipped: services not ready', {
        trigger,
      });
      return null;
    }

    try {
      const service = new ArchiveStateBackfillService({
        app: this.app,
        apiClient: () => this.apiClient,
        reconcileArchiveState: async (file, archiveId, isBookmarked) => {
          await this.localLockRegistry.withLocks(
            [
              { kind: 'archiveMaterialization', archiveId },
              { kind: 'markdownWrite', archiveId },
            ],
            () => this.archiveStateSyncService!.reconcileFromLibrarySync(
              file,
              archiveId,
              isBookmarked,
            ),
          );
        },
        reconcileShareState: async (file, archiveId, shareUrl) => {
          const service = this.shareStateSyncService;
          if (!service) return;
          await this.localLockRegistry.withLocks(
            [
              { kind: 'archiveMaterialization', archiveId },
              { kind: 'markdownWrite', archiveId },
            ],
            () => service.reconcileFromLibrarySync(file, archiveId, shareUrl),
          );
        },
      });

      const result = await service.reconcileFromServer();
      console.debug('[Social Archiver] [ArchiveStateBackfill] Result', {
        trigger,
        ...result,
      });
      return result.failedCount === 0 ? result : null;
    } catch (error) {
      console.warn('[Social Archiver] [ArchiveStateBackfill] Failed', {
        trigger,
        error,
      });
      return null;
    }
  }

  /**
   * Pull archive→tag mappings created on other clients into the vault.
   *
   * Tag definitions sync on their own, but the mappings only ever arrived via
   * the live `archive_tags_updated` event — tags added or removed on mobile
   * while Obsidian was closed never reached the note. Additive for active
   * mappings; per-archive removals apply via server tombstones (feedback #131).
   */
  /**
   * Tag definitions (merged into local ones with colors), the outbound name→id
   * cache, then the archive-tag mappings: definitions first, the backfill
   * resolves mapping tag ids through them.
   */
  private async catchUpArchiveTags(): Promise<void> {
    const apiClient = this.apiClient;
    if (!apiClient) return;
    this.archiveTagCatchUpAt = Date.now();
    await this.tagStore.pullTagDefinitionsFromServer(apiClient);
    const defs = this.tagStore.getTagDefinitions();
    this.archiveTagOutboundService?.rebuildTagCache(defs.map(d => ({ id: d.id, name: d.name })));
    await this.reconcileArchiveTagsFromServer();
  }

  /**
   * After a WebSocket reconnect. Never before the startup pass (it covers the
   * first connect) and at most every 5 minutes: one full mappings GET each.
   * ponytail: a fixed 5-minute gap; a persisted delta cursor if reconnects get frequent.
   */
  private catchUpArchiveTagsAfterReconnect(): Promise<void> {
    if (!this.archiveTagCatchUpAt || Date.now() - this.archiveTagCatchUpAt < ARCHIVE_TAG_CATCH_UP_GAP_MS) {
      return Promise.resolve();
    }
    return this.catchUpArchiveTags();
  }

  async reconcileArchiveTagsFromServer(): Promise<void> {
    const archiveLookup = this.archiveLookupService;
    if (!this.apiClient || !archiveLookup) return;

    try {
      const service = new ArchiveTagBackfillService({
        app: this.app,
        apiClient: () => this.apiClient,
        archiveLookup,
        tagStore: this.tagStore,
        getSettings: () => this.settings,
        archiveTagOutbound: () => this.archiveTagOutboundService,
        withArchiveWriteLocks: (archiveId, fn) => this.localLockRegistry.withLocks(
          [
            { kind: 'archiveMaterialization', archiveId },
            { kind: 'markdownWrite', archiveId },
          ],
          fn,
        ),
      });

      const result = await service.reconcileFromServer();
      if (result.updatedCount > 0) {
        this.refreshTimelineView();
      }
    } catch (error) {
      console.warn('[Social Archiver] [ArchiveTagBackfill] Failed', { error });
    }
  }

  private async reconcileServerDeletedArchivesForBackfill(): Promise<boolean> {
    if (!this.settings.deleteSync?.inboundEnabled) {
      console.debug('[Social Archiver] [LibrarySync] Skipping deleted-archive reconcile because inbound delete sync is disabled');
      return true;
    }

    return await this.reconcileDeletedArchivesFromServer('backfill') !== null;
  }

  async reconcileDeletedArchivesFromServer(
    trigger: 'backfill' | 'cli-sync' | 'manual' = 'manual',
  ): Promise<ArchiveDeleteBackfillResult | null> {
    if (!this.settings.deleteSync?.inboundEnabled) {
      console.debug('[Social Archiver] [ArchiveDeleteBackfill] Skipping because inbound delete sync is disabled', {
        trigger,
      });
      return null;
    }

    if (!this.apiClient || !this.archiveDeleteSyncService) {
      console.warn('[Social Archiver] [ArchiveDeleteBackfill] Skipped: services not ready', {
        trigger,
      });
      return null;
    }

    try {
      const service = new ArchiveDeleteBackfillService({
        app: this.app,
        apiClient: () => this.apiClient,
        updatedAfter: ARCHIVE_RECONCILE_TOMBSTONE_START,
        handleDeletedFile: (file, archiveId) =>
          this.archiveDeleteSyncService!.handleInboundDeleteFile(file, archiveId, 'delta'),
      });

      const result = await service.reconcileFromServer();
      console.debug('[Social Archiver] [ArchiveDeleteBackfill] Result', {
        trigger,
        ...result,
      });
      return result.failedCount === 0 ? result : null;
    } catch (error) {
      console.warn('[Social Archiver] [ArchiveDeleteBackfill] Failed', {
        trigger,
        error,
      });
      return null;
    }
  }

  private currentObsidianRuntime(): 'desktop' | 'mobile' {
    return ObsidianPlatform.isMobile ? 'mobile' : 'desktop';
  }

  private syncClientRuntime(client: { settings?: Record<string, unknown> } | undefined): 'desktop' | 'mobile' | 'unknown' {
    const runtime = client?.settings?.runtime;
    return runtime === 'desktop' || runtime === 'mobile' ? runtime : 'unknown';
  }

  private reconnectRealtimeClient(): void {
    if (!this.realtimeClient) return;
    if (this.realtimeClient.isConnected() || this.realtimeClient.isConnecting()) return;
    this.realtimeClient.disconnect();
    void this.realtimeClient.connect().catch((error) => {
      console.debug('[Social Archiver] Realtime reconnect failed:', error);
    });
  }

  // --- Standalone CLI delegation ------------------------------------------
  //
  // cli-runtime (the desktop app's and the standalone CLI's executor) is the
  // one local-AI implementation; this plugin's own processor is a port that
  // drifts. When `social-archiver` 0.1.15+ is installed, a `social-archiver
  // executor --watch` child serves this vault — every provider it has,
  // Apple Intelligence included — and the built-in processor stays off.

  getCliExecutorSnapshot(): CliExecutorSnapshot | null {
    return this.cliExecutorSupervisor?.getSnapshot() ?? null;
  }

  getCliDetection(): StandaloneCliDetection | null {
    return this.cliDetection;
  }

  isCliDelegationActive(): boolean {
    return this.cliDelegationActive;
  }

  /** Settings tab "refresh": re-detect the CLI and re-decide who executes. */
  async refreshCliExecutor(): Promise<void> {
    StandaloneCliDetector.resetCache();
    await this.refreshDesktopAICommentExecutor('cli-refresh', { reconnectRealtime: true });
  }

  private async reconcileCliDelegation(reason: string): Promise<boolean> {
    if (ObsidianPlatform.isMobile) return false;
    const ai = this.settings.aiComment;
    const token = this.settings.authToken;
    const wanted = ai.enabled && ai.useStandaloneCli && typeof token === 'string' && token.length > 0;
    if (!wanted) {
      await this.stopCliExecutor();
      return false;
    }
    let detection: StandaloneCliDetection;
    try {
      detection = await StandaloneCliDetector.detect({ overridePath: ai.standaloneCliPath });
    } catch (error) {
      console.warn('[Social Archiver] standalone CLI detection failed', error);
      detection = { available: false, path: null, version: null, supported: false };
    }
    this.cliDetection = detection;
    if (!detection.available || !detection.supported || !detection.path) {
      await this.stopCliExecutor();
      return false;
    }
    try {
      const os = nodeRequire('os') as typeof import('os');
      const homedir = os.homedir();
      const supervisor = this.ensureCliSupervisor(homedir);
      await supervisor.start({
        binaryPath: detection.path,
        token,
        configDir: cliExecutorConfigDir({
          platform: process.platform,
          homedir,
          env: process.env,
          vaultKey: vaultExecutorKey(this.app.vault.getName(), this.settings.syncClientId),
        }),
        outputLanguage: ai.outputLanguage ?? 'auto',
      });
    } catch (error) {
      console.warn('[Social Archiver] could not start the standalone CLI executor; using the built-in one', error);
      await this.stopCliExecutor();
      return false;
    }
    if (!this.cliDelegationActive) {
      console.debug('[Social Archiver] AI executor delegated to social-archiver CLI', {
        reason,
        version: detection.version,
        path: detection.path,
      });
    }
    this.cliDelegationActive = true;
    return true;
  }

  private async stopCliExecutor(): Promise<void> {
    this.cliDelegationActive = false;
    await this.cliExecutorSupervisor?.stop();
  }

  private ensureCliSupervisor(homedir: string): StandaloneCliExecutorSupervisor {
    if (this.cliExecutorSupervisor) return this.cliExecutorSupervisor;
    const { spawn } = nodeRequire('child_process') as typeof import('child_process');
    this.cliExecutorSupervisor = new StandaloneCliExecutorSupervisor({
      spawn: (file, args, options) => spawn(file, args, options),
      schedule: (cb, delay) => this.scheduleTrackedTimeout(cb, delay),
      clearSchedule: (handle) => {
        window.clearTimeout(handle as number);
        this.pendingTimeouts.delete(handle as number);
      },
      now: () => Date.now(),
      env: process.env,
      extendedPath: buildExtendedPath(process.platform, homedir, process.env.PATH ?? ''),
      registerProcess: (child) =>
        ProcessManager.register(child as unknown as import('child_process').ChildProcess, 'ai-comment', 'social-archiver executor'),
      log: (level, message, data) => {
        const line = `[Social Archiver] CLI executor: ${message}`;
        if (level === 'error') console.error(line, data);
        else if (level === 'warn') console.warn(line, data);
        else console.debug(line, data);
      },
    });
    return this.cliExecutorSupervisor;
  }

  private async refreshDesktopAICommentExecutor(
    reason: string,
    options: { reconnectRealtime?: boolean } = {},
  ): Promise<void> {
    if (ObsidianPlatform.isMobile) return;
    if (!this.apiClient || !this.settings.authToken || !this.settings.syncClientId) return;

    this.apiClient.setClientId(this.settings.syncClientId);
    // Decide who executes BEFORE advertising: the reporter reads
    // cliDelegationActive and the processor refuses to start while delegated.
    await this.reconcileCliDelegation(reason);
    await this.aiCommentCapabilityReporter?.refreshNow();
    await this.transcriptionCapabilityReporter?.refreshNow();
    this.startUnifiedExecutorPolling();

    if (options.reconnectRealtime) {
      console.debug('[Social Archiver] Reconnecting realtime after executor capability refresh', { reason });
      this.reconnectRealtimeClient();
    }
  }

  /**
   * ONE poll timer replaces the two processors' per-kind backlog timers (3 GETs
   * per 3 minutes → 1): each tick lists one backlog (BACKLOG_LANES). WS push
   * stays the primary path; this catches what it misses (a dead socket, a
   * sleeping laptop), jobs adoptable from an offline executor, and due retries.
   * Jobs dispatch into the processors' existing push seams, so claiming and
   * processing are identical to a WS push.
   */
  private startUnifiedExecutorPolling(): void {
    if (!this.aiCommentJobProcessor || !this.transcriptionJobProcessor || !this.settings.syncClientId) {
      return;
    }
    if (this.unifiedExecutorScheduler) {
      this.unifiedExecutorScheduler.start();
      return;
    }
    this.unifiedExecutorScheduler = new UnifiedExecutorScheduler(
      {
        clock: {
          now: () => Date.now(),
          setTimer: (fn, ms) => this.scheduleTrackedTimeout(fn, ms),
          clearTimer: (handle) => {
            window.clearTimeout(handle as number);
            this.pendingTimeouts.delete(handle as number);
          },
        },
        poll: createBacklogPoll(() => this.apiClient, () => this.settings.syncClientId),
        claim: passthroughClaim,
        // Re-resolve processors and clientId per dispatch: re-init rebuilds the
        // processor instances while this scheduler keeps running.
        dispatch: (claimed) => {
          const aiComment = this.aiCommentJobProcessor;
          const transcription = this.transcriptionJobProcessor;
          const clientId = this.settings.syncClientId;
          if (!aiComment || !transcription || !clientId) return;
          return createProcessorDispatch({ aiComment, transcription }, clientId)(claimed);
        },
      },
      {
        idlePollMs: BACKLOG_POLL_MS,
        errorBackoffMaxMs: BACKLOG_ERROR_BACKOFF_MAX_MS,
      },
    );
    this.unifiedExecutorScheduler.start();
  }

  private async ensureRuntimeScopedSyncClient(reason: string): Promise<void> {
    if (!this.apiClient || !this.settings.authToken || !this.settings.syncClientId) return;

    try {
      const expectedRuntime = this.currentObsidianRuntime();
      const response = await this.apiClient.getSyncClients();
      const current = response.clients.find((client) => client.id === this.settings.syncClientId);
      const actualRuntime = this.syncClientRuntime(current);
      // Desktop can repair a legacy unknown runtime by refreshing capability
      // before opening WS. Mobile cannot report executor capability, so it must
      // not keep a legacy/unknown id that may actually belong to desktop.
      const runtimeMismatch =
        actualRuntime !== expectedRuntime &&
        (actualRuntime !== 'unknown' || expectedRuntime === 'mobile');

      if (!current || current.clientType !== 'obsidian' || runtimeMismatch) {
        const previousClientId = this.settings.syncClientId;
        console.warn('[Social Archiver] Sync client does not match this Obsidian runtime; registering a runtime-scoped client', {
          reason,
          previousClientId,
          expectedRuntime,
          actualRuntime: current ? actualRuntime : 'missing',
        });
        this.apiClient.setClientId('');
        await this.saveSettingsPartial({ syncClientId: '' }, { reinitialize: false, notify: true });
        await this.registerSyncClient({ reinitialize: false });
        return;
      }

      this.apiClient.setClientId(this.settings.syncClientId);
    } catch (error) {
      console.warn('[Social Archiver] Failed to verify sync client runtime:', error);
    }
  }

  private buildArchiveQueueLockKey(url: string, platform?: Platform): string {
    const normalizedUrl = normalizeUrlForDedup(url || '');
    if (normalizedUrl) {
      return normalizedUrl;
    }
    const platformKey = platform || 'unknown';
    return `${platformKey}:${url.trim()}`;
  }

  public tryAcquireArchiveQueueLock(url: string, platform?: Platform): string | null {
    const lockKey = this.buildArchiveQueueLockKey(url, platform);
    if (this.archiveQueueLocks.has(lockKey)) {
      return null;
    }
    this.archiveQueueLocks.add(lockKey);
    return lockKey;
  }

  public releaseArchiveQueueLock(lockKey: string | null | undefined): void {
    if (!lockKey) return;
    this.archiveQueueLocks.delete(lockKey);
  }

  private getNormalizedArchiveUrlKey(url: string | null | undefined): string {
    if (!url) return '';
    const trimmed = url.trim();
    if (!trimmed) return '';
    return normalizeUrlForDedup(trimmed) || trimmed;
  }

  markRecentlyArchivedUrl(url: string | null | undefined): void {
    const normalizedKey = this.getNormalizedArchiveUrlKey(url);
    if (!normalizedKey) return;
    this.recentlyArchivedUrls.add(normalizedKey);
    this.scheduleTrackedTimeout(() => this.recentlyArchivedUrls.delete(normalizedKey), 5 * 60 * 1000);
  }

  hasRecentlyArchivedUrl(url: string | null | undefined): boolean {
    const normalizedKey = this.getNormalizedArchiveUrlKey(url);
    if (!normalizedKey) return false;
    return this.recentlyArchivedUrls.has(normalizedKey);
  }

  buildPendingJobDedupKey(job: Pick<PendingJob, 'url' | 'platform'>): string {
    const normalizedUrl = normalizeUrlForDedup(job.url || '') || job.url.trim();
    return `${job.platform}:${normalizedUrl}`;
  }

  async removeDuplicatePendingJob(job: PendingJob, reason: string): Promise<void> {
    console.warn('[Social Archiver] Removing duplicate pending job before submission', {
      jobId: job.id,
      url: job.url,
      platform: job.platform,
      reason,
    });

    await this.pendingJobsManager.removeJob(job.id);
  }

  /**
   * Public getter for ArchiveOrchestrator
   * Used by PostComposer for inline archiving
   */
  get archiveOrchestrator(): ArchiveOrchestrator {
    if (!this.orchestrator) {
      throw new Error('ArchiveOrchestrator not initialized. Please configure API settings.');
    }
    return this.orchestrator;
  }

  /**
   * Optional getter for ArchiveOrchestrator (returns undefined if not initialized)
   * Used when orchestrator is optional (e.g., edit mode without inline archiving)
   */
  get archiveOrchestratorOptional(): ArchiveOrchestrator | undefined {
    return this.orchestrator;
  }

  /**
   * Public getter for WorkersAPIClient
   * Used by ArchiveModal for profile crawl requests
   */
  get workersApiClient(): WorkersAPIClient {
    if (!this.apiClient) {
      throw new Error('WorkersAPIClient not initialized. Please configure API settings.');
    }
    const currentToken = this.settings.authToken || '';
    if (this.apiClient.getAuthToken() !== currentToken) {
      this.apiClient.setAuthToken(currentToken);
    }
    if (this.settings.syncClientId) {
      this.apiClient.setClientId(this.settings.syncClientId);
    }
    return this.apiClient;
  }

  async onload(): Promise<void> {
    await this.loadSettings();

    // Before services: the executor advertises BYOK providers and the
    // settings tab and timeline run comments through it.
    this.byokService = this.createByokService();
    setByokService(this.byokService);
    this.byokResearchRunner = this.createByokResearchRunner();
    this.noteMentionAsker = new NoteMentionAsker({
      chat: (target): NoteMentionChat => chatPanelOptionsFor(this, target),
      noteId: (): string => pluginNoteId(this.settings.syncClientId),
      notify: (message): void => {
        new Notice(message, 8000);
      },
    });
    // Deep research started before a restart: keep polling once the vault is indexed.
    this.app.workspace.onLayoutReady(() => {
      void this.byokResearchRunner?.resume();
    });

    // Phase B+C — instantiate the plugin-owned billing-events store and
    // session Notice dedupe BEFORE settings UI / WS bridge wiring so that
    // `BillingEventsSection.svelte` (Phase D) and `RealtimeEventBridge` can
    // both reference them safely from any later mount or event firing.
    // PRD `.taskmaster/docs/prd-billing-lifecycle-notifications-plugin.md`
    // §8.3, §9.3.
    this.billingEventsStore = createBillingEventsStore();
    this.billingEventNoticer = createBillingEventNoticer();

    // Initialize services if API endpoint is configured
    await this.initializeServices();

    // Boot in-app notice channel client. Runs while the plugin is loaded
    // (polling is fired even when the timeline pane is closed); the
    // banner only renders when TimelineContainer is mounted.
    if (this.apiClient) {
      this.noticeTelemetry = new NoticeTelemetryService({
        apiClient: this.apiClient,
        getSettings: () => this.settings,
      });
      this.noticesService = new NoticesService({
        apiClient: this.apiClient,
        pluginVersion: this.manifest.version,
        getSettings: () => this.settings,
        saveSettings: (patch) =>
          this.saveSettingsPartial(patch, { reinitialize: false, notify: false }),
      });
      this.noticesService.boot();
    }

    // Sync user credits and tier from server (if authenticated)
    await this.syncUserCreditsOnLoad();

    // Best-effort startup billing-events refresh (fire-and-forget).
    // PRD `.taskmaster/docs/prd-billing-lifecycle-notifications-plugin.md`
    // §8.1, §9.3. Must not block plugin load — any failure is swallowed
    // by the store's fail-soft `refresh()` semantics, but we wrap defensively
    // in case anything still bubbles up.
    if (this.settings.authToken && this.apiClient) {
      console.debug('[Social Archiver] Startup billing-events refresh dispatched');
      void this.billingEventsStore
        .refresh(this.apiClient)
        .then(() => {
          console.debug('[Social Archiver] Startup billing-events refresh complete');
        })
        .catch((err) => {
          console.warn('[Social Archiver] Startup billing-events refresh failed:', err);
        });
    } else {
      console.debug(
        '[Social Archiver] Startup billing-events refresh skipped (no authToken or apiClient)',
        { hasAuthToken: !!this.settings.authToken, hasApiClient: !!this.apiClient },
      );
    }

    // After an update, show what changed (fetched from the release hub, so it
    // waits for the workspace instead of holding up plugin load).
    this.app.workspace.onLayoutReady(() => {
      void this.checkAndShowReleaseNotes();
    });

    // Register Timeline View
    this.registerView(
      VIEW_TYPE_TIMELINE,
      (leaf) => new TimelineView(leaf, this)
    );

    // Register Author Detail View
    this.registerView(
      VIEW_TYPE_AUTHOR_DETAIL,
      (leaf) => new AuthorDetailView(leaf, this)
    );

    // Register Media Gallery View 2 (Simple ItemView)
    this.registerView(
      VIEW_TYPE_MEDIA_GALLERY_2,
      (leaf) => new MediaGalleryView2(leaf, this)
    );

    // Register Media Gallery Bases View
    this.registerBasesView(VIEW_TYPE_MEDIA_GALLERY, {
      name: 'Media Gallery',
      icon: 'lucide-images',
      factory: (controller, containerEl) => {
        return new MediaGalleryView(controller, containerEl);
      },
      options: (): BasesAllOptions[] => ([
        {
          type: 'dropdown' as const,
          displayName: 'Media type',
          key: 'mediaType',
          default: 'all',
          options: {
            'all': 'All media',
            'images': 'Images only',
            'videos': 'Videos only'
          }
        },
        {
          type: 'dropdown' as const,
          displayName: 'Layout',
          key: 'layout',
          default: 'grid',
          options: {
            'grid': 'Grid',
            'masonry': 'Masonry'
          }
        },
        {
          type: 'slider' as const,
          displayName: 'Columns',
          key: 'columns',
          min: 2,
          max: 10,
          default: 3,
          step: 1
        }
      ])
    });

    // Add ribbon icon for archive (using Lucide bookmark-plus)
    this.addRibbonIcon('bookmark-plus', 'Archive social media post', () => {
      this.openArchiveModal();
    });

    // Today's review: side panel, ribbon, command, status-bar count.
    this.reviewFeature = new ReviewFeature({
      app: this.app,
      plugin: this,
      apiClient: (): WorkersAPIClient | undefined => this.apiClient,
      isSignedIn: (): boolean => isAuthenticated(this),
      showStatusBar: (): boolean => this.settings.reviewStatusBar,
      archiveLookup: (): ArchiveLookupService | undefined => this.archiveLookupService,
      openSettings: (): void => {
        // `app.setting` is not in Obsidian's public typings (ClipGuideModal does the same).
        const { setting } = this.app as unknown as { setting?: { open?: () => void; openTabById?: (id: string) => void } };
        setting?.open?.();
        setting?.openTabById?.(this.manifest.id);
      },
    });
    this.reviewFeature.register();

    // Add ribbon icon for timeline
    this.addRibbonIcon('calendar-clock', 'Open timeline view', () => {
      const location = resolveViewLocation(
        this.settings.timelineLocation,
        this.settings.viewLocationDefault,
      );
      void this.activateTimelineView(location);
    });

    // Add ribbon icon for Instagram Saved import (experimental — PRD §5.3, §12.1)
    // The icon is hidden via display:none when the toggle is off; runtime flips
    // are driven by the `settings-changed` event below.
    //
    // Mobile gating (PRD §11 / F6.1, F6.3): Instagram Saved import is desktop-only.
    // Registration itself is skipped on mobile so the ribbon icon and command are
    // not just hidden but truly unreachable as entry points.
    if (!ObsidianPlatform.isMobile) {
      this.instagramImportRibbonEl = this.addRibbonIcon(
        'package',
        'Import Instagram saved export',
        () => {
          if (!this.settings.instagramImportEnabled) return;
          void this.openInstagramImportModal();
        },
      );
      this.updateInstagramImportRibbonVisibility();

      // Register import command (gated by setting via checkCallback → hidden when off)
      this.addCommand({
        id: 'import-instagram-export',
        name: 'Import Instagram saved export',
        checkCallback: (checking: boolean) => {
          if (!this.settings.instagramImportEnabled) return false;
          if (checking) return true;
          void this.openInstagramImportModal();
          return true;
        },
      });

      // React to runtime toggle flips — refresh ribbon visibility.
      this.registerEvent(
        this.events.on('settings-changed', () => {
          this.updateInstagramImportRibbonVisibility();
        }),
      );
    }

    this.registerEvent(
      this.events.on('settings-changed', (...data: unknown[]) => {
        const changedKeys = data[1] as Array<keyof SocialArchiverSettings> | undefined;
        if (changedKeys?.some(key => key.startsWith('aiComment') || key === 'transcription' || key === 'authToken')) {
          void this.refreshDesktopAICommentExecutor('settings-changed', { reconnectRealtime: true });
          return;
        }
        // A BYOK provider switched on/off, its key or model changed: re-advertise.
        if (changedKeys?.includes('byok')) {
          this.aiCommentCapabilityReporter?.refreshSoon();
          return;
        }
        if (!changedKeys || changedKeys.length === 0) {
          this.aiCommentCapabilityReporter?.refreshSoon();
          this.transcriptionCapabilityReporter?.refreshSoon();
        }
      }),
    );

    // Register Obsidian CLI handlers (Obsidian 1.12.2+). Must run AFTER
    // `initializeServices()` so handlers can resolve services lazily, but
    // BEFORE command-palette registration so CLI help is available even when
    // a UI command fails to register for an unrelated reason. Plugin must
    // continue to load on older Obsidian runtimes without CLI support.
    this.cliRegistry = new CliRegistry(this);
    const cliBoot = this.cliRegistry.boot();
    if (!cliBoot.registered) {
      console.debug('[Social Archiver] CLI not registered:', cliBoot.reason);
    }

    // Delegate command registration to extracted module
    registerCommands({
      app: this.app,
      plugin: this,
      openArchiveModal: (url) => this.openArchiveModal(url),
      activateTimelineView: (loc) => this.activateTimelineView(loc),
      activateAuthorDetailView: (author, loc) => this.activateAuthorDetailView(author, loc),
      refreshAllTimelines: () => this.refreshAllTimelines(),
      batchArchiveGoogleMapsLinks: (content, path) => this.batchArchiveGoogleMapsLinks(content, path),
      startBatchTranscription: (mode, options) => this.startBatchTranscription(mode, options),
      getBatchTranscriptionManager: () => this.batchTranscriptionManager,
      postCurrentNote: () => this.postCurrentNote(),
      postAndShareCurrentNote: () => this.postAndShareCurrentNote(),
      getEditorTTSController: () => this.editorTTSController,
      redownloadExpiredMedia: () => this.redownloadExpiredMedia(),
      getAuthorNoteService: () => this.authorNoteService,
      getDetachedMediaService: () => this.detachedMediaService,
      getSettings: () => ({
        enableAuthorNotes: this.settings.enableAuthorNotes,
        archivePath: this.settings.archivePath,
        batchMode: this.settings.transcription?.batchMode || 'transcribe-only',
      }),
      uploadLocalArchiveToAccount: (file) => this.uploadLocalArchiveToAccount(file),
    });

    const collectionCommandDeps = {
      app: this.app,
      plugin: this,
      ui: () => this.collectionUi,
      store: () => this.collectionStore,
      createBase: (collectionId: string) => this.createCollectionBase(collectionId),
    };
    registerCollectionCommands(collectionCommandDeps);
    registerCollectionFileMenu(collectionCommandDeps);

    // Per-note graduation entry point (PRD S5.3): context menu on local-only
    // archive notes.
    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file) => {
        if (!(file instanceof TFile) || file.extension !== 'md') return;
        const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
        if (frontmatter?.[IMPORT_MODE_FRONTMATTER_KEY] !== IMPORT_MODE_LOCAL_ONLY) return;
        menu.addItem((item) => {
          item
            .setTitle('Upload archive to account')
            .setIcon('cloud-upload')
            .onClick(() => {
              void this.uploadLocalArchiveToAccount(file);
            });
        });
      })
    );

    // Add settings tab
    this.settingTab = new SocialArchiverSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);

    // Initialize BatchTranscriptionManager (Desktop only)
    if (!ObsidianPlatform.isMobile) {
      this.initBatchTranscriptionManager();
    }

    // Initialize Editor TTS Controller (gated by feature flag)
    if (FEATURE_EDITOR_TTS_ENABLED) {
      this.editorTTSController = new EditorTTSController(this.app, this);
      this.registerEditorExtension(this.editorTTSController.getEditorExtension());

      registerEditorTTSMenu({ plugin: this, getEditorTTSController: () => this.editorTTSController });
    }

    // Register protocol handler for mobile share
    this.registerProtocolHandler();

    // Clip-batch inbox recovery sweep (PRD §5.2): processes batches committed
    // while Obsidian was closed and GCs stale inbox dirs. Deferred to
    // layout-ready so it never competes with startup indexing.
    this.app.workspace.onLayoutReady(() => {
      void this.runClipBatchSweep('startup');
    });

    // Manual inbox rescan — same sweep as startup recovery (PRD §5.2).
    this.addCommand({
      id: 'scan-clip-inbox',
      name: 'Scan clip inbox',
      callback: () => {
        void this.runClipBatchSweep('command');
      },
    });

    // Catch up changes missed while Obsidian was backgrounded/suspended.
    this.registerForegroundSyncCatchUpHandlers();

    // Startup job recovery - check for incomplete jobs from previous session
    this.pendingJobOrchestrator?.checkPendingJobs().catch(error => {
      console.error('[Social Archiver] Startup job recovery failed:', error);
    });

    // Sync completed pending jobs from server (for cross-device recovery)
    if (this.settings.enableServerPendingJobs) {
      this.pendingJobOrchestrator?.syncPendingJobsFromServer().catch(error => {
        console.error('[Social Archiver] Server pending jobs sync failed:', error);
      });
    }

    // Periodic pending-job checker.
    //
    // What it does: every `jobCheckInterval` ms, asks the local pending-jobs
    // store whether any user-submitted archive requests are still in flight.
    // If none are pending, it returns early without any network traffic. If
    // any exist, it polls the user's own archive worker once for that job's
    // status — this is the same endpoint the foreground archive modal uses.
    //
    // Why a timer is required: archive jobs run server-side and can complete
    // while the user has Obsidian closed or backgrounded. Without this catch-
    // up check, completed jobs would never write themselves to the user's
    // vault until they re-opened the archive modal. The interval is fully
    // user-configurable (Settings → Advanced → "Job check interval"); setting
    // it to 0 disables background polling entirely.
    if (this.settings.jobCheckInterval > 0) {
      this.scheduleNextJobCheck();
    }
  }

  /**
   * Self-rescheduling timer for pending-job catch-up checks. See the JSDoc on
   * `startPeriodicJobCheck()` for the user-consented disclosure of network
   * activity. We use a `setTimeout` chain (rather than `setInterval`) so each
   * iteration finishes before the next one is queued, which means we never
   * stack up overlapping network calls if the previous check is slow.
   */
  private scheduleNextJobCheck(): void {
    this.jobCheckInterval = window.setTimeout(() => {
      const promise = this.pendingJobOrchestrator?.checkPendingJobs();
      const next = promise ?? Promise.resolve();
      next
        .catch((error: unknown) => {
          console.error('[Social Archiver] Periodic job check failed:', error);
        })
        .finally(() => {
          // Re-arm only if the plugin is still active and the interval setting
          // remains positive (clearTimeout in onunload sets it to undefined).
          if (this.jobCheckInterval !== undefined && this.settings.jobCheckInterval > 0) {
            this.scheduleNextJobCheck();
          }
        });
    }, this.settings.jobCheckInterval);
  }

  onunload(): void {
    setByokService(null);
    this.byokResearchRunner?.dispose();
    // Chats live in memory only: answers on their way stop with the plugin.
    clearPostChatSessions();
    this.noteMentionAsker?.dispose();

    // Kill all spawned child processes (yt-dlp, whisper, etc.)
    const killedCount = ProcessManager.killAll();
    if (killedCount > 0) {
      console.debug(`[SocialArchiver] Killed ${killedCount} active processes on unload`);
    }

    // Clear WebSocket listeners
    this.realtimeEventBridge?.clear();
    this.collectionRealtimeListener?.clear();
    this.collectionSync?.stop();
    this.collectionPropertyMirror?.stop();

    // Disconnect WebSocket
    this.realtimeClient?.disconnect();

    // Stop annotation fallback polling (public-WS degraded mode)
    this.annotationFallbackPoller?.stop();
    this.annotationFallbackPoller = undefined;

    // Stop desktop AI-comment executor services
    this.unifiedExecutorScheduler?.stop();
    this.unifiedExecutorScheduler = null;
    this.cliDelegationActive = false;
    void this.cliExecutorSupervisor?.stop();
    this.aiCommentJobProcessor?.stop();
    this.aiCommentJobProcessor = undefined;
    this.aiCommentCapabilityReporter?.dispose();
    this.aiCommentCapabilityReporter = undefined;

    // Stop periodic job checker
    if (this.jobCheckInterval) {
      window.clearTimeout(this.jobCheckInterval);
      this.jobCheckInterval = undefined;
    }

    // Clear sync debounce timer
    if (this.syncDebounceTimer) {
      window.clearTimeout(this.syncDebounceTimer);
      this.syncDebounceTimer = undefined;
    }

    // Clear WebSocket post batch timer
    if (this.wsPostBatchTimer) {
      window.clearTimeout(this.wsPostBatchTimer);
      this.wsPostBatchTimer = undefined;
    }

    // Dispose CrawlJobTracker (clears completion timers and listeners)
    this.crawlJobTracker?.dispose();

    // Dispose ArchiveJobTracker
    this.archiveJobTracker?.destroy();

    // Stop Naver local subscription poller (blog + cafe)
    void this.naverPoller?.stop();

    // Stop Brunch local subscription poller
    void this.brunchPoller?.stop();

    // Stop Webtoon sync service
    void this.webtoonSyncService?.stop();

    // Clear all tracked pending timeouts
    for (const id of this.pendingTimeouts) {
      window.clearTimeout(id);
    }
    this.pendingTimeouts.clear();

    // Dispose batch transcription
    this.batchTranscriptionNotice?.dismiss();
    this.batchTranscriptionNotice = null;
    this.batchTranscriptionManager?.dispose();
    this.batchTranscriptionManager = null;
    this.transcriptionJobProcessor?.stop();
    this.transcriptionJobProcessor = undefined;
    this.transcriptionCapabilityReporter?.dispose();
    this.transcriptionCapabilityReporter = undefined;

    // Dispose Editor TTS
    if (this.editorTTSController) {
      void this.editorTTSController.destroy();
      this.editorTTSController = undefined;
    }

    // Clear dedup URL set
    this.recentlyArchivedUrls.clear();

    // Clear mobile sync state
    this.mobileSyncService?.clearState();
    this.syncQueueConsumer?.clearState();

    // Cancel archive library sync (preserve checkpoint for next startup)
    this.archiveLibrarySyncService?.cancel();

    // Dispose archive delete sync service
    this.archiveDeleteSyncService?.dispose();
    this.archiveDeleteSyncService = null;

    // Stop composed post sync; its queue waits in settings for the next load.
    // Cleared so a layout-ready callback still pending can't restart it.
    this.composedPostSync?.onPluginUnload();
    this.composedPostSync = undefined;
    this.composedReconciler?.dispose();
    this.composedReconciler = undefined;
    this.composedPresence?.dispose();
    this.composedPresence = undefined;
    this.composedPostMigration = undefined;

    // Cleanup annotation sync services
    this.annotationOutboundService?.stop();
    this.annotationOutboundService = undefined;
    this.archiveTagOutboundService?.stop();
    this.archiveTagOutboundService = undefined;
    this.authorProfileOutboundService?.stop();
    this.authorProfileOutboundService = undefined;
    this.archiveStateOutboundService?.stop();
    this.archiveStateOutboundService = undefined;
    this.archiveStateSyncService = undefined;
    this.likeStateOutboundService?.stop();
    this.likeStateOutboundService = undefined;
    this.likeStateSyncService = undefined;
    this.shareStateSyncService = undefined;
    this.commentStateSyncService = undefined;
    this.locationFrontmatterSyncService?.dispose();
    this.locationFrontmatterSyncService = undefined;
    this.productFrontmatterSyncService?.dispose();
    this.productFrontmatterSyncService = undefined;
    this.bulkArchiveActionAccumulator?.destroy();
    this.bulkArchiveActionAccumulator = undefined;
    this.authorProfileSyncService = undefined;
    this.archiveLookupService?.destroy();
    this.archiveLookupService = undefined;
    this.annotationSyncService = undefined;
    this.linkRelationSyncService = undefined;

    // Stop recovery polling before disposing services
    this.subscriptionSyncService?.stopRecoveryPolling();

    // Stop notice channel polling and listeners
    this.noticesService?.shutdown();
    this.noticesService = undefined;
    this.noticeTelemetry = undefined;

    // Cleanup services (fire-and-forget; onunload must be synchronous per Obsidian Plugin API)
    void this.subscriptionManager?.dispose();
    this.pendingJobsManager?.dispose();
    void this.orchestrator?.dispose();
    void this.apiClient?.dispose();
  }

  private createByokService(): ByokService {
    return new ByokService({
      settings: () => this.settings,
      saveSettings: (partial) => this.saveSettingsPartial(partial, { reinitialize: false, notify: true }),
      keyStore: new ByokKeyStore(this.app, () => this.settings),
      store: createObsidianByokStore(this.app),
      transport: createObsidianByokTransport(),
      fetchRemoteCatalog: () => fetchByokModelCatalog(API_ENDPOINT),
      requestConsent: (provider) =>
        openByokConsentModal(this.app, provider, this.byokService?.endpointAddress(provider) ?? undefined),
      notify: (message) => {
        new Notice(message, 8000);
      },
      onChange: () => this.aiCommentCapabilityReporter?.refreshSoon(),
    });
  }

  private createByokResearchRunner(): ByokResearchRunner {
    return new ByokResearchRunner({
      byok: () => this.byokService ?? null,
      store: createObsidianByokStore(this.app),
      generateComment: (content, options) => new AICommentService().generateComment(content, options),
      resolveTarget: (record) => this.resolveResearchTarget(record),
      notify: (message, action) => this.showResearchNotice(message, action),
      schedule: (cb, delay) => this.scheduleTrackedTimeout(cb, delay),
      clearSchedule: (id): void => {
        window.clearTimeout(id);
        this.pendingTimeouts.delete(id);
      },
    });
  }

  /** The note a deep research saves to: its path, else (renamed) its archive id. */
  private async resolveResearchTarget(record: DeepResearchRecord): Promise<AICommentTarget | null> {
    const file = this.app.vault.getFileByPath(record.filePath)
      ?? (record.archiveId ? this.archiveLookupService?.findBySourceArchiveId(record.archiveId) ?? null : null);
    if (!file) return null;
    const post = await new PostDataParser(this.app.vault, this.app).parseFile(file);
    return post ? pluginAICommentSaver(this).target(post, file) : null;
  }

  /** A notice that stays until dismissed when it offers an action ("Run again"). */
  private showResearchNotice(message: string, action?: ResearchNoticeAction): void {
    if (!action) {
      new Notice(message, 10_000);
      return;
    }
    let notice: Notice | null = null;
    const fragment = createFragment((root) => {
      root.createSpan({ text: message });
      const button = root.createEl('button', { text: action.label, cls: 'sa-notice-action' });
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        notice?.hide();
        action.run();
      });
    });
    notice = new Notice(fragment, 0);
  }

  async loadSettings(): Promise<void> {
    const rawData: unknown = await this.loadData();
    const savedData: Partial<SocialArchiverSettings> = (rawData ?? {});
    // Detect Phase-3 migration: enableMobileAnnotationSync key missing in persisted data.
    // If present, migrateSettings will respect the explicit value (including `false` opt-out).
    const needsAnnotationSyncDefaultWriteBack =
      savedData && typeof savedData === 'object'
        ? !('enableMobileAnnotationSync' in savedData)
        : false;
    this.settings = migrateSettings(savedData);

    // Per-device id overlay: syncClientId/deviceId live in localStorage, not
    // in vault-synced data.json (Syncthing/iCloud would copy one device's ids
    // onto another, causing runtime-mismatch re-registration churn). Legacy
    // data.json values are adopted into localStorage once, then stripped from
    // data.json by the write-back below.
    const resolved = this.deviceIdStorage.resolveOnLoad(
      typeof savedData.syncClientId === 'string' ? savedData.syncClientId : '',
      this.settings.deviceId
    );
    this.settings.syncClientId = resolved.syncClientId;
    this.settings.deviceId = resolved.deviceId;
    const needsDeviceIdStripWriteBack = Boolean(savedData.syncClientId || savedData.deviceId);

    // Rebuild naverCookie from individual fields (in case migration populated them)
    this.rebuildNaverCookie();

    // Persist the Phase-3 annotation-sync default (so subsequent loads see an
    // explicit value) and/or strip legacy per-device ids from data.json.
    // Idempotent: the next load sees the migrated state and skips this.
    if (needsAnnotationSyncDefaultWriteBack || needsDeviceIdStripWriteBack) {
      try {
        await this.persistSettings();
      } catch (err) {
        console.warn(
          '[Social Archiver] Failed to persist settings migration write-back:',
          err instanceof Error ? err.message : String(err)
        );
      }
    }
  }

  /**
   * Rebuild the naverCookie string from nidAut and nidSes fields
   */
  private rebuildNaverCookie(): void {
    const parts: string[] = [];
    if (this.settings.nidAut) {
      parts.push(`NID_AUT=${this.settings.nidAut}`);
    }
    if (this.settings.nidSes) {
      parts.push(`NID_SES=${this.settings.nidSes}`);
    }
    this.settings.naverCookie = parts.join('; ');
  }

  async saveSettings(): Promise<void> {
    await this.saveSettingsPartial({}, { reinitialize: true, notify: true });
  }

	async saveSettingsPartial(
    partial: Partial<SocialArchiverSettings>,
    options: { reinitialize?: boolean; notify?: boolean } = {}
  ): Promise<void> {
    this.settings = { ...this.settings, ...partial };
    await this.persistSettings();

    if (options.reinitialize) {
      await this.initializeServices();
		}

    if (options.notify) {
      this.events.trigger(
        'settings-changed',
        this.settings,
        Object.keys(partial)
      );
    }
  }

  /**
   * Persist settings to data.json with the per-device ids mirrored to
   * localStorage and stripped from the synced payload. Every settings writer
   * (registration, sign-out, unregister, settings UI) funnels through here,
   * so `settings.syncClientId`/`settings.deviceId` stay readable in memory
   * everywhere while data.json never carries them across devices.
   */
  private async persistSettings(): Promise<void> {
    this.deviceIdStorage.setSyncClientId(this.settings.syncClientId || '');
    this.deviceIdStorage.setDeviceId(this.settings.deviceId || '');
    await this.saveData({ ...this.settings, syncClientId: '', deviceId: '' });
  }

  private async loadTranscriptionPendingUploads(): Promise<PendingTranscriptUploadRecord[]> {
    const data = ((await this.loadData()) as Record<string, unknown> | undefined) ?? {};
    return Array.isArray(data.transcriptionPendingUploads)
      ? data.transcriptionPendingUploads as PendingTranscriptUploadRecord[]
      : [];
  }

  private async saveTranscriptionPendingUploads(records: PendingTranscriptUploadRecord[]): Promise<void> {
    const data = ((await this.loadData()) as Record<string, unknown> | undefined) ?? {};
    if (records.length > 0) {
      data.transcriptionPendingUploads = records;
    } else {
      delete data.transcriptionPendingUploads;
    }
    await this.saveData(data);
  }

  /**
   * Show the release-hub entries for every version released since the one the
   * user last saw notes for.
   */
  private async checkAndShowReleaseNotes(): Promise<void> {
    await checkReleaseNotes({
      currentVersion: this.manifest.version,
      lastSeenVersion: this.settings.lastSeenVersion,
      enabled: this.settings.showReleaseNotes,
      alwaysShow: this.settings.debugAlwaysShowReleaseNotes,
      locale: toReleaseNoteLocale(currentLang()),
      fetchUpdates: fetchReleaseNoteUpdates,
      saveLastSeen: (version) => this.saveSettingsPartial({ lastSeenVersion: version }),
      show: (entries, onClose) => new ReleaseNotesModal(this.app, entries, onClose).open(),
      // Land a new user on the empty timeline, which carries the first-save actions.
      onFirstInstall: () => {
        void this.activateTimelineView(
          resolveViewLocation(this.settings.timelineLocation, this.settings.viewLocationDefault)
        );
      },
    });
  }

  /**
   * Sync user credits and tier from server on plugin load
   */
  private async syncUserCreditsOnLoad(): Promise<void> {
    if (!this.settings.authToken || !this.settings.isVerified) {
      return;
    }

    try {
      await refreshUserCredits(this);
    } catch (error) {
      // Silently fail - don't block plugin initialization
      console.warn('[Social Archiver] Failed to sync user credits:', error);
    }
  }

  /** The archive write locks every composed-post pull and push serializes on. */
  private withArchiveWriteLocks<T>(archiveId: string, fn: () => Promise<T>): Promise<T> {
    return this.localLockRegistry.withLocks(
      [
        { kind: 'archiveMaterialization', archiveId },
        { kind: 'markdownWrite', archiveId },
      ],
      fn,
    );
  }

  /**
   * Composed-post two-way sync (prd-plugin-my-posts-two-way-sync): outbound
   * queue, inbound reconcile, writers and the one-time migration. Kept across
   * re-inits; everything reads settings and the client through getters.
   */
  private initializeComposedPostSync(): void {
    const withLocks = <T>(archiveId: string, fn: () => Promise<T>): Promise<T> => this.withArchiveWriteLocks(archiveId, fn);
    const presence = (this.composedPresence ??= new EditorPresence(this.app.workspace));
    const pullWriter = new ComposedPostPullWriter({
      app: this.app,
      settings: () => this.settings,
      apiClient: () => this.apiClient,
      convert: (archive) => convertUserArchiveToPostData(archive),
    });
    const conflictWriter = new ComposedConflictCopyWriter(this.app);
    this.composedReconciler ??= new ComposedPostReconciler({
      app: this.app,
      presence,
      pullWriter,
      conflictWriter,
      apiClient: () => this.apiClient,
      withArchiveWriteLocks: withLocks,
      requestPush: (file) => this.composedPostSync?.notifyNoteChanged(file),
      afterPull: (file, archive) => this.annotationSyncService?.reconcileFromLibrarySync(file, archive) ?? Promise.resolve(),
    });
    this.composedPostMigration ??= new ComposedPostMigrationService({
      app: this.app,
      settings: () => this.settings,
      saveSettings: () => this.saveSettingsPartial({}, { reinitialize: false, notify: false }),
      apiClient: () => this.apiClient,
      lookup: () => this.archiveLookupService,
      waitForLookupIndex: () => this.waitForMetadataCacheResolved(),
      withArchiveWriteLocks: withLocks,
      pullWriter,
      conflictWriter,
      pushNote: (file, opts) =>
        this.composedPostSync?.pushNote(file, opts) ?? Promise.reject(new Error('Composed post sync is not running')),
      isOpen: (path) => presence.isOpen(path),
      afterPull: (file, archive) => this.annotationSyncService?.reconcileFromLibrarySync(file, archive) ?? Promise.resolve(),
    });
    this.composedPostSync ??= new ComposedPostSyncService(
      this.app,
      this.app.vault,
      () => this.settings,
      () => this.workersApiClient,
      () => this.saveSettingsPartial({}, { reinitialize: false }),
      {
        reconciler: () => this.composedReconciler,
        presence: () => this.composedPresence,
        withArchiveWriteLocks: withLocks,
      },
    );
  }

  /**
   * Initialize API client and orchestrator
   */
  private async initializeServices(): Promise<void> {
    // First and outside the try below: the timeline view needs these, and a
    // failure further down must not leave them undefined.
    this.ensureCollectionServices();
    // Kept across re-inits (its pending debounce timers live on); it reads
    // settings and the client through getters.
    this.initializeComposedPostSync();

    // Clean up existing services
    this.apiClient?.dispose();
    await this.orchestrator?.dispose();
    this.pendingJobsManager?.dispose();

    try {
      // Initialize API client with hardcoded production endpoint
      this.apiClient = new WorkersAPIClient({
        endpoint: API_ENDPOINT,
        authToken: this.settings.authToken,
        pluginVersion: this.manifest.version,
        clientId: this.settings.syncClientId || undefined,
      });
      this.apiClient.initialize();

      // Initialize PendingJobsManager (for async archiving)
      this.pendingJobsManager = new PendingJobsManager(this.app);
      await this.pendingJobsManager.initialize();

      // Initialize CrawlJobTracker for profile crawl progress tracking
      this.crawlJobTracker = new CrawlJobTracker();
      this.crawlJobTracker.onTerminated((jobId) => {
        this.pendingJobsManager.removeJob(jobId).catch(() => {});
      });

      // Initialize ArchiveJobTracker for archive progress banner
      this.archiveJobTracker = new ArchiveJobTracker();

      // Initialize TagStore for user-defined tag management
      this.tagStore = new TagStore(this.app, this);

      // Initialize ArchiveLookupService for mobile annotation sync file resolution
      this.archiveLookupService?.destroy();
      this.archiveLookupService = new ArchiveLookupService(this.app);
      this.archiveLookupService.initialize();

      // Initialize AnnotationSyncService (syncs mobile notes -> comment frontmatter + annotation block)
      //
      // The renderer rewrites mobile `socialarchiver://` mention tokens into
      // Obsidian wikilinks. Resolvers stay vault-aware here while the renderer
      // itself imports no Obsidian API. Author notes are looked up lazily
      // (`getAuthorNoteService` below) because that service is constructed
      // later in this method.
      const annotationRenderer = new AnnotationRenderer({
        resolveArchiveLink: (archiveId, alias, sourcePath) => {
          const file = this.archiveLookupService?.findBySourceArchiveId(archiveId);
          if (!(file instanceof TFile)) return null;
          // generateMarkdownLink honours user link-format prefs + shortest
          // unique path, and never recomputes a colliding filename. The timeline
          // card renderer (PostCardRenderer.renderMarkdownLinks) only understands
          // `[[wikilinks]]`, so when the user prefers markdown-style links we
          // normalize to a basename wikilink — Obsidian still resolves it and the
          // timeline link stays clickable. Tradeoff: basename (not shortest path)
          // could collide for same-named notes in different folders; acceptable
          // because archive notes use date/id-suffixed unique basenames.
          const generated = this.app.fileManager.generateMarkdownLink(file, sourcePath, undefined, alias);
          if (generated.startsWith('[[')) return generated;
          return `[[${file.basename}|${alias}]]`;
        },
        resolveAuthorLink: ({ platform, name, url, alias }) => {
          const authorNotes = this.authorNoteService;
          if (!authorNotes) return null;
          // Rebuild the author key locally from token params — do not trust a
          // server-provided key string. Matches AuthorNoteService.buildAuthorKey
          // inputs exactly (url first, name fallback).
          const key = authorNotes.buildAuthorKey(url, name, platform);
          const file = authorNotes.findNoteByKey(key);
          if (!(file instanceof TFile)) return null;
          // Author notes use a stable, slug-based basename, so a basename
          // wikilink is safe and keeps the @-label intact.
          return `[[${file.basename}|@${alias}]]`;
        },
      });
      const annotationSectionManager = new AnnotationSectionManager();
      const highlightBodyMarker = new HighlightBodyMarker();
      this.annotationSyncService = new AnnotationSyncService(
        this.app,
        this.apiClient,
        this.archiveLookupService,
        annotationRenderer,
        annotationSectionManager,
        () => this.settings,
        highlightBodyMarker
      );

      // Initialize AnnotationOutboundService (syncs comment edits -> server primary note)
      this.annotationOutboundService?.stop();
      this.annotationOutboundService = new AnnotationOutboundService(
        this.app,
        this.apiClient,
        this.archiveLookupService,
        () => this.settings
      );

      // Wire suppression: inbound sync notifies outbound service before writing
      this.annotationSyncService.onBeforeInboundWrite = (archiveId: string) => {
        this.annotationOutboundService?.addSuppression(archiveId);
      };

      // Start listening for comment changes to sync outbound
      this.annotationOutboundService.start();

      // Shared background-sync token bucket: library sync, link-relation sync,
      // and mobile queue drains all hit the same server per-user rate-limit
      // bucket (100 req/60s) — one coordinator keeps their combined traffic
      // under it and propagates server 429 cooldowns to every consumer.
      const syncRateLimitCoordinator = new SyncRateLimitCoordinator();

      // Initialize LinkRelationSyncService (renders the managed `## Linked
      // archives` section from server archive_link_relations → [[wikilinks]],
      // powering Obsidian graph view). The renderer's resolver reuses the same
      // generateMarkdownLink-backed approach as the Phase A mention resolver so
      // links honour the user's link-format prefs and the timeline card renderer
      // (which only understands [[wikilinks]]) stays clickable.
      const linkedArchivesRenderer = new LinkedArchivesRenderer({
        resolveArchiveLink: (archiveId, alias, sourcePath) => {
          const file = this.archiveLookupService?.findBySourceArchiveId(archiveId);
          if (!(file instanceof TFile)) return null;
          const generated = this.app.fileManager.generateMarkdownLink(file, sourcePath, undefined, alias);
          if (generated.startsWith('[[')) return generated;
          return `[[${file.basename}|${alias}]]`;
        },
      });
      const linkedArchivesSectionManager = new LinkedArchivesSectionManager();
      this.linkRelationSyncService = new LinkRelationSyncService({
        app: this.app,
        apiClient: () => this.apiClient,
        archiveLookup: () => this.archiveLookupService,
        renderer: linkedArchivesRenderer,
        sectionManager: linkedArchivesSectionManager,
        settings: () => this.settings,
        saveSettings: () => this.saveSettingsPartial({}, { reinitialize: false, notify: false }),
        rateLimiter: syncRateLimitCoordinator,
      });
      // Suppress the outbound comment echo when the linked-archives writer touches
      // a note (reuses the annotation outbound suppression, same as inbound sync).
      this.linkRelationSyncService.onBeforeInboundWrite = (archiveId: string) => {
        this.annotationOutboundService?.addSuppression(archiveId);
      };

      // Initialize ArchiveTagOutboundService (syncs archiveTags frontmatter edits → server)
      this.archiveTagOutboundService?.stop();
      this.archiveTagOutboundService = new ArchiveTagOutboundService(
        this.app,
        this.apiClient,
        this.archiveLookupService,
        () => this.settings,
        this.tagStore,
        (partial) => this.saveSettingsPartial(partial, { reinitialize: false, notify: false }),
      );
      this.archiveTagOutboundService.start();

      // Initial cache build from current local definitions
      const localTagDefs = this.tagStore.getTagDefinitions();
      this.archiveTagOutboundService.rebuildTagCache(
        localTagDefs.map(d => ({ id: d.id, name: d.name }))
      );

      // Initialize ArchiveStateSyncService (syncs inbound isBookmarked → fm.archive)
      this.archiveStateSyncService = new ArchiveStateSyncService(
        this.app,
        this.apiClient,
        this.archiveLookupService,
        () => this.settings,
      );

      // Initialize ArchiveStateOutboundService (syncs fm.archive edits → server isBookmarked)
      this.archiveStateOutboundService?.stop();
      this.archiveStateOutboundService = new ArchiveStateOutboundService(
        this.app,
        this.apiClient,
        this.archiveLookupService,
        () => this.settings,
      );
      this.archiveStateOutboundService.start();

      // Wire suppression: inbound sync notifies outbound service before writing
      // so the MetadataCache.changed echo is ignored by ArchiveStateOutboundService.
      this.archiveStateSyncService.onBeforeInboundWrite = (archiveId: string) => {
        this.archiveStateOutboundService?.addSuppression(archiveId);
      };
      this.archiveStateSyncService.onAfterInboundWrite = () => {
        this.refreshTimelineView();
      };

      this.likeStateSyncService = new LikeStateSyncService(
        this.app,
        this.apiClient,
        this.archiveLookupService,
        () => this.settings,
      );

      this.likeStateOutboundService?.stop();
      this.likeStateOutboundService = new LikeStateOutboundService(
        this.app,
        this.apiClient,
        this.archiveLookupService,
        () => this.settings,
      );
      this.likeStateOutboundService.start();

      this.likeStateSyncService.onBeforeInboundWrite = (archiveId: string) => {
        this.likeStateOutboundService?.addSuppression(archiveId);
      };
      this.likeStateSyncService.onAfterInboundWrite = () => {
        this.refreshTimelineView();
      };

      this.shareStateSyncService = new ShareStateSyncService(
        this.app,
        this.apiClient,
        this.archiveLookupService,
        () => this.settings,
      );
      this.shareStateSyncService.onAfterInboundWrite = () => {
        this.refreshTimelineView();
      };

      this.commentStateSyncService = new CommentStateSyncService(
        this.app,
        this.apiClient,
        this.archiveLookupService,
        () => this.settings,
      );
      this.commentStateSyncService.onAfterInboundWrite = () => {
        this.refreshTimelineView();
      };

      // Inbound place confirms → location frontmatter reconcile (Places P3c)
      this.locationFrontmatterSyncService?.dispose();
      this.locationFrontmatterSyncService = new LocationFrontmatterSyncService({
        app: this.app,
        apiClient: () => this.apiClient,
        findBySourceArchiveId: (id) => this.archiveLookupService?.findBySourceArchiveId(id) ?? null,
        // Respect the user's frontmatter customization: skip entirely when the
        // location field category is hidden (FrontmatterGenerator parity).
        isLocationCategoryEnabled: () =>
          !(this.settings.frontmatter?.enabled && this.settings.frontmatter.fieldVisibility?.location === false),
        localLockRegistry: this.localLockRegistry,
      });

      // Inbound commerce enrichment → product frontmatter + `%% sa:product %%`.
      // No frontmatter-category gate, unlike location: `productSource` is not
      // part of any hideable field category, so there is nothing to respect.
      this.productFrontmatterSyncService?.dispose();
      this.productFrontmatterSyncService = new ProductFrontmatterSyncService({
        app: this.app,
        apiClient: () => this.apiClient,
        findBySourceArchiveId: (id) => this.archiveLookupService?.findBySourceArchiveId(id) ?? null,
        localLockRegistry: this.localLockRegistry,
      });

      // Create shared accumulator for batching outbound like/archive API calls
      this.bulkArchiveActionAccumulator?.destroy();
      this.bulkArchiveActionAccumulator = new BulkArchiveActionAccumulator(this.apiClient);
      this.archiveStateOutboundService.setAccumulator(this.bulkArchiveActionAccumulator);
      this.likeStateOutboundService.setAccumulator(this.bulkArchiveActionAccumulator);

      // Restore active jobs from previous session
      const allPendingJobs = await this.pendingJobsManager.getJobs();
      const activeProfileCrawls = allPendingJobs.filter(
        job => job.metadata?.type === 'profile-crawl' && job.status === 'processing'
      );
      if (activeProfileCrawls.length > 0) {
        this.crawlJobTracker.restoreFromPendingJobs(activeProfileCrawls);
      }
      this.archiveJobTracker.restoreFromPendingJobs(allPendingJobs);

      // Initialize LinkPreviewExtractor (always available, no API dependency)
      this.linkPreviewExtractor = new LinkPreviewExtractor({
        maxLinks: 2,
        excludeImages: true,
        excludePlatformUrls: false
      });
      this.linkPreviewExtractor.initialize();

      // Initialize ArchiveOrchestrator with all required services
      const { ArchiveService } = await import('./services/ArchiveService');
      const { MediaHandler } = await import('./services/MediaHandler');

      const archiveService = new ArchiveService({
        apiClient: this.apiClient as unknown as import('./services/ApiClient').ApiClient,
      });

      const markdownConverter = new MarkdownConverter({
        frontmatterSettings: this.settings.frontmatter,
        includeHashtagsAsObsidianTags: this.settings.includeHashtagsAsObsidianTags,
      });

      const vaultManager = new VaultManager({
        vault: this.app.vault,
        app: this.app,
        basePath: this.settings.archivePath || 'Social Archives',
        organizationStrategy: getVaultOrganizationStrategy(this.settings.archiveOrganization),
        fileNameFormat: this.settings.fileNameFormat,
      });

      const mediaHandler = new MediaHandler({
        vault: this.app.vault,
        app: this.app,
        workersClient: this.apiClient,
        basePath: this.settings.mediaPath || 'attachments/social-archives',
        optimizeImages: true,
        imageQuality: 0.8,
        maxImageDimension: 2048
      });

      // Create AuthorAvatarService for author profile image management
      this.authorAvatarService = new AuthorAvatarService({
        vault: this.app.vault,
        app: this.app,
        settings: this.settings,
        workerApiUrl: API_ENDPOINT,
      });

      // Create AuthorNoteService for vault-native author notes
      this.authorNoteService = new AuthorNoteService({
        app: this.app,
        getAuthorNotesPath: () => this.settings.authorNotesPath || 'Social Authors',
        isEnabled: () => this.settings.enableAuthorNotes,
      });

      // Profile notes: the ws:profile_metadata event and the saved-profile catch-up share one writer.
      const profileNoteWriter = new ProfileNoteWriter({
        app: this.app,
        settings: () => this.settings,
        authorAvatarService: () => this.authorAvatarService,
        findAuthorNote: (authorKey) => this.authorNoteService?.findNoteByKey(authorKey) ?? null,
      });

      this.authorProfileSyncService = new AuthorProfileSyncService(
        this.apiClient,
        this.authorNoteService,
        (authorKey: string) => this.authorProfileOutboundService?.addSuppression(authorKey),
        new SavedProfileNoteCatchUp(profileNoteWriter, {
          load: () => this.settings.savedProfileNotes,
          save: (savedProfileNotes) => this.saveSettingsPartial({ savedProfileNotes }, { reinitialize: false, notify: false }),
        }),
      );
      this.authorProfileOutboundService?.stop();
      this.authorProfileOutboundService = new AuthorProfileOutboundService(
        this.app,
        this.apiClient,
        this.authorNoteService,
        () => this.settings,
      );
      this.authorProfileOutboundService.start();

      // Large Media Guard (prevention half) — foreground-only oversized video
      // prompt. See prd-large-media-guard.md.
      this.largeMediaGuardService = new LargeMediaGuardService(
        this.app,
        this.settings,
      );

      // Large Media Guard (remediation half) — detach / re-download local
      // media on existing notes. See prd-large-media-guard.md (Flows B, C).
      this.detachedMediaService = new DetachedMediaService({
        app: this.app,
        mediaHandler,
        markdownConverter,
        largeMediaGuard: this.largeMediaGuardService,
        settings: this.settings,
        logger: createLogger({ enableConsole: true, level: LogLevel.INFO }),
      });

      this.orchestrator = new ArchiveOrchestrator({
        archiveService,
        markdownConverter,
        vaultManager,
        mediaHandler,
        linkPreviewExtractor: this.linkPreviewExtractor,
        authorAvatarService: this.authorAvatarService,
        authorNoteService: this.authorNoteService,
        largeMediaGuard: this.largeMediaGuardService,
        settings: this.settings,
      });

      await this.orchestrator.initialize();

      // ── Create extracted module instances ──────────────────────────────

      // Create MediaPathResolver
      this.mediaPathResolver = new MediaPathResolver({ app: this.app });

      // Create LocalArchiveCoordinator
      this.localArchiveCoordinator = new LocalArchiveCoordinator({
        app: this.app,
        settings: () => this.settings,
        authorAvatarService: () => this.authorAvatarService,
        authorNoteService: () => this.authorNoteService,
        archiveJobTracker: this.archiveJobTracker,
        refreshTimelineView: () => this.refreshTimelineView(),
        ensureFolderExists: (path) => this.ensureFolderExists(path),
      });

      // Create ArchiveCompletionService
      this.archiveCompletionService = new ArchiveCompletionService({
        app: this.app,
        settings: () => this.settings,
        pendingJobsManager: this.pendingJobsManager,
        archiveJobTracker: this.archiveJobTracker,
        apiClient: () => this.apiClient,
        authorAvatarService: () => this.authorAvatarService,
        authorNoteService: () => this.authorNoteService,
        tagStore: this.tagStore,
        refreshTimelineView: () => this.refreshTimelineView(),
        refreshCredits: async () => { await refreshUserCredits(this); },
        archiveLookupService: () => this.archiveLookupService,
      });

      // Create MobileSyncService
      this.mobileSyncService = new MobileSyncService({
        apiClient: () => this.apiClient,
        settings: () => ({ syncClientId: this.settings.syncClientId, archivePath: this.settings.archivePath }),
        saveSubscriptionPost: (post, archive) => this.saveSubscriptionPost(post, archive),
        convertUserArchiveToPostData: (archive) => this.convertUserArchiveToPostData(archive),
        hasRecentlyArchivedUrl: (url) => this.hasRecentlyArchivedUrl(url),
        isArchiveTombstoned: (archive) =>
          this.archiveDeleteSyncService?.isServerArchiveTombstoned(archive) ?? false,
        refreshTimelineView: () => this.refreshTimelineView(),
        suppressTimelineRefresh: () => {
          for (const leaf of this.app.workspace.getLeavesOfType('social-archiver-timeline')) {
            const view = leaf.view;
            if (view && 'suppressAutoRefresh' in view && typeof view.suppressAutoRefresh === 'function') {
              (view as { suppressAutoRefresh: () => void }).suppressAutoRefresh();
            }
          }
        },
        resumeTimelineRefresh: (triggerRefresh = true) => {
          for (const leaf of this.app.workspace.getLeavesOfType('social-archiver-timeline')) {
            const view = leaf.view;
            if (view && 'resumeAutoRefresh' in view && typeof view.resumeAutoRefresh === 'function') {
              (view as { resumeAutoRefresh: (trigger?: boolean) => void }).resumeAutoRefresh(triggerRefresh);
            }
          }
        },
        schedule: (cb, delay) => this.scheduleTrackedTimeout(cb, delay),
        notify: (msg, timeout) => new Notice(msg, timeout),
        rateLimiter: syncRateLimitCoordinator,
      });

      // Route the sync-queue entry point through the v2 drain when the server
      // serves it (D1 read mode); byte-identical v1 catch-up fallback otherwise.
      this.syncQueueConsumer = new SyncQueueConsumer({
        apiClient: () => this.apiClient,
        clientId: () => this.settings.syncClientId,
        archivePath: () => this.settings.archivePath,
        localStorage: this.app,
        saveSubscriptionPost: (post, archive) => this.saveSubscriptionPost(post, archive),
        convertUserArchiveToPostData: (archive) => this.convertUserArchiveToPostData(archive),
        hasRecentlyArchivedUrl: (url) => this.hasRecentlyArchivedUrl(url),
        isArchiveTombstoned: (archive) =>
          this.archiveDeleteSyncService?.isServerArchiveTombstoned(archive) ?? false,
        refreshTimelineView: () => this.refreshTimelineView(),
        schedule: (cb, delay) => this.scheduleTrackedTimeout(cb, delay),
        runV1Fallback: () => this.mobileSyncService?.processPendingSyncQueue() ?? Promise.resolve(),
        rateLimiter: syncRateLimitCoordinator,
      });

      // Create RemoteArchiveIngestService (shared single-archive fetch+save for WS events)
      this.remoteArchiveIngestService = new RemoteArchiveIngestService({
        apiClient: () => this.apiClient,
        settings: () => ({ archivePath: this.settings.archivePath }),
        hasRecentlyArchivedUrl: (url) => this.hasRecentlyArchivedUrl(url),
        isArchiveTombstoned: (archive) =>
          this.archiveDeleteSyncService?.isServerArchiveTombstoned(archive) ?? false,
        archiveLookupService: this.archiveLookupService ?? null,
        convertUserArchiveToPostData: (archive) => this.convertUserArchiveToPostData(archive),
        saveSubscriptionPost: (post) => this.saveSubscriptionPost(post),
        saveSubscriptionPostDetailed: (post) =>
          this.subscriptionSyncService?.saveSubscriptionPostDetailed(post) ??
          Promise.resolve({ status: 'failed' as const, reason: 'Subscription sync service not initialized' }),
        isLimitedArchiveFile: (file) =>
          this.subscriptionSyncService?.isLimitedArchiveFile(file) ?? Promise.resolve(false),
        replaceExistingLimitedArchive: (file, post) =>
          this.subscriptionSyncService?.replaceExistingLimitedArchiveFile(file, post) ??
          Promise.resolve({ status: 'failed' as const, reason: 'Subscription sync service not initialized' }),
        refreshTimelineView: () => this.refreshTimelineView(),
        onArchiveIngested: (_file, archiveId) => {
          // Late-resolution: render the new note's linked-archives section and
          // upgrade any source note already linking to it. Fire-and-forget.
          void this.linkRelationSyncService?.applyForArchive(archiveId);
        },
        reconcileInlineImageState: (file, archive): Promise<void> => this.reconcileInlineImages(file, archive),
        localLockRegistry: this.localLockRegistry,
        reconcileComposedPost: (file, archive) =>
          this.composedReconciler?.reconcile(file, archive) ?? Promise.resolve('not-composed' as const),
        stampNewComposedPost: (file, archive, downloaded) =>
          this.composedReconciler?.stampNew(file, archive, downloaded) ?? Promise.resolve(),
      });

      // Create SubscriptionSyncService
      this.subscriptionSyncService = new SubscriptionSyncService({
        app: this.app,
        settings: () => this.settings,
        subscriptionManager: () => this.subscriptionManager,
        apiClient: () => this.apiClient,
        authorAvatarService: () => this.authorAvatarService,
        archiveCompletionService: this.archiveCompletionService,
        archiveLookupService: () => this.archiveLookupService,
        refreshTimelineView: () => this.refreshTimelineView(),
        ensureFolderExists: (path) => this.ensureFolderExists(path),
        notify: (msg, timeout) => new Notice(msg, timeout),
        withArchiveWriteLocks: <T>(archiveId: string, fn: () => Promise<T>): Promise<T> =>
          this.localLockRegistry.withLocks(
            [
              { kind: 'archiveMaterialization', archiveId },
              { kind: 'markdownWrite', archiveId },
            ],
            fn,
          ),
        waitForVaultIndexReady: () => this.waitForMetadataCacheResolved(),
        profileNoteWriter,
      });

      // Create BatchGoogleMapsArchiver
      this.batchGoogleMapsArchiver = new BatchGoogleMapsArchiver({
        app: this.app,
        settings: () => this.settings,
        apiClient: () => this.apiClient,
        pendingJobsManager: this.pendingJobsManager,
        archiveCompletionService: this.archiveCompletionService,
        refreshTimelineView: () => this.refreshTimelineView(),
        ensureFolderExists: (path) => this.ensureFolderExists(path),
        notify: (msg, timeout) => new Notice(msg, timeout),
      });

      // Create PostShareService
      this.postShareService = new PostShareService({
        app: this.app,
        settings: () => this.settings,
        manifest: this.manifest,
        refreshTimelineView: () => this.refreshTimelineView(),
      });

      // Create ArchiveLibrarySyncService
      this.archiveLibrarySyncService = new ArchiveLibrarySyncService({
        apiClient: () => this.apiClient,
        waitForLookupIndex: () => this.waitForMetadataCacheResolved(),
        settings: () => this.settings,
        saveSettings: () => this.saveSettingsPartial({}, { reinitialize: false, notify: false }),
        findBySourceArchiveId: (id) => this.archiveLookupService?.findBySourceArchiveId(id) ?? null,
        findByOriginalUrl: (url) => this.archiveLookupService?.findByOriginalUrl(url) ?? [],
        findByClientPostId: (clientPostId) => this.archiveLookupService?.findByClientPostId(clientPostId) ?? null,
        indexSavedFile: (file, data) => this.archiveLookupService?.indexSavedFile(file, data),
        backfillFileIdentity: (file, archiveId) =>
          this.archiveLookupService?.backfillFileIdentity(file, archiveId) ?? Promise.resolve(),
        saveSubscriptionPostDetailed: (post) =>
          this.subscriptionSyncService?.saveSubscriptionPostDetailed(post) ??
          Promise.resolve({ status: 'failed' as const, reason: 'service-not-ready' }),
        replaceExistingLimitedArchive: (file, post) =>
          this.subscriptionSyncService?.replaceExistingLimitedArchiveFile(file, post) ??
          Promise.resolve({ status: 'failed' as const, reason: 'service-not-ready' }),
        convertUserArchiveToPostData: (archive) => convertUserArchiveToPostData(archive),
        notify: (msg, timeout) => new Notice(msg, timeout),
        isArchiveQueuedForDeletion: (id) => this.archiveDeleteSyncService?.isArchiveQueuedForDeletion(id) ?? false,
        isArchiveTombstoned: (archive) =>
          this.archiveDeleteSyncService?.isServerArchiveTombstoned(archive) ?? false,
        applyInboundDeletedIds: async (deletedIds, source) => {
          for (const id of deletedIds) {
            await this.archiveDeleteSyncService?.handleInboundDelete(id, undefined, source);
          }
        },
        reconcileArchiveState: (file, archiveId, isBookmarked) =>
          this.archiveStateSyncService?.reconcileFromLibrarySync(file, archiveId, isBookmarked) ??
          Promise.resolve(),
        reconcileLikeState: (file, archiveId, isLiked) =>
          this.likeStateSyncService?.reconcileFromLibrarySync(file, archiveId, isLiked) ??
          Promise.resolve(),
        reconcileShareState: (file, archiveId, shareUrl) =>
          this.shareStateSyncService?.reconcileFromLibrarySync(file, archiveId, shareUrl) ??
          Promise.resolve(),
        reconcileAnnotationState: (file, archive) =>
          this.annotationSyncService?.reconcileFromLibrarySync(file, archive) ??
          Promise.resolve(),
        reconcileTranscriptState: (file, archive) =>
          this.reconcileTranscriptFromLibrarySync(file, archive),
        reconcileCaptionVariantState: (file, archive, originalLanguage) =>
          this.captionVariantSyncService?.reconcileFromLibrarySync(file, archive, originalLanguage) ?? Promise.resolve(),
        reconcileCommentState: (file, archive) =>
          this.commentStateSyncService?.reconcileFromLibrarySync(file, archive) ??
          Promise.resolve(),
        // Places P3c: offline catch-up for location frontmatter — the caller
        // (processArchive) already holds the archive write locks.
        reconcileLocationState: (file, archive) =>
          this.locationFrontmatterSyncService?.reconcileFromLibrarySync(file, archive) ??
          Promise.resolve(),
        // Commerce catch-up. Rides the archive this sweep already fetched, so a
        // full reconcile heals an entire back catalogue for zero extra requests
        // — including notes written before commerce support existed, and grade
        // B/C stores whose price was enriched after the note was saved.
        reconcileProductState: (file, archive) =>
          this.productFrontmatterSyncService?.reconcileFromLibrarySync(file, archive) ??
          Promise.resolve(),
        // Article body images: downloads R2 copies into the note's media folder.
        reconcileInlineImageState: (file, archive): Promise<void> => this.reconcileInlineImages(file, archive),
        // Library sweeps go through the sweep-index gate: archives with no
        // relations cost zero per-archive GETs (2,500-archive vaults used to
        // flood the shared rate-limit bucket with one GET per archive).
        reconcileLinkRelationState: (_file, archiveId) =>
          this.linkRelationSyncService?.applyForArchiveFromLibrarySweep(archiveId) ??
          Promise.resolve(),
        localLockRegistry: this.localLockRegistry,
        rateLimiter: syncRateLimitCoordinator,
        // Composed posts sync both ways (prd-plugin-my-posts-two-way-sync).
        reconcileComposedPost: (file, archive) =>
          this.composedReconciler?.reconcile(file, archive) ?? Promise.resolve('not-composed' as const),
        stampNewComposedPost: (file, archive, downloaded) =>
          this.composedReconciler?.stampNew(file, archive, downloaded) ?? Promise.resolve(),
      });

      this.aiCommentCapabilityReporter?.dispose();
      this.aiCommentCapabilityReporter = new DesktopCapabilityReporter({
        apiClient: () => this.apiClient,
        settings: () => this.settings,
        delegatedToCli: () => this.cliDelegationActive,
        byok: () => this.byokService ?? null,
        pluginVersion: this.manifest.version,
        schedule: (cb, delay) => this.scheduleTrackedTimeout(cb, delay),
        clearSchedule: (id) => {
          window.clearTimeout(id);
          this.pendingTimeouts.delete(id);
        },
      });

      this.transcriptionCapabilityReporter?.dispose();
      this.transcriptionCapabilityReporter = new TranscriptionCapabilityReporter({
        apiClient: () => this.apiClient,
        settings: () => this.settings,
        schedule: (cb, delay) => this.scheduleTrackedTimeout(cb, delay),
        clearSchedule: (id) => {
          window.clearTimeout(id);
          this.pendingTimeouts.delete(id);
        },
      });

      this.aiCommentJobProcessor?.stop();
      this.aiCommentJobProcessor = new AICommentJobProcessor({
        app: this.app,
        apiClient: () => this.apiClient,
        settings: () => this.settings,
        isSuspended: () => this.cliDelegationActive,
        saveSettings: () => this.saveSettingsPartial({}, { reinitialize: false, notify: false }),
        archiveLookupService: () => this.archiveLookupService,
        ingestRemoteArchive: (archiveId) =>
          this.remoteArchiveIngestService?.ingestArchiveById(archiveId, 'ai_comment_job') ??
          Promise.resolve('skipped' as const),
        isArchiveLibrarySyncRunning: () => this.archiveLibrarySyncService?.isRunning ?? false,
        refreshTimelineView: () => this.refreshTimelineView(),
        notify: (msg, timeout) => new Notice(msg, timeout),
        localLockRegistry: this.localLockRegistry,
      });

      this.transcriptionJobProcessor?.stop();
      this.transcriptionJobProcessor = new TranscriptionJobProcessor({
        app: this.app,
        apiClient: () => this.apiClient,
        settings: () => this.settings,
        archiveLookupService: () => this.archiveLookupService,
        ingestRemoteArchive: (archiveId) =>
          this.remoteArchiveIngestService?.ingestArchiveById(archiveId, 'transcription_job') ??
          Promise.resolve('skipped' as const),
        isArchiveLibrarySyncRunning: () => this.archiveLibrarySyncService?.isRunning ?? false,
        mediaPathResolver: () => this.mediaPathResolver,
        toAbsoluteVaultPath: (path) => this.toAbsoluteVaultPath(path),
        downloadWithYtDlp: async (url, platform, postId, signal) => {
          if (!await YtDlpDetector.isAvailable()) return null;

          const vaultBasePath = (this.app.vault.adapter as unknown as { basePath: string }).basePath;
          const basePath = this.settings.mediaPath || 'attachments/social-archives';
          const platformFolder = `${basePath}/${platform}`;
          const outputPath = `${vaultBasePath}/${platformFolder}`;

          const folderExists = await this.app.vault.adapter.exists(platformFolder);
          if (!folderExists) {
            await this.app.vault.createFolder(platformFolder);
          }

          const sanitizedPostId = postId.replace(/[^a-z0-9_-]/gi, '_');
          const filename = `${platform}_${sanitizedPostId}_${Date.now()}`;
          const absolutePath = await YtDlpDetector.downloadVideo(url, outputPath, filename, undefined, signal);
          const videoFilename = absolutePath.split(/[/\\]/).pop() || '';
          return `${platformFolder}/${videoFilename}`;
        },
	        refreshCapability: () => this.transcriptionCapabilityReporter?.refreshNow() ?? Promise.resolve(),
	        capabilityHash: () => this.transcriptionCapabilityReporter?.getCapabilityHash(),
	        refreshTimelineView: () => this.refreshTimelineView(),
	        loadPendingUploads: () => this.loadTranscriptionPendingUploads(),
	        savePendingUploads: (records) => this.saveTranscriptionPendingUploads(records),
        notify: (msg, timeout) => new Notice(msg, timeout),
        localLockRegistry: this.localLockRegistry,
      });

      // YouTube caption languages: note caption sections ↔ server language set.
      this.captionVariantSyncService = new CaptionVariantSyncService({
        app: this.app,
        apiClient: () => this.apiClient,
        findBySourceArchiveId: (id) => this.archiveLookupService?.findBySourceArchiveId(id) ?? null,
        withMarkdownWriteLock: (archiveId, fn) =>
          this.localLockRegistry.withLock({ kind: 'markdownWrite', archiveId }, fn),
        getClientId: () => this.settings.syncClientId || undefined,
        refreshTimelineView: () => this.refreshTimelineView(),
        notify: (msg) => new Notice(msg),
      });

      // Create ArchiveDeleteSyncService
      this.archiveDeleteSyncService = new ArchiveDeleteSyncService({
        apiClient: () => this.apiClient,
        settings: () => this.settings,
        saveSettings: () => this.saveSettingsPartial({}, { reinitialize: false }),
        app: this.app,
        findBySourceArchiveId: (id) => this.archiveLookupService?.findBySourceArchiveId(id) ?? null,
        findByOriginalUrl: (url) => this.archiveLookupService?.findByOriginalUrl(url) ?? [],
        isLibrarySyncRunning: () => this.archiveLibrarySyncService?.isRunning ?? false,
        notify: (msg, timeout) => new Notice(msg, timeout),
      });

      // Initialize ArchiveDeleteSyncService (must happen after archiveLookupService is initialized)
      if (this.archiveLookupService) {
        this.archiveDeleteSyncService.initialize(
          this.archiveLookupService.onArchivedFileDeleted.bind(this.archiveLookupService)
        );
      }

      // Create PendingJobOrchestrator
      // Services below are guaranteed initialized above in this method.
      const completionService = this.archiveCompletionService;
      const localCoordinator = this.localArchiveCoordinator;
      if (!completionService || !localCoordinator) {
        throw new Error('Required services not initialized');
      }

      this.pendingJobOrchestrator = new PendingJobOrchestrator({
        pendingJobsManager: this.pendingJobsManager,
        apiClient: () => this.apiClient,
        settings: () => this.settings,
        archiveJobTracker: this.archiveJobTracker,
        processingJobs: this.processingJobs,
        processCompletedJob: (job, payload) => completionService.processCompletedJob(job, payload),
        processFailedJob: (job, msg, code) => completionService.processFailedJob(job, msg, code),
        processBatchArchiveResult: (result, id, path) =>
          this.processBatchArchiveResult(
            result as import('./services/WorkersAPIClient').BatchArchiveJobStatusResponse,
            id,
            path
          ),
        fetchNaverCafeLocally: (...args) => localCoordinator.fetchNaverCafeLocally(...args),
        fetchNaverBlogLocally: (...args) => localCoordinator.fetchNaverBlogLocally(...args),
        fetchBrunchLocally: (...args) => localCoordinator.fetchBrunchLocally(...args),
        fetchNaverWebtoonLocally: (...args) => localCoordinator.fetchNaverWebtoonLocally(...args),
        markRecentlyArchivedUrl: (url) => this.markRecentlyArchivedUrl(url),
        buildPendingJobDedupKey: (job) => this.buildPendingJobDedupKey(job),
        removeDuplicatePendingJob: (job, reason) => this.removeDuplicatePendingJob(job, reason),
        schedule: (cb, delay) => this.scheduleTrackedTimeout(cb, delay),
        notify: (msg, timeout) => new Notice(msg, timeout),
      });

      await this.ensureRuntimeScopedSyncClient('startup');
      // Composer posts upload while signed in and wait in the queue otherwise
      // (sign-in and sign-out both re-init). At layout-ready: until then the
      // vault is still loading, and flush() drops entries whose note it can't find.
      this.app.workspace.onLayoutReady(() => {
        // Signed in or not: local-only vaults hold old notes too.
        this.angleBracketNoteRepair ??= new AngleBracketNoteRepairService({
          app: this.app,
          settings: () => this.settings,
          saveSettings: () => this.saveSettingsPartial({}, { reinitialize: false, notify: false }),
          waitForIndex: () => this.waitForMetadataCacheResolved(),
          isOpen: (path) => isFileOpenInEditor(this.app.workspace, path),
        });
        this.scheduleTrackedTimeout(() => void this.angleBracketNoteRepair?.runIfNeeded(), 8000);
        if (isAuthenticated(this)) {
          this.composedPresence?.start();
          this.composedReconciler?.start();
          void this.composedPostSync?.onPluginLoad();
          // After the metadata cache resolves (it waits for it), before the
          // library sync auto-start: existing composed notes get a baseline.
          this.scheduleTrackedTimeout(() => void this.composedPostMigration?.runIfNeeded(), 5000);
        } else {
          this.composedPostSync?.onPluginUnload();
          this.composedReconciler?.dispose();
        }
      });
      await this.refreshDesktopAICommentExecutor('startup-before-ws');

      // ── Initialize RealtimeClient & EventBridge ───────────────────────

      if (this.realtimeClient) {
        this.realtimeEventBridge?.clear();
        this.realtimeClient.disconnect();
        this.realtimeClient = undefined;
      }
      // Tear down any prior fallback poller so a re-init starts clean.
      if (this.annotationFallbackPoller) {
        this.annotationFallbackPoller.stop();
        this.annotationFallbackPoller = undefined;
      }

      if (this.settings.username) {
        // Create ticket fetcher for private WS channel (requires auth)
        const ticketFetcher = this.settings.authToken
          ? async () => {
              try {
                if (!this.apiClient) return null;
                const result = await this.apiClient.getWsTicket();
                return result.ticket;
              } catch {
                return null;
              }
            }
          : undefined;

        this.realtimeClient = new RealtimeClient(
          API_ENDPOINT,
          this.settings.username,
          this.events,
          ticketFetcher
        );

        // §5.8 + §5.9: when the Realtime WS falls back to the public channel,
        // run a 30 s ± 5 s jitter polling loop that re-fetches the user's
        // archive delta (includeDeleted=true) so annotation/action events
        // missed on the public channel still reach the vault. Stops as soon
        // as the private channel is restored.
        if (this.apiClient && this.annotationSyncService) {
          const apiClient = this.apiClient;
          const annotationSync = this.annotationSyncService;
          this.annotationFallbackPoller = new AnnotationFallbackPoller({
            apiClient,
            onArchiveUpdate: (archive): void => {
              // By id, else a single URL match that is not a local-only clip.
              const file = annotationSync.resolveFile(archive.id, archive.originalUrl);
              if (!file) return;

              void this.localLockRegistry.withLocks(
                [
                  { kind: 'archiveMaterialization', archiveId: archive.id },
                  { kind: 'markdownWrite', archiveId: archive.id },
                ],
                async (): Promise<void> => {
                  if (typeof archive.isBookmarked === 'boolean') {
                    await this.archiveStateSyncService?.reconcileFromLibrarySync(
                      file,
                      archive.id,
                      archive.isBookmarked,
                    );
                  }

                  if (typeof archive.isLiked === 'boolean') {
                    await this.likeStateSyncService?.reconcileFromLibrarySync(
                      file,
                      archive.id,
                      archive.isLiked,
                    );
                  }

                  const hasAnnotations =
                    (archive.userHighlightCount ?? 0) > 0 ||
                    (archive.userNoteCount ?? 0) > 0 ||
                    (archive.userNotes?.length ?? 0) > 0 ||
                    (archive.userHighlights?.length ?? 0) > 0 ||
                    (archive.mediaMarks?.length ?? 0) > 0;
                  if (hasAnnotations) {
                    await annotationSync.applyAnnotationState(file, archive);
                  }
                },
              ).catch((error: unknown): void => {
                console.warn(
                  '[Social Archiver] Annotation fallback reconcile failed:',
                  archive.id,
                  error instanceof Error ? error.message : String(error),
                );
              });
            },
          });
          this.realtimeClient.onDegraded = () => {
            this.annotationFallbackPoller?.start();
          };
          this.realtimeClient.onRecovered = () => {
            this.annotationFallbackPoller?.stop();
          };
        }

        // Set up RealtimeEventBridge
        // Need a reference to `this` for the reactive accessors below
        // eslint-disable-next-line @typescript-eslint/no-this-alias -- captured for use inside reactive getter accessors below
        const self = this;

        if (this.realtimeEventBridge) {
          this.realtimeEventBridge.clear();
        }
        this.realtimeEventBridge = new RealtimeEventBridge({
          events: this.events,
          pendingJobsManager: this.pendingJobsManager,
          archiveJobTracker: this.archiveJobTracker,
          crawlJobTracker: this.crawlJobTracker,
          acknowledgePendingPosts: (ids: string[]) =>
            this.subscriptionManager?.acknowledgePendingPosts(ids) ?? Promise.resolve(),
          archiveLookupService: this.archiveLookupService,
          annotationSyncService: this.annotationSyncService,
          linkRelationSyncService: this.linkRelationSyncService,
          archiveStateSyncService: this.archiveStateSyncService,
          likeStateSyncService: this.likeStateSyncService,
          shareStateSyncService: this.shareStateSyncService,
          commentStateSyncService: this.commentStateSyncService,
          locationFrontmatterSyncService: this.locationFrontmatterSyncService,
          productFrontmatterSyncService: this.productFrontmatterSyncService,
          recoverLocationFrontmatterSync: async (): Promise<boolean> => {
            const librarySync = this.archiveLibrarySyncService;
            if (!librarySync || librarySync.isRunning) return false;
            if (this.settings.archiveLibrarySync) {
              this.settings.archiveLibrarySync.resumeOffset = 0;
              this.settings.archiveLibrarySync.runAnchorTime = '';
            }
            await librarySync.startSync('manual-reconcile');
            return librarySync.getState().phase === 'completed';
          },
          archiveDeleteSyncService: this.archiveDeleteSyncService ?? undefined,
          archiveTagOutboundService: this.archiveTagOutboundService,
          tagStore: this.tagStore,
          authorProfileOutboundService: this.authorProfileOutboundService,
          app: this.app,
          settings: () => this.settings,
          apiClient: () => this.apiClient,
          processCompletedJob: (job, payload) => completionService.processCompletedJob(job, payload),
          processFailedJob: (job, msg) => completionService.processFailedJob(job, msg),
          saveSubscriptionPost: (post) => this.saveSubscriptionPost(post),
          syncSubscriptionPosts: (trigger?: string) => this.syncSubscriptionPosts(trigger),
          refreshSubscriptions: () => this.subscriptionManager?.refresh() ?? Promise.resolve(),
          createProfileNote: (msg) => this.createProfileNote(msg),
          applyAuthorProfileUpdate: (profile) => this.authorProfileSyncService?.applyInboundProfile(profile) ?? Promise.resolve(),
          syncAuthorProfiles: () => this.authorProfileSyncService?.syncAllFromServer() ?? Promise.resolve(),
          catchUpArchiveTags: () => this.catchUpArchiveTagsAfterReconnect(),
          refreshBillingUsage: () => refreshUserBillingUsage(this, { notify: true }),
          refreshBillingEvents: async () => {
            if (!this.apiClient) return [];
            return this.apiClient.getActiveBillingEvents();
          },
          commitBillingEvents: (events) => this.billingEventsStore.setEvents(events),
          shouldShowBillingEventNotice: (event) =>
            this.billingEventNoticer?.shouldShow(event) ?? false,
          markBillingEventNoticed: (eventId) => this.billingEventNoticer?.markShown(eventId),
          refreshTimelineView: () => this.refreshTimelineView(),
          canExecuteAICommentJobs: () => !ObsidianPlatform.isMobile,
          aiCommentJobProcessor: this.aiCommentJobProcessor,
          canExecuteTranscriptionJobs: () => !ObsidianPlatform.isMobile,
          transcriptionJobProcessor: this.transcriptionJobProcessor,
          captionVariantSyncService: this.captionVariantSyncService,
          processPendingSyncQueue: () => this.syncQueueConsumer?.consume() ?? Promise.resolve(),
          processSyncQueueItem: (queueId, archiveId, clientId) =>
            this.mobileSyncService?.processSyncQueueItem(queueId, archiveId, clientId) ?? Promise.resolve(false),
          getReadableErrorMessage: (code, msg) => this.getReadableErrorMessage(code, msg),
          processingJobs: this.processingJobs,
          hasRecentlyArchivedUrl: (url: string) => this.hasRecentlyArchivedUrl(url),
          ingestRemoteArchive: (archiveId: string, source: 'client_sync' | 'archive_complete') =>
            this.remoteArchiveIngestService?.ingestArchiveById(archiveId, source) ?? Promise.resolve('skipped' as const),
          notify: (msg, timeout) => new Notice(msg, timeout),
          schedule: (cb, delay) => this.scheduleTrackedTimeout(cb, delay),
          localLockRegistry: this.localLockRegistry,
          reconcileInlineImageState: (file, archive): Promise<void> => this.reconcileInlineImages(file, archive),
          currentCrawlWorkerJobId: {
            get value() { return self.currentCrawlWorkerJobId; },
            set value(v) { self.currentCrawlWorkerJobId = v; },
          },
          wsPostBatchCount: {
            get value() { return self.wsPostBatchCount; },
            set value(v) { self.wsPostBatchCount = v; },
          },
          wsPostBatchTimer: {
            get value() { return self.wsPostBatchTimer; },
            set value(v) { self.wsPostBatchTimer = v; },
          },
        });
        this.realtimeEventBridge.setup();

        this.collectionRealtimeListener?.clear();
        this.collectionRealtimeListener = new CollectionRealtimeListener({
          events: this.events,
          syncClientId: () => this.settings.syncClientId,
          performSync: () => this.collectionSync.performSync(),
          onRemoteChange: (collectionIds) => this.events.trigger('collections:remote-change', collectionIds),
          onActivity: (data) => this.collectionActivityNotifier.show(data),
        });
        this.collectionRealtimeListener.setup();

        // Connect to WebSocket (async - private channel needs ticket fetch)
        void this.realtimeClient.connect();
      }

      // Initialize SubscriptionManager for pending posts sync
      if (this.settings.authToken && this.settings.username) {
        await this.ensureSubscriptionManagerReady();

        // Sync pending subscription posts on startup (delayed to not block UI)
        this.scheduleTrackedTimeout(() => { void this.syncSubscriptionPosts('startup'); }, 3000);

        // Start low-frequency recovery polling for missed pending posts
        this.subscriptionSyncService?.startRecoveryPolling();

        // Pull tag definitions, then the archive-tag mappings, from the server.
        if (this.apiClient) {
          this.scheduleTrackedTimeout(() => {
            void this.catchUpArchiveTags().catch((error) => {
              console.debug('[Social Archiver] Archive tag catch-up at startup failed:', error);
            });
          }, 4000);
        }

        this.scheduleTrackedTimeout(() => {
          void this.collectionSync.performSync();
        }, 4500);

        if (this.authorProfileSyncService) {
          this.scheduleTrackedTimeout(() => {
            void this.authorProfileSyncService?.syncAllFromServer()
              .then(() => { this.refreshTimelineView(); })
              .catch((error) => {
                console.warn('[Social Archiver] Author profile sync failed:', error);
              });
          }, 4500);
        }

        // Catch up on pending mobile sync queue items missed while offline
        if (this.settings.syncClientId) {
          this.scheduleTrackedTimeout(() => { void this.syncQueueConsumer?.consume(); }, 5000);
        }

        if (this.settings.syncClientId) {
          await this.refreshDesktopAICommentExecutor('startup-after-subscription', { reconnectRealtime: true }).catch((error) => {
            console.warn('[Social Archiver] Failed to report AI comment capability:', error);
          });
        }

        // Auto-start Archive Library Sync on startup.
        //
        // Conditions:
        //   1. Never completed → fresh bootstrap or an interrupted run.
        //   2. Completed more than LIBRARY_SYNC_MAX_AGE_MS ago → periodic
        //      refresh to backfill drift (new archives from other clients,
        //      `sourceArchiveId` frontmatter on older notes, etc.).
        //      Real-time WebSocket delta covers most cases, but when the
        //      vault has been opened after a long gap, or when individual
        //      action broadcasts were missed, a full sweep catches up.
        //   3. After the archive-state/delete sync fix, run one full reconcile once
        //      even for recently completed libraries. This repairs users whose
        //      delta cursor already advanced past missed inbox/archive flips or
        //      server-side deletes.
        //   4. Recently completed + backfill done → lightweight delta catch-up.
        //      This closes the common gap where web/mobile moved inbox items
        //      to archive while Obsidian was closed, so no private WS event or
        //      foreground focus catch-up could fire.
        if (this.settings.syncClientId) {
          const LIBRARY_SYNC_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
          const libSync = this.settings.archiveLibrarySync;
          const completedAt = libSync?.completedAt;
          const completedAtMs = completedAt ? Date.parse(completedAt) : 0;
          const stale =
            completedAtMs > 0 &&
            Date.now() - completedAtMs > LIBRARY_SYNC_MAX_AGE_MS;
          const shouldAutoStart = !libSync || !libSync.completedAt || stale;
          const needsArchiveStateReconcileBackfill = this.needsArchiveStateReconcileBackfill();
          // Commerce needs one full walk. `stale` cannot deliver it: the delta
          // sweep refreshes `completedAt` on every run, so an established vault
          // never crosses the 7-day threshold and never takes the branch above.
          const needsProductReconcileBackfill = this.needsProductReconcileBackfill();
          const needsLocationReconcileBackfill = this.needsLocationReconcileBackfill();

          if (shouldAutoStart) {
            // Delay to let services fully initialise before starting sync
            this.scheduleTrackedTimeout(() => {
              void this.startArchiveLibrarySyncWhenTimelineIdle();
            }, 8000);
          } else if (
            needsArchiveStateReconcileBackfill
            || needsProductReconcileBackfill
            || needsLocationReconcileBackfill
          ) {
            this.scheduleTrackedTimeout((): void => {
              void this.startArchiveStateReconcileBackfillWhenTimelineIdle();
            }, 8000);
          } else {
            this.scheduleTrackedTimeout((): void => {
              void this.archiveLibrarySyncService?.startDeltaSync('delta-catch-up');
            }, 8000);
          }
        }

        // Start Naver local subscription poller (blog + cafe)
        if (this.settings.naverCookie) {
          if (this.naverPoller) {
            console.debug('[Social Archiver] Stopping existing NaverPoller before restart');
            void this.naverPoller.stop();
          }
          this.naverPoller = new NaverSubscriptionPoller(this);
          void this.naverPoller.start();
        }

        // Start Brunch local subscription poller
        {
          if (this.brunchPoller) {
            console.debug('[Social Archiver] Stopping existing BrunchPoller before restart');
            void this.brunchPoller.stop();
          }
          this.brunchPoller = new BrunchSubscriptionPoller(this);
          void this.brunchPoller.start();
        }

        // Start Webtoon sync service
        {
          if (this.webtoonSyncService) {
            console.debug('[Social Archiver] Stopping existing WebtoonSyncService before restart');
            void this.webtoonSyncService.stop();
          }
          this.webtoonSyncService = new WebtoonSyncService(this);
          void this.webtoonSyncService.start();
        }
      }

    } catch {
      new Notice('Failed to initialize Social Archiver. Check console for details.');
    }
  }

  // ============================================================================
  // Subscription Sync
  // ============================================================================

  /**
   * Sync pending subscription posts from server to vault
   */
  /**
   * Check pending jobs and process completions.
   * Public API used by ArchiveModal, TimelineContainer, PostCardRenderer.
   */
  async checkPendingJobs(): Promise<void> {
    return this.pendingJobOrchestrator?.checkPendingJobs();
  }

  async syncSubscriptionPosts(trigger?: string): Promise<SyncSubscriptionResult> {
    return this.subscriptionSyncService?.syncSubscriptionPosts(trigger)
      ?? { total: 0, saved: 0, failed: 0 };
  }

  // ============================================================================
  // Profile Note
  // ============================================================================

  /**
   * Create a profile-only note when posts fail to load
   */
  private async createProfileNote(message: WsProfileMetadataMessage): Promise<void> {
    await this.subscriptionSyncService?.createProfileNote(message);
  }

  // ============================================================================
  // Save Subscription Post
  // ============================================================================

  /**
   * Save a single subscription post to vault
   */
  /**
   * Save a pending post. With the server row (client-sync queue paths), a
   * composed post joins two-way sync: a new note gets its baseline, a note
   * already here reconciles (pull / conflict / push), under the archive locks.
   */
  private async saveSubscriptionPost(pendingPost: PendingPost, archive?: UserArchive): Promise<boolean> {
    const subscriptionSync = this.subscriptionSyncService;
    if (!subscriptionSync) return false;
    const reconciler = this.composedReconciler;
    if (!archive || !reconciler || !isComposedServerRow(archive)) return subscriptionSync.saveSubscriptionPost(pendingPost);
    return this.withArchiveWriteLocks(archive.id, async () => {
      const result = await subscriptionSync.saveSubscriptionPostDetailed(pendingPost);
      await reconciler.afterQueueSave(result, archive);
      return result.status !== 'failed';
    });
  }

  // ============================================================================
  // User Archive Conversion
  // ============================================================================

  convertUserArchiveToPostData(archive: UserArchive): PostData {
    return convertUserArchiveToPostData(archive);
  }

  // ============================================================================
  // View Management
  // ============================================================================

  /**
   * Refresh Timeline View if it exists
   */
  public refreshTimelineView(): void {
    const leaves = this.app.workspace.getLeavesOfType('social-archiver-timeline');
    for (const leaf of leaves) {
      const view = leaf.view;
      if (view && 'refresh' in view && typeof view.refresh === 'function') {
        (view.refresh as () => void)();
      }
    }
  }

  /** A collection asked for before a timeline view existed (see openCollectionInTimeline). */
  private pendingTimelineCollectionId: string | null = null;

  /** Open a collection in the timeline, opening the timeline first when none is open. */
  public async openCollectionInTimeline(collectionId: string): Promise<void> {
    if (this.app.workspace.getLeavesOfType(VIEW_TYPE_TIMELINE).length === 0) {
      await this.activateTimelineView();
    }
    const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_TIMELINE)[0];
    if (!leaf) return;
    // A background leaf is a deferred placeholder until revealed; awaiting loads the real view.
    await this.app.workspace.revealLeaf(leaf);
    if (leaf.view instanceof TimelineView) {
      leaf.view.openCollection(collectionId);
      return;
    }
    // Still a stand-in: the view type registers only once onload has finished
    // initializing services. The timeline takes this when it opens.
    this.pendingTimelineCollectionId = collectionId;
  }

  /** For a newly opened timeline: the collection asked for before it existed, once. */
  public consumePendingTimelineCollection(): string | null {
    const collectionId = this.pendingTimelineCollectionId;
    this.pendingTimelineCollectionId = null;
    return collectionId;
  }

  /**
   * Collections are created once: settings saves re-run initializeServices(),
   * and the store must keep its session state (id remaps, queued pass). Each
   * init only re-scopes it to whoever is signed in now.
   */
  private ensureCollectionServices(): void {
    if (!this.collectionStore) {
      this.collectionStore = new CollectionStore({
        load: (key) => this.app.loadLocalStorage(key) as unknown,
        save: (key, value) => this.app.saveLocalStorage(key, value),
      });
      this.collectionSync = new CollectionSyncService({
        store: this.collectionStore,
        api: () => this.apiClient,
        isAuthenticated: () => isAuthenticated(this),
        schedule: (callback, delay) => this.scheduleTrackedTimeout(callback, delay),
        cancel: (handle) => window.clearTimeout(handle),
      });
      this.collectionService = new CollectionService({
        store: this.collectionStore,
        sync: this.collectionSync,
        api: () => this.apiClient,
        isAuthenticated: () => isAuthenticated(this),
        username: () => this.settings.username || null,
      });
      this.collectionUi = new CollectionUiActions({
        app: this.app,
        service: this.collectionService,
        store: this.collectionStore,
        isSignedIn: () => isAuthenticated(this) && Boolean(this.settings.username),
        username: () => this.settings.username || null,
        currentDisplayMode: () => toCollectionDisplayMode(this.settings.timelineViewMode ?? 'timeline'),
        openCollection: (collectionId) => {
          void this.openCollectionInTimeline(collectionId);
        },
        authorProfiles: {
          load: async () => (await this.workersApiClient.getUserAuthorProfiles()).profiles,
          save: (profiles) => this.workersApiClient.upsertUserAuthorProfiles(profiles, this.settings.syncClientId),
        },
        createBase: (collectionId) => this.createCollectionBase(collectionId),
      });
      this.collectionPropertyMirror = new CollectionPropertyMirror({
        app: this.app,
        store: this.collectionStore,
        enabled: () => this.settings.collectionPropertyMirror === true,
        listArchiveIds: () => this.archiveLookupService?.listSourceArchiveIds() ?? [],
        fileFor: (archiveId) => this.archiveLookupService?.findBySourceArchiveId(archiveId) ?? null,
        markUiModify: (path) => this.markTimelineUiModify(path),
        schedule: (callback, delay) => this.scheduleTrackedTimeout(callback, delay),
        cancel: (handle) => window.clearTimeout(handle),
      });
    }
    if (this.settings.collectionPropertyMirror) this.collectionPropertyMirror?.start();
    else this.collectionPropertyMirror?.stop();
    this.collectionSync.start();
    this.collectionStore.switchUser(isAuthenticated(this) && this.settings.username ? this.settings.username : null);
  }

  /** Tell open timelines a note write is ours: no refresh, no automatic re-share. */
  private markTimelineUiModify(path: string): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_TIMELINE)) {
      if (leaf.view instanceof TimelineView) leaf.view.registerUIModify(path);
    }
  }

  /** Settings toggle for the `archiveCollections` property. Turning it off removes what it wrote. */
  public async setCollectionPropertyMirror(enabled: boolean): Promise<void> {
    if (this.settings.collectionPropertyMirror === enabled) return;
    await this.saveSettingsPartial({ collectionPropertyMirror: enabled }, { reinitialize: false, notify: false });
    if (enabled) {
      this.collectionPropertyMirror?.start();
      await this.collectionPropertyMirror?.reconcile();
    } else {
      this.collectionPropertyMirror?.stop();
      await this.collectionPropertyMirror?.clearAll();
    }
  }

  /** "Create base from collection" (O7). Bases filter on properties, so the mirror comes first. */
  private async createCollectionBase(collectionId: string): Promise<void> {
    const collection = this.collectionStore.getCollection(collectionId);
    if (!collection) return;
    if (!this.settings.collectionPropertyMirror) {
      const confirmed = await showConfirmModal(this.app, {
        title: t('col.base.enableMirrorTitle'),
        message: t('col.base.enableMirrorBody'),
        confirmText: t('col.base.enableMirrorConfirm'),
        cancelText: t('col.edit.cancel'),
      });
      if (!confirmed) return;
      await this.setCollectionPropertyMirror(true);
    }
    try {
      const { file, created } = await writeCollectionBase(this.app, this.settings.archivePath, collection.name);
      await this.app.workspace.getLeaf('tab').openFile(file);
      if (created) new Notice(t('col.base.created', { path: file.path }));
    } catch (error) {
      console.error('[Social Archiver] Creating a collection base failed:', error);
      new Notice(t('col.failed'));
    }
  }

  private collectionActivityNotifierInstance?: CollectionActivityNotifier;

  private get collectionActivityNotifier(): CollectionActivityNotifier {
    this.collectionActivityNotifierInstance ??= new CollectionActivityNotifier({
      openCollection: (collectionId) => {
        void this.openCollectionInTimeline(collectionId);
      },
      markOpened: async (notificationId) => {
        await this.apiClient?.markNotificationOpened(notificationId);
      },
    });
    return this.collectionActivityNotifierInstance;
  }

  public async reconcileArchiveLocation(archiveId: string): Promise<void> {
    await this.locationFrontmatterSyncService?.reconcileArchiveIds([archiveId]);
  }

  /**
   * Open the archive modal
   */
  public openArchiveModal(initialUrl?: string): void {
    if (initialUrl) {
      const webtoonService = new NaverWebtoonLocalService();
      const urlInfo = webtoonService.parseUrl(initialUrl);
      if (urlInfo) {
        const modal = new WebtoonArchiveModal(this.app, this, initialUrl);
        modal.open();
        return;
      }
    }

    const modal = new ArchiveModal(this.app, this, initialUrl);
    modal.open();
  }

  /**
   * Open the Webtoon Archive Modal directly
   */
  public openWebtoonArchiveModal(initialUrl?: string): void {
    const modal = new WebtoonArchiveModal(this.app, this, initialUrl);
    modal.open();
  }

  /**
   * Refresh all open timeline views
   */
  public async refreshAllTimelines(): Promise<void> {
    const timelineLeaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_TIMELINE);
    for (const leaf of timelineLeaves) {
      const view = leaf.view;
      if (view instanceof TimelineView) {
        await view.refresh();
      }
    }
  }

  /**
   * Resolve local video file paths referenced by a note.
   * Delegates to MediaPathResolver.
   */
  public async resolveLocalVideoPathsInNote(filePath: string): Promise<string[]> {
    return this.mediaPathResolver.resolveLocalVideoPathsInNote(filePath);
  }

  // ============================================================================
  // Batch Transcription
  // ============================================================================

  private initBatchTranscriptionManager(): void {
    const deps: BatchTranscriptionManagerDeps = {
      app: this.app,
      settings: this.settings,
      resolveLocalVideoPathsInNote: (filePath) => this.mediaPathResolver.resolveLocalVideoPathsInNote(filePath),
      collectMarkdownFiles: (folder) => this.collectMarkdownFiles(folder),
      toAbsoluteVaultPath: (path) => this.toAbsoluteVaultPath(path),
      appendTranscriptSection: (content, result) => this.appendTranscriptSection(content, result),
      extractDownloadableVideoUrls: (fm) => this.mediaPathResolver.extractDownloadableVideoUrls(fm),
      downloadMedia: async (media, platform, postId, authorUsername) => {
        const { MediaHandler } = await import('./services/MediaHandler');
        const handler = new MediaHandler({
          vault: this.app.vault,
          app: this.app,
          workersClient: this.apiClient,
          basePath: this.settings.mediaPath,
        });
        return handler.downloadMedia(media, platform as Platform, postId, authorUsername);
      },
      isYtDlpUrl: (url) => {
        return YtDlpDetector.isSupportedUrl(url);
      },
      downloadWithYtDlp: async (url, platform, postId, signal) => {
        if (!await YtDlpDetector.isAvailable()) return null;

        const vaultBasePath = (this.app.vault.adapter as unknown as { basePath: string }).basePath;
        const basePath = this.settings.mediaPath || 'attachments/social-archives';
        const platformFolder = `${basePath}/${platform}`;
        const outputPath = `${vaultBasePath}/${platformFolder}`;

        const folderExists = await this.app.vault.adapter.exists(platformFolder);
        if (!folderExists) {
          await this.app.vault.createFolder(platformFolder);
        }

        const sanitizedPostId = postId.replace(/[^a-z0-9_-]/gi, '_');
        const filename = `${platform}_${sanitizedPostId}_${Date.now()}`;
        const absolutePath = await YtDlpDetector.downloadVideo(url, outputPath, filename, undefined, signal);

        const videoFilename = absolutePath.split(/[/\\]/).pop() || '';
        return `${platformFolder}/${videoFilename}`;
      },
      refreshTimelineView: () => this.refreshTimelineView(),
      localLockRegistry: this.localLockRegistry,
    };
    this.batchTranscriptionManager = new BatchTranscriptionManager(deps);
    this.batchTranscriptionManager.tryRestore();

    if (this.batchTranscriptionManager.getStatus() === 'paused') {
      const tag = this.batchTranscriptionManager.getProgress().tag;
      const scope = tag ? ` (#${tag})` : '';
      new Notice(`Interrupted batch transcription${scope} restored. Use command palette to resume.`, 8000);
    }
  }

  public async startBatchTranscription(mode: BatchMode, options?: BatchStartOptions): Promise<void> {
    if (ObsidianPlatform.isMobile) {
      new Notice('Video transcription batch is only available on desktop.');
      return;
    }

    if (!this.settings.transcription?.enabled) {
      new Notice('Enable Whisper transcription in settings first.');
      return;
    }

    if (!this.batchTranscriptionManager) {
      this.initBatchTranscriptionManager();
    }

    const manager = this.batchTranscriptionManager;
    if (!manager) {
      console.error('[Social Archiver] BatchTranscriptionManager could not be initialized');
      return;
    }

    this.batchTranscriptionNotice?.dismiss();
    this.batchTranscriptionNotice = new BatchTranscriptionNotice(manager);
    this.batchTranscriptionNotice.show();

    await manager.start(mode, options);
  }

  /**
   * Extract downloadable video URLs from frontmatter media and videoDownloadFailedUrls.
   * Delegates to MediaPathResolver.
   */
  public extractDownloadableVideoUrls(fm: Record<string, unknown>): string[] {
    return this.mediaPathResolver.extractDownloadableVideoUrls(fm);
  }

  /**
   * Legacy batch transcribe (delegates to new manager)
   */
  public async batchTranscribeVideosInNotes(): Promise<void> {
    await this.startBatchTranscription('transcribe-only');
  }

  private collectMarkdownFiles(folder: TFolder): TFile[] {
    const files: TFile[] = [];
    for (const child of folder.children) {
      if (child instanceof TFile && child.extension === 'md') {
        files.push(child);
      } else if (child instanceof TFolder) {
        files.push(...this.collectMarkdownFiles(child));
      }
    }
    return files;
  }

  private toAbsoluteVaultPath(vaultPath: string): string {
    const adapter = this.app.vault.adapter as unknown as { basePath?: string };
    const basePath = adapter.basePath || '';
    return basePath ? `${basePath}/${vaultPath}` : vaultPath;
  }

  private appendTranscriptSection(content: string, result: TranscriptionResult): string {
    if (parseTranscriptSections(content).length > 0) {
      return content;
    }

    const body = this.transcriptFormatter.formatWhisperTranscript(result.segments);
    if (!body) {
      return content;
    }

    const normalizedContent = content.replace(/\s+$/, '');
    return `${normalizedContent}\n\n---\n\n## Transcript\n\n${body}\n`;
  }

  /** Localize a note's preserved article body images (callers hold the archive write locks). */
  private async reconcileInlineImages(file: TFile, archive: UserArchive): Promise<void> {
    this.inlineImageLocalizer ??= new InlineImageLocalizer({ app: this.app, settings: (): SocialArchiverSettings => this.settings });
    await this.inlineImageLocalizer.reconcile(file, archive);
  }

  private async reconcileTranscriptFromLibrarySync(file: TFile, archive: UserArchive): Promise<void> {
    const transcript = archive.whisperTranscript;
    if (!transcript?.segments?.length) return;

    const segments = transcript.segments.map((segment, index) => ({
      id: typeof segment.id === 'number' ? segment.id : index,
      start: segment.start,
      end: typeof segment.end === 'number' ? segment.end : segment.start + 1,
      text: segment.text,
    }));
    const body = this.transcriptFormatter.formatWhisperTranscript(segments);
    if (!body) return;

    const resultId = archive.transcriptResultId || transcript.transcriptResultId || `${archive.id}:whisper:${transcript.language}`;
    const updatedAt = archive.transcriptionUpdatedAt || transcript.updatedAt || new Date().toISOString();

    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      fm.videoTranscribed = true;
      fm.videoTranscribedAt = updatedAt;
      delete fm.videoTranscriptionError;
      fm.transcriptionModel = archive.transcriptionModel || transcript.model || fm.transcriptionModel;
      fm.transcriptionLanguage = archive.transcriptionLanguage || transcript.language;
      if (archive.transcriptionDuration != null || transcript.duration != null) {
        fm.transcriptionDuration = archive.transcriptionDuration ?? transcript.duration;
      }
      fm.transcriptionTime = updatedAt;
      if (archive.transcriptionProcessingTime != null) {
        fm.transcriptionProcessingTime = archive.transcriptionProcessingTime;
      }
      fm.transcriptResultId = resultId;
      const ids = isUnknownArray(fm.transcriptResultIds) ? [...fm.transcriptResultIds] : [];
      if (!ids.includes(resultId)) ids.push(resultId);
      fm.transcriptResultIds = ids;
    });

    await this.app.vault.process(file, (content) => {
      return upsertMarkedTranscript(content, resultId, body);
    });
  }

  // ============================================================================
  // Google Maps Batch Archive
  // ============================================================================

  /**
   * Batch archive Google Maps links from current note
   */
  public async batchArchiveGoogleMapsLinks(content: string, sourceNotePath?: string): Promise<void> {
    await this.batchGoogleMapsArchiver?.batchArchiveGoogleMapsLinks(content, sourceNotePath);
  }

  /**
   * Headless batch archive entry point used by the CLI surface.
   * Resolves the lazily-initialized archiver and forwards to
   * `runBatch()`. Returns the aggregate result for the CLI envelope.
   */
  public async runGoogleMapsBatch(
    links: string[],
    sourceNotePath?: string,
  ): Promise<import('./plugin/jobs/BatchGoogleMapsArchiver').BatchRunResult> {
    if (!this.batchGoogleMapsArchiver) {
      throw new Error('Google Maps batch archiver is not initialized.');
    }
    return this.batchGoogleMapsArchiver.runBatch({
      links,
      sourceNotePath,
      skipConfirmation: true,
    });
  }

  /**
   * Process batch archive result and create documents
   */
  private async processBatchArchiveResult(
    result: import('./services/WorkersAPIClient').BatchArchiveJobStatusResponse,
    pendingJobId?: string,
    sourceNotePath?: string
  ): Promise<void> {
    await this.batchGoogleMapsArchiver?.processBatchArchiveResult(result, pendingJobId, sourceNotePath);
  }

  // ============================================================================
  // URL & Error Helpers
  // ============================================================================

  private isValidUrl(text: string): boolean {
    const normalized = text.trim();
    if (!normalized) return false;
    try {
      const url = new URL(normalized);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
      return detectPlatform(normalized) !== 'post';
    } catch {
      return false;
    }
  }

  getReadableErrorMessage(errorCode: string | undefined, errorMessage: string | undefined): string {
    const fallbackMessages: Record<string, string> = {
      'dead_page': 'This page is unavailable or has been removed',
      'private_account': 'This account is private',
      'blocked': 'Access to this profile is blocked',
      'rate_limited': 'Too many requests. Please try again later',
      'timeout': 'The request timed out. Please try again',
      'not_found': 'Profile not found',
      'login_required': 'This content requires login to view',
      'geo_blocked': 'This content is not available in your region',
      'CRAWL_ERROR': 'Failed to crawl the profile',
    };

    if (errorMessage) {
      return errorMessage;
    }

    if (errorCode && fallbackMessages[errorCode]) {
      return fallbackMessages[errorCode];
    }

    return 'Unknown error occurred';
  }

  // ============================================================================
  // Protocol Handler
  // ============================================================================

  private registerProtocolHandler(): void {
    this.registerObsidianProtocolHandler('social-archive', async (params) => {
      // Clip-batch deep link (bulk import local vault mode) — checked before
      // the single-clip branch; both key off `op` so the order is not
      // semantically load-bearing, but batch stays first for clarity.
      if (params.op === 'clip-batch') {
        await this.handleClipBatchProtocol(params);
        return;
      }

      // Browser clip deep link (extension anonymous mode). Uses `op` rather
      // than `action` because ObsidianProtocolData.action is reserved for
      // the protocol action name itself.
      if (params.op === 'clip') {
        await this.handleClipProtocol(params);
        return;
      }

      // Today's review — the digest email's landing page links here. The day
      // is untrusted: anything that is not YYYY-MM-DD falls back to today.
      if (params.op === 'review') {
        const day = /^\d{4}-\d{2}-\d{2}$/.test(params.day ?? '') ? params.day : undefined;
        await this.reviewFeature?.open(day);
        return;
      }

      if (params.token) {
        await this.handleAuthCompletion(params);
        return;
      }

      if (params.threads === 'connected') {
        new Notice('Threads account connected successfully!');
        return;
      }

      const url = params.url?.trim();

      if (!url) {
        new Notice('No URL provided');
        return;
      }

      if (!this.isValidUrl(url)) {
        new Notice('Invalid or unsupported URL');
        return;
      }

      this.openArchiveModal(url);
    });
  }

  /**
   * Handle `obsidian://social-archive?op=clip` deep links from the browser
   * extension (anonymous local clip flow). Plumbing only — decoding lives in
   * ClipPayloadCodec, the import pipeline in LocalClipService. Works without
   * login: the local clip path never touches the server.
   * See prd-extension-anonymous-local-mode.md (Phase 1).
   */
  private async handleClipProtocol(params: Record<string, string>): Promise<void> {
    // Version gate before any decoding so an outdated plugin still shows a
    // useful message even when a future sender changes the codec itself.
    const uriVersion = params.v ?? '1';
    if (uriVersion !== '1') {
      new Notice(
        'This clip needs a newer version of Social Archiver. Please update the plugin.',
        8000
      );
      return;
    }

    const progressNotice = new Notice('Importing clip...', 0);

    try {
      const { ClipPayloadCodec } = await import('./services/clip/ClipPayloadCodec');
      const { LocalClipService } = await import('./services/clip/LocalClipService');

      const codec = new ClipPayloadCodec();
      const payload =
        params.via === 'clipboard'
          ? codec.decodeClipboardText(await navigator.clipboard.readText())
          : codec.decode(params.payload);

      const clipService = new LocalClipService({
        getOrchestrator: (): ArchiveOrchestrator | undefined => this.orchestrator,
      });
      const { filePath } = await clipService.importClip(payload);

      // Onboarding state: the clip counter drives the anonymous home card in
      // settings and the one-time first-clip celebration copy (PRD S1).
      // Partial save — a full saveSettings() reinitializes every service on
      // the hottest anonymous path.
      const isFirstClip = this.settings.localClipCount === 0;
      await this.saveSettingsPartial(
        { localClipCount: this.settings.localClipCount + 1 },
        { reinitialize: false, notify: true }
      );

      progressNotice.hide();
      const fileName = filePath.split('/').pop() ?? filePath;
      new Notice(
        isFirstClip
          ? t('firstRun.notice.firstClip')
          : t('firstRun.notice.clipped', { fileName })
      );

      const file = this.app.vault.getAbstractFileByPath(filePath);
      if (file instanceof TFile) {
        await this.app.workspace.getLeaf(false).openFile(file);
      }
      this.refreshTimelineView();
      this.maybeAutoUploadClip(filePath);
    } catch (error) {
      progressNotice.hide();
      new Notice(this.describeClipError(error, params.via === 'clipboard'), 8000);
      console.error('[Social Archiver] Clip import failed:', error);
    }
  }

  /**
   * Auto-upload a freshly received clip to the account (PRD Phase C).
   * Paid plans only — each upload consumes monthly archive quota, so the
   * toggle is inert for free/logged-out users. Failures leave the note
   * local-only; the explicit import flow remains the recovery path.
   */
  private maybeAutoUploadClip(filePath: string): void {
    if (!this.settings.autoUploadLocalClips) return;
    if (!isAuthenticated(this) || !isPaidPlan(this)) return;
    if (this.localArchiveImportRunning) {
      console.debug('[Social Archiver] Clip auto-upload skipped — an import is already running');
      return;
    }

    void (async (): Promise<void> => {
      const file = this.app.vault.getAbstractFileByPath(filePath);
      if (!(file instanceof TFile)) return;

      this.localArchiveImportRunning = true;
      try {
        const { LocalArchiveImportService } = await import(
          './services/import/local/LocalArchiveImportService'
        );
        const service = LocalArchiveImportService.fromPlugin(this);
        const result = await service.run([{ file }]);

        if (result.stopReason === 'quota') {
          new Notice(
            'Monthly archive quota reached — this clip stays local. Import it later from settings.',
            8000
          );
        } else if (result.stopReason === 'error' || result.failed > 0) {
          new Notice(
            'Clip auto-upload failed — the clip stays local. Import it later from settings.',
            8000
          );
        } else if (result.imported + result.duplicates > 0) {
          new Notice('Clip uploaded to your account.');
        }
      } catch (error) {
        console.error('[Social Archiver] Clip auto-upload failed:', error);
        new Notice(
          'Clip auto-upload failed — the clip stays local. Import it later from settings.',
          8000
        );
      } finally {
        this.localArchiveImportRunning = false;
      }
    })();
  }

  private describeClipError(error: unknown, viaClipboard: boolean): string {
    if (error instanceof ClipPayloadError) {
      switch (error.reason) {
        case 'unsupported_version':
          return 'This clip needs a newer version of Social Archiver. Please update the plugin.';
        case 'too_large':
          return 'Clip is too large to import.';
        case 'empty':
        case 'invalid_envelope':
          return viaClipboard
            ? 'No Social Archiver clip found in the clipboard. Clip again from the browser extension, then retry.'
            : 'This link does not contain a valid Social Archiver clip.';
        case 'decompress_failed':
        case 'invalid_json':
        case 'invalid_post_data':
          return 'Could not read this clip. Try clipping again from the browser extension.';
      }
    }
    const message = error instanceof Error ? error.message : 'Unknown error';
    return `Clip import failed: ${message}`;
  }

  /**
   * Handle `obsidian://social-archive?op=clip-batch&v=1&id=<batch-id>` deep
   * links (bulk import local vault mode). Plumbing only — filesystem access
   * lives in ClipBatchInbox, per-post processing in ClipBatchService.
   *
   * Bulk UX, not clip UX (PRD §5.3 explicit non-behaviors): no per-note
   * Notice, no workspace.openFile, no localClipCount increment (counter
   * stays a single-clip onboarding signal), no maybeAutoUploadClip (a user
   * who picked the local destination opted out of server upload —
   * graduation remains the explicit path). One progress Notice, one summary
   * Notice, one timeline refresh.
   */
  private async handleClipBatchProtocol(params: Record<string, string>): Promise<void> {
    // Version gate first so an outdated plugin still shows a useful message
    // when a future sender changes the inbox protocol (same as handleClipProtocol).
    const uriVersion = params.v ?? '1';
    if (uriVersion !== '1') {
      new Notice(
        'This import needs a newer version of Social Archiver. Please update the plugin.',
        8000
      );
      return;
    }

    // Path traversal guard: the id becomes a vault folder name, so anything
    // outside the safe charset is rejected before touching the filesystem.
    const batchId = (params.id ?? '').trim();
    if (!isValidClipBatchId(batchId)) {
      new Notice('This link does not contain a valid Social Archiver clip batch.', 8000);
      return;
    }

    if (this.clipBatchRunning) {
      // PRD §5.3: queue a sweep instead of dropping the trigger — the batch
      // is committed on disk, so the follow-up sweep will drain it.
      this.clipBatchSweepQueued = true;
      new Notice(
        'A clip batch import is already running. This batch will be imported right after it.'
      );
      return;
    }

    this.clipBatchRunning = true;
    // Distinct from the per-post "Importing N/M..." updates so a stall is
    // attributable: stuck here = cache gate, stuck on a count = that post.
    const progressNotice = new Notice('Preparing clip batch import...', 0);
    try {
      // Dedup correctness: the lookup index must not be built from a
      // half-populated MetadataCache (a deep link can launch Obsidian, where
      // getFileCache() still returns null for unparsed files).
      await this.waitForMetadataCacheResolved();
      const service = await this.createClipBatchService();
      const receipt = await service.processBatch(batchId, {
        onProgress: (progress) => {
          progressNotice.setMessage(`Importing ${progress.processed}/${progress.total}...`);
        },
      });

      progressNotice.hide();
      new Notice(
        this.describeClipBatchSummary(receipt.imported, receipt.duplicates, receipt.failed.length),
        8000
      );
      this.refreshTimelineView();
    } catch (error) {
      progressNotice.hide();
      new Notice(this.describeClipBatchError(error), 8000);
      console.error('[Social Archiver] Clip batch import failed:', error);
    } finally {
      this.clipBatchRunning = false;
      this.drainQueuedClipBatchSweep();
    }
  }

  /**
   * Clip-batch inbox recovery sweep (PRD §5.2): drains committed batches
   * whose deep link never arrived (Obsidian closed during export, link lost,
   * plugin updated mid-batch) and garbage-collects stale inbox dirs. Runs at
   * startup (layout-ready) and via the "Scan clip inbox" command, sharing
   * the deep-link path's concurrency guard.
   */
  private async runClipBatchSweep(trigger: 'startup' | 'command' | 'queued'): Promise<void> {
    if (this.clipBatchRunning) {
      // Queue a follow-up sweep (PRD §5.3) — runs when the active run ends.
      this.clipBatchSweepQueued = true;
      if (trigger === 'command') {
        new Notice(
          'A clip batch import is already running. The inbox will be rescanned right after it.'
        );
      }
      return;
    }

    this.clipBatchRunning = true;
    // Created lazily on first progress so an empty inbox stays silent at startup.
    let progressNotice: Notice | undefined;
    try {
      // See handleClipBatchProtocol — dedup needs a fully populated cache.
      await this.waitForMetadataCacheResolved();
      const service = await this.createClipBatchService();
      const result = await service.sweepInbox({
        onProgress: (progress) => {
          progressNotice = progressNotice ?? new Notice('Importing clip batch...', 0);
          progressNotice.setMessage(`Importing ${progress.processed}/${progress.total}...`);
        },
      });

      progressNotice?.hide();
      if (result.receipts.length > 0) {
        const imported = result.receipts.reduce((sum, r) => sum + r.imported, 0);
        const duplicates = result.receipts.reduce((sum, r) => sum + r.duplicates, 0);
        const failed = result.receipts.reduce((sum, r) => sum + r.failed.length, 0);
        new Notice(this.describeClipBatchSummary(imported, duplicates, failed), 8000);
        this.refreshTimelineView();
      } else if (trigger === 'command') {
        new Notice('Clip inbox is empty.');
      }
    } catch (error) {
      progressNotice?.hide();
      console.error('[Social Archiver] Clip inbox sweep failed:', error);
      if (trigger === 'command') {
        new Notice(this.describeClipBatchError(error), 8000);
      }
    } finally {
      this.clipBatchRunning = false;
      this.drainQueuedClipBatchSweep();
    }
  }

  /**
   * Run the follow-up sweep queued by triggers that hit the in-flight guard
   * (PRD §5.3). Called from the `finally` of every clip-batch run, AFTER the
   * guard is released — committed batches whose deep link landed mid-run are
   * drained without waiting for the next launch or a manual rescan.
   */
  private drainQueuedClipBatchSweep(): void {
    if (!this.clipBatchSweepQueued) return;
    this.clipBatchSweepQueued = false;
    void this.runClipBatchSweep('queued');
  }

  /**
   * Resolve once the MetadataCache has finished its initial parse. Clip-batch
   * dedup (`ArchiveLookupService.findByOriginalUrl`) lazily builds its index
   * from `getFileCache()`; building before `resolved` would freeze a
   * half-empty index and make existing archives invisible to dedup
   * (duplicate notes on re-runs). Same gating contract as
   * `ArchiveLookupService.initialize()`.
   */
  private waitForMetadataCacheResolved(): Promise<void> {
    const cache = this.app.metadataCache as typeof this.app.metadataCache & {
      resolved?: boolean;
    };
    if (cache.resolved) return Promise.resolve();
    // The lookup index being built proves the initial resolve already
    // happened: ArchiveLookupService.initialize() gates the build on the
    // same signal at plugin load. Trusting it avoids burning the wait cap
    // on every import in Obsidian builds where the undocumented `resolved`
    // flag is absent (observed 2026-06-13: each deep link stalled 10s).
    if (this.archiveLookupService?.isIndexBuilt()) return Promise.resolve();
    // If the flag is absent while the initial resolve already happened, the
    // event below never re-fires in an idle vault and an un-capped wait
    // hangs the whole import behind a frozen progress notice. Past the cap
    // we proceed — degraded dedup beats a dead import.
    const WAIT_CAP_MS = 10_000;
    return new Promise((resolve) => {
      let settled = false;
      const finish = (timedOut: boolean): void => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        this.app.metadataCache.offref(ref);
        if (timedOut) {
          console.warn(
            '[Social Archiver] MetadataCache `resolved` signal not observed within 10s — continuing clip-batch import (dedup may be degraded on a cold cache).'
          );
        }
        resolve();
      };
      const ref = this.app.metadataCache.on('resolved', () => finish(false));
      // Also detach on plugin unload (offref is a no-op the second time).
      this.registerEvent(ref);
      const timer = window.setTimeout(() => finish(true), WAIT_CAP_MS);
    });
  }

  /**
   * Build a ClipBatchService wired to live plugin state. Constructed per run
   * — the dynamic imports keep batch modules off the startup path and the
   * services themselves hold no state between runs.
   */
  private async createClipBatchService(): Promise<
    import('./services/clip/ClipBatchService').ClipBatchService
  > {
    const [{ ClipBatchInbox }, { ClipBatchService }, { ClipPayloadCodec }] = await Promise.all([
      import('./services/clip/ClipBatchInbox'),
      import('./services/clip/ClipBatchService'),
      import('./services/clip/ClipPayloadCodec'),
    ]);

    const inbox = new ClipBatchInbox({
      // Inbox files are written externally by the extension — the vault index
      // may lag, so adapter-level IO is authoritative for these paths.
      adapter: this.app.vault.adapter,
      getMediaPath: (): string => this.settings.mediaPath || 'attachments/social-archives',
    });

    return new ClipBatchService({
      inbox,
      codec: new ClipPayloadCodec(),
      getOrchestrator: (): ArchiveOrchestrator | undefined => this.orchestrator,
      getArchiveLookup: (): ArchiveLookupService | undefined => this.archiveLookupService,
      // Freshly saved notes are registered in the lookup index right away so
      // dedup inside the same run never races the MetadataCache.
      getVaultFileByPath: (path: string): TFile | null => {
        const file = this.app.vault.getAbstractFileByPath(path);
        return file instanceof TFile ? file : null;
      },
    });
  }

  /** One summary Notice per batch run, e.g. "Imported 117 archives (2 duplicates, 1 failed)". */
  private describeClipBatchSummary(imported: number, duplicates: number, failed: number): string {
    const extras: string[] = [];
    if (duplicates > 0) extras.push(`${duplicates} duplicate${duplicates === 1 ? '' : 's'}`);
    if (failed > 0) extras.push(`${failed} failed`);
    const suffix = extras.length > 0 ? ` (${extras.join(', ')})` : '';
    return `Imported ${imported} archive${imported === 1 ? '' : 's'}${suffix}`;
  }

  private describeClipBatchError(error: unknown): string {
    if (error instanceof ClipBatchError) {
      switch (error.reason) {
        case 'invalid_batch_id':
          return 'This link does not contain a valid Social Archiver clip batch.';
        case 'batch_not_found':
          return 'Clip batch not found in this vault. Make sure the extension exported into this vault, then run "Scan clip inbox".';
        case 'invalid_manifest':
          return 'Could not read this clip batch. Try exporting again from the browser extension.';
        case 'too_many_posts':
          return `Clip batch exceeds the ${CLIP_BATCH_MAX_POST_COUNT}-post limit. Split the export into smaller batches.`;
      }
    }
    const message = error instanceof Error ? error.message : 'Unknown error';
    return `Clip batch import failed: ${message}`;
  }

  private async handleAuthCompletion(params: Record<string, string>): Promise<void> {
    const token = params.token;

    if (!token) {
      showAuthError('No authentication token provided');
      return;
    }

    const loadingNotice = new Notice('\uD83D\uDD10 completing authentication...', 0);

    try {
      const result = await completeAuthentication(this, token);

      loadingNotice.hide();

      if (!result.success) {
        showAuthError(result.error || 'Authentication failed');
        return;
      }

      showAuthSuccess(result.username || 'User');

      this.settingTab?.refresh();

      await this.refreshAllTimelines();

      // Graduation path (PRD S3): offer to import local-only archives into
      // the freshly authenticated account.
      this.maybeOfferLocalArchiveImport();

      const settingsMessage = ObsidianPlatform.isMobile
        ? '\uD83D\uDCA1 Tap \u2630 menu \u2192 Settings (\u2699\uFE0F) \u2192 Social Archiver to view your account'
        : '\uD83D\uDCA1 Settings updated! Check Social Archiver settings to view your account';

      const noticeDuration = ObsidianPlatform.isMobile ? 10000 : 8000;

      window.setTimeout(() => {
        new Notice(settingsMessage, noticeDuration);
      }, 2000);

    } catch (error) {
      loadingNotice.hide();
      showAuthError(error instanceof Error ? error.message : 'Unknown error');
    }
  }

  // ============================================================================
  // Vault Utilities
  // ============================================================================

  /**
   * Ensure folder exists in vault (thin wrapper around extracted utility)
   */
  async ensureFolderExists(path: string): Promise<void> {
    await ensureFolderExistsUtil(this.app, path);
  }

  // --------------------------------------------------------------------------
  // Instagram Saved Import (PRD §5.3) — UI plumbing only; core owned by
  // `src/services/import/*` (Agent E).
  // --------------------------------------------------------------------------

  /**
   * Show/hide the Instagram import ribbon icon based on the current setting.
   * Called on plugin load and whenever `settings-changed` fires.
   */
  private updateInstagramImportRibbonVisibility(): void {
    const el = this.instagramImportRibbonEl;
    if (!el) return;
    el.setCssStyles({ display: this.settings.instagramImportEnabled ? '' : 'none' });
  }

  /**
   * Lazily import the orchestrator factory from the service module. Using
   * dynamic import lets the UI compile even before Agent E lands the service
   * file, and keeps the module out of the plugin's critical load path.
   */
  public async getImportOrchestrator(): Promise<ImportOrchestrator> {
    if (this.importOrchestrator) return this.importOrchestrator;

    // Dynamic import — the engine module is only loaded when the feature is
    // actually used, keeping it out of the plugin's critical load path.
    const mod = await import('./services/import').catch((err) => {
      throw new Error(
        `Instagram import engine is not installed: ${err instanceof Error ? err.message : String(err)}`,
      );
    });

    const factory = mod.createImportOrchestrator;
    if (typeof factory !== 'function') {
      throw new Error('createImportOrchestrator is not exported by the import engine module.');
    }

    const logger = createLogger({ enableConsole: true, level: LogLevel.INFO });
    const toMeta = (v: unknown): Record<string, unknown> | undefined => {
      if (v === undefined || v === null) return undefined;
      if (typeof v === 'object') return v as Record<string, unknown>;
      return { value: v };
    };
    const importLogger = {
      info: (m: string, extra?: unknown) => logger.info(m, toMeta(extra)),
      warn: (m: string, extra?: unknown) => logger.warn(m, toMeta(extra)),
      error: (m: string, e?: unknown) =>
        logger.error(m, e instanceof Error ? e : undefined, toMeta(e)),
    };

    if (!this.apiClient) {
      throw new Error('WorkersAPIClient is not initialized.');
    }

    this.importOrchestrator = await factory({
      plugin: this,
      http: this.apiClient,
      logger: importLogger,
      sourceClientId: this.settings.syncClientId,
      mediaBasePath: this.settings.mediaPath || 'attachments/social-archives',
      /**
       * Called by the engine after each successful archive create + upload.
       * Mirrors the existing archive → vault note path so imported archives
       * appear as vault notes (PRD §9.2). Failures here must not stall the
       * job; the engine catches the throw and flips the item outcome to
       * `imported_with_warnings`.
       */
      onArchiveCreated: async (archiveId: string | null, postData: PostData) => {
        const orch = this.orchestrator;
        if (!orch) {
          throw new Error('ArchiveOrchestrator not initialized');
        }
        await orch.createNoteForArchive(archiveId ?? 'local-only', postData);
      },
    });

    if (!this.importOrchestrator) {
      throw new Error('Import orchestrator factory returned undefined.');
    }

    // Plugin-level terminal notices — the import modal may be closed when
    // the job ends, so surface quota stops / failures globally.
    this.importOrchestrator.onEvent((evt) => {
      if (evt.type === 'job.failed') {
        new Notice(`Instagram import failed: ${evt.error}`, 10000);
      } else if (evt.type === 'job.completed') {
        const s = evt.summary;
        if (s.stopReason === 'quota') {
          new Notice(
            `Instagram import stopped — credit quota reached. ${s.imported} imported, ${s.quotaBlocked ?? 0} blocked by quota.`,
            10000
          );
        } else if (s.failed > 0) {
          new Notice(
            `Instagram import finished with ${s.failed} failed item(s) (${s.imported} imported).`,
            10000
          );
        }
      }
    });

    return this.importOrchestrator;
  }

  /**
   * Open the Instagram Saved Posts import modal. No-op if the feature flag is
   * off — the ribbon/command are already gated but we double-check here.
   */
  async openInstagramImportModal(): Promise<void> {
    if (!this.settings.instagramImportEnabled) {
      new Notice('Instagram import is disabled. Enable it in Social Archiver settings.');
      return;
    }

    try {
      const orchestrator = await this.getImportOrchestrator();
      const modal = new InstagramImportModal(this.app, this, orchestrator);
      modal.open();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      new Notice(`Cannot open import: ${message}`);
      console.error('[Social Archiver] Failed to open Instagram import modal', err);
    }
  }

  /**
   * Open the local→account archive import flow (PRD S3/S4): scan the vault
   * for local-only notes and show the import modal. Entry points: settings
   * "Local archives" section and the per-note upload action.
   */
  async openLocalArchiveImport(): Promise<void> {
    if (!isAuthenticated(this)) {
      showAccountRequiredNotice(this, 'import');
      return;
    }
    const { LocalArchiveScanner } = await import('./services/import/local/LocalArchiveScanner');
    const notes = new LocalArchiveScanner(this.app).scan();
    if (notes.length === 0) {
      new Notice('No local archives to import.');
      return;
    }
    await this.showLocalArchiveImportModal(notes);
  }

  /**
   * Post-login hook (PRD S3): if the vault holds local-only archives, offer
   * to import them. Silent when there is nothing to import; never blocks the
   * auth flow on failure.
   */
  maybeOfferLocalArchiveImport(): void {
    void (async (): Promise<void> => {
      try {
        const { LocalArchiveScanner } = await import('./services/import/local/LocalArchiveScanner');
        const notes = new LocalArchiveScanner(this.app).scan();
        if (notes.length === 0) return;
        await this.showLocalArchiveImportModal(notes);
      } catch (error) {
        console.error('[Social Archiver] Local archive import offer failed:', error);
      }
    })();
  }

  /**
   * Per-note graduation action (PRD S5.3): upload a single local-only
   * archive to the account. Gate-hits show the capability notice.
   */
  async uploadLocalArchiveToAccount(file: TFile): Promise<void> {
    if (!isAuthenticated(this)) {
      showAccountRequiredNotice(this, 'import');
      return;
    }
    const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (frontmatter?.[IMPORT_MODE_FRONTMATTER_KEY] !== IMPORT_MODE_LOCAL_ONLY) {
      new Notice('This note is not a local-only archive.');
      return;
    }
    await this.showLocalArchiveImportModal([{ file }]);
  }

  private async showLocalArchiveImportModal(notes: LocalOnlyNoteRef[]): Promise<void> {
    if (this.localArchiveImportRunning) {
      new Notice('A local archive import is already running.');
      return;
    }
    const { ImportLocalArchivesModal } = await import('./modals/ImportLocalArchivesModal');
    new ImportLocalArchivesModal(this, notes).open();
  }

  /**
   * Open the vault note for a given imported archive. Called from the
   * completion pane's "Open most recent imported archive" deep link.
   */
  async openImportedArchive(archiveId: string): Promise<void> {
    const file = this.archiveLookupService?.findBySourceArchiveId(archiveId) ?? null;
    if (!file) {
      new Notice('Archive note is not available yet. Try again in a moment.');
      return;
    }
    await this.app.workspace.getLeaf(false).openFile(file);
  }

  /**
   * Activate the Timeline View
   */
  async activateTimelineView(location: 'sidebar' | 'main' = 'sidebar'): Promise<void> {
    const { workspace } = this.app;
    let leaf;

    if (location === 'main') {
      leaf = workspace.getLeaf('tab');
      await leaf.setViewState({
        type: VIEW_TYPE_TIMELINE,
        active: true,
      });
    } else {
      const existingLeaves = workspace.getLeavesOfType(VIEW_TYPE_TIMELINE);
      const sidebarLeaf = existingLeaves.find(l => {
        const parent = l.getRoot();
        return parent === workspace.rightSplit;
      });

      if (sidebarLeaf) {
        leaf = sidebarLeaf;
      } else {
        const rightLeaf = workspace.getRightLeaf(false);
        if (rightLeaf) {
          leaf = rightLeaf;
          await leaf.setViewState({
            type: VIEW_TYPE_TIMELINE,
            active: true,
          });
        }
      }
    }

    if (leaf) {
      void workspace.revealLeaf(leaf);

      const view = leaf.view;
      if (view && 'refresh' in view && typeof view.refresh === 'function') {
        await (view.refresh as () => Promise<void>)();
      }
    }
  }

  /**
   * Activate the Author Detail View for a given author.
   *
   * - Reuses an existing Author Detail leaf in the same location when possible.
   * - If reusing, calls showAuthor() instead of creating a new view.
   * - Location defaults based on authorDetailLocation settings.
   */
  async activateAuthorDetailView(
    author: AuthorCatalogEntry,
    location?: 'sidebar' | 'main'
  ): Promise<void> {
    const effectiveLocation = location ?? resolveViewLocation(
      this.settings.authorDetailLocation,
      this.settings.viewLocationDefault,
    );
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | undefined;

    if (effectiveLocation === 'main') {
      // Always open a new tab for each author in main area
      leaf = workspace.getLeaf('tab');
      await leaf.setViewState({
        type: VIEW_TYPE_AUTHOR_DETAIL,
        active: true,
        state: { authorUrl: author.authorUrl, platform: author.platform },
      });
      const view = leaf.view;
      if (view instanceof AuthorDetailView) {
        view.showAuthor(author);
      }
    } else {
      // Sidebar: look for existing Author Detail leaf in right split
      const existingLeaves = workspace.getLeavesOfType(VIEW_TYPE_AUTHOR_DETAIL);
      const sidebarLeaf = existingLeaves.find((l) => {
        const parent = l.getRoot();
        return parent === workspace.rightSplit;
      });

      if (sidebarLeaf) {
        leaf = sidebarLeaf;
        const view = leaf.view;
        if (view instanceof AuthorDetailView) {
          view.showAuthor(author);
        }
      } else {
        const rightLeaf = workspace.getRightLeaf(false);
        if (rightLeaf) {
          leaf = rightLeaf;
          await leaf.setViewState({
            type: VIEW_TYPE_AUTHOR_DETAIL,
            active: true,
            state: { authorUrl: author.authorUrl, platform: author.platform },
          });
          const view = leaf.view;
          if (view instanceof AuthorDetailView) {
            view.showAuthor(author);
          }
        }
      }
    }

    if (leaf) {
      void workspace.revealLeaf(leaf);
    }
  }

  // ============================================================================
  // Post to Timeline
  // ============================================================================

  /**
   * Post current note to the timeline (local only)
   */
  private async postCurrentNote(): Promise<void> {
    await this.postShareService?.postCurrentNote();
  }

  /**
   * Post and share current note
   */
  private async postAndShareCurrentNote(): Promise<void> {
    await this.postShareService?.postAndShareCurrentNote();
  }

  /**
   * Re-download expired media in the active note.
   *
   * Scans the current note for `<!-- social-archiver:expired-media:... -->`
   * placeholder callouts, attempts to re-download each one, and replaces
   * successful placeholders with normal media embeds.
   */
  private async redownloadExpiredMedia(): Promise<void> {
    const activeFile = this.app.workspace.getActiveFile();
    if (!activeFile) {
      new Notice('No active note');
      return;
    }

    // Read note content
    let content = await this.app.vault.read(activeFile);

    // Find all expired-media placeholder blocks
    const placeholders = MediaPlaceholderGenerator.findAllPlaceholders(content);
    if (placeholders.length === 0) {
      new Notice('No expired media found in this note');
      return;
    }

    // Extract platform and metadata from frontmatter
    const cache = this.app.metadataCache.getFileCache(activeFile);
    const frontmatter = cache?.frontmatter;
    const platform = (frontmatter?.platform as Platform) || 'unknown';
    const authorHandle = (frontmatter?.authorHandle as string)?.replace(/^@/, '') || 'unknown';
    const sourceArchiveId = frontmatter?.sourceArchiveId as string | undefined;

    // Derive postId from the note's basename (safe fallback)
    const postId = activeFile.basename.replace(/[^a-zA-Z0-9_-]/g, '_').substring(0, 60) || 'unknown';

    new Notice(`Re-downloading ${placeholders.length} expired media...`);

    // Fire-and-forget: request server re-preserve if we have an archiveId
    if (sourceArchiveId && this.apiClient) {
      // No explicit rescrape flag: the server defaults rescrape=true for this
      // reason and degrades to legacy re-preserve when rescrape is unavailable.
      void this.apiClient.represerveMedia(sourceArchiveId, 'client_redownload_command');
    }

    // Create a MediaHandler for this operation
    const { MediaHandler } = await import('./services/MediaHandler');
    const mediaHandler = new MediaHandler({
      vault: this.app.vault,
      app: this.app,
      workersClient: this.apiClient,
      basePath: this.settings.mediaPath || 'attachments/social-archives',
      optimizeImages: true,
      imageQuality: 0.8,
      maxImageDimension: 2048,
    });

    let recovered = 0;
    let failed = 0;

    // Process each placeholder sequentially to avoid race conditions on content
    for (let i = 0; i < placeholders.length; i++) {
      const placeholder = placeholders[i];
      if (!placeholder) continue;

      const localPath = await mediaHandler.redownloadExpiredMedia(
        placeholder.result,
        platform,
        postId,
        authorHandle,
        i
      );

      if (localPath) {
        content = MediaPlaceholderGenerator.replacePlaceholderWithEmbed(
          content,
          placeholder.blockText,
          localPath
        );
        recovered++;
      } else {
        failed++;
      }
    }

    // Write updated content back to note if any placeholders were replaced
    if (recovered > 0) {
      await this.app.vault.modify(activeFile, content);
    }

    // Show summary
    if (failed === 0) {
      new Notice(`Recovered ${recovered} media`);
    } else if (recovered === 0) {
      new Notice(`Failed to recover ${failed} media`);
    } else {
      new Notice(`Recovered ${recovered} media, ${failed} failed`);
    }
  }

  // ============================================================================
  // Sign Out & Sync Client
  // ============================================================================

  /**
   * Sign out user and clear all auth state
   */
  async signOut(): Promise<void> {
    // 1. Best-effort unregister sync client (needs authToken - must happen before clearing auth)
    if (this.apiClient && this.settings.syncClientId) {
      try {
        await this.apiClient.deleteSyncClient(this.settings.syncClientId);
        console.debug('[Social Archiver] signOut: unregistered sync client', this.settings.syncClientId);
      } catch (error) {
        console.warn('[Social Archiver] signOut: sync client unregistration failed (best-effort)', error);
      }
    }

    // 2. Disconnect WebSocket gracefully
    this.realtimeEventBridge?.clear();
    this.collectionRealtimeListener?.clear();
    this.realtimeClient?.disconnect();
    this.realtimeClient = undefined;
    this.collectionStore?.switchUser(null);

    // 3. Clear auth settings
    this.settings.authToken = '';
    this.settings.username = '';
    this.settings.email = '';
    this.settings.isVerified = false;

    // 4. Clear sync settings
    this.settings.syncClientId = '';

    // 5. Clear usage stats
    this.settings.tier = 'free';
    this.settings.creditsUsed = 0;
    this.settings.byPlatform = {};
    this.settings.byCountry = {};
    this.settings.timingByPlatform = {};
    this.settings.billingUsage = undefined;

    // 6. Clear Reddit state
    this.settings.redditConnected = false;
    this.settings.redditUsername = '';
    this.settings.redditSyncEnabled = false;

    // 7. Clear runtime sync state
    this.mobileSyncService?.clearState();
    this.syncQueueConsumer?.clearState();

    // Clear billing-events state and Notice dedupe so prior account events
    // don't leak across account swaps.
    // PRD `.taskmaster/docs/prd-billing-lifecycle-notifications-plugin.md`
    // §6.4, §8.3.
    this.billingEventsStore?.clear();
    this.billingEventNoticer?.reset();

    // Cancel and clear archive library sync state (auth cleared, can't resume)
    await this.archiveLibrarySyncService?.cancelAndClear();

    // Clear pending delete queue (stale after sign-out)
    this.archiveDeleteSyncService?.cancelAndClear();

    // 8. Save settings
    await this.saveSettings();

    // 9. Refresh all open timeline views to reflect signed-out state
    await this.refreshAllTimelines();
  }

  /**
   * Register this Obsidian vault as a sync client
   */
  async registerSyncClient(
    options: { reinitialize?: boolean } = {},
  ): Promise<{ success: boolean; clientId?: string; error?: string }> {
    if (!this.apiClient) {
      return { success: false, error: 'API client not initialized' };
    }

    if (!this.settings.authToken) {
      return { success: false, error: 'Not authenticated' };
    }

    try {
      const vaultName = this.app.vault.getName();
      const clientName = `Obsidian - ${vaultName}`;

      const response = await this.apiClient.registerSyncClient({
        clientType: 'obsidian',
        clientName,
        settings: {
          vaultName,
          runtime: ObsidianPlatform.isMobile ? 'mobile' : 'desktop',
          platform: ObsidianPlatform.isMobile ? 'mobile' : 'desktop',
          deviceId: this.settings.deviceId,
        },
      });

      if (response.clientId) {
        await this.saveSettingsPartial(
          // Any successful registration (explicit Connect or runtime-scope
          // repair) supersedes a previous explicit Disconnect.
          { syncClientId: response.clientId, syncDisconnectedByUser: false },
          { reinitialize: options.reinitialize ?? false, notify: true },
        );
        this.apiClient.setClientId(response.clientId);
        await this.refreshDesktopAICommentExecutor('registration', { reconnectRealtime: true }).catch((error) => {
          console.warn('[Social Archiver] Failed to report AI comment capability after registration:', error);
        });
        console.debug('[Social Archiver] Registered sync client:', response.clientId);

        // Auto-start library sync on first registration if not yet completed
        const libSync = this.settings.archiveLibrarySync;
        if (!libSync?.completedAt) {
          this.scheduleTrackedTimeout(() => {
            void this.startArchiveLibrarySyncWhenTimelineIdle('bootstrap');
          }, 2000);
        }

        return { success: true, clientId: response.clientId };
      }

      return { success: false, error: 'Registration failed' };
    } catch (error) {
      console.error('[Social Archiver] Sync client registration failed:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Registration failed',
      };
    }
  }

  /**
   * Unregister this vault as a sync client
   */
  async unregisterSyncClient(): Promise<{ success: boolean; error?: string }> {
    if (!this.apiClient) {
      return { success: false, error: 'API client not initialized' };
    }

    const clientId = this.settings.syncClientId;
    if (!clientId) {
      return { success: true };
    }

    try {
      await this.apiClient.deleteSyncClient(clientId);
      this.settings.syncClientId = '';
      // Explicit user Disconnect — block auto re-registration on re-login.
      this.settings.syncDisconnectedByUser = true;
      // Cancel library sync and clear checkpoint (sync client removed)
      await this.archiveLibrarySyncService?.cancelAndClear();
      await this.saveSettings();
      console.debug('[Social Archiver] Unregistered sync client:', clientId);
      return { success: true };
    } catch (error) {
      console.error('[Social Archiver] Sync client unregistration failed:', error);
      this.settings.syncClientId = '';
      this.settings.syncDisconnectedByUser = true;
      void this.archiveLibrarySyncService?.cancelAndClear();
      await this.saveSettings();
      return { success: true };
    }
  }
}

function upsertMarkedTranscript(content: string, resultMarkerId: string, body: string): string {
  if (!body.trim()) return content;
  const rendered = renderMarkedTranscript(resultMarkerId, body);
  if (buildMarkedTranscriptPattern(resultMarkerId).test(content)) {
    return content.replace(buildMarkedTranscriptPattern(resultMarkerId), rendered);
  }
  const normalizedContent = content.replace(/\s+$/, '');
  return `${normalizedContent}\n\n---\n\n${rendered}\n`;
}

function renderMarkedTranscript(resultMarkerId: string, body: string): string {
  return `<!-- social-archiver-transcript:start resultMarkerId=${resultMarkerId} -->\n## Transcript\n\n${body}\n<!-- social-archiver-transcript:end resultMarkerId=${resultMarkerId} -->`;
}

function buildMarkedTranscriptPattern(resultMarkerId: string): RegExp {
  const escaped = escapeRegExp(resultMarkerId);
  return new RegExp(
    `<!--\\s*social-archiver-transcript:start\\s+resultMarkerId=${escaped}\\s*-->\\s*##\\s+Transcript\\s*\\n+([\\s\\S]*?)\\n?<!--\\s*social-archiver-transcript:end\\s+resultMarkerId=${escaped}\\s*-->`,
    'g',
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
