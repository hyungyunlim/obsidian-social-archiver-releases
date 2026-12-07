/**
 * SubscriptionSyncService -- unit tests
 *
 * Tests the subscription sync service responsible for pulling pending
 * subscription posts from the server and saving them to vault:
 *
 * 1. Getter returns manager: `syncSubscriptionPosts()` uses the manager
 * 2. Getter returns undefined: returns early without error
 * 3. Manager not initialized: returns early without error
 * 4. Concurrent sync serialization: overlapping calls don't produce duplicates
 * 5. Recovery polling starts and stops cleanly
 * 6. Recovery polling backoff: 5min -> 10min -> 15min on empty results
 * 7. Recovery polling reset: resets to 5min after posts found
 * 8. Double start is no-op: calling startRecoveryPolling() twice doesn't create two timers
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TFile } from 'obsidian';

const serviceMocks = vi.hoisted(() => ({
  mediaHandlerDownloadMedia: vi.fn(),
  vaultStorageSavePost: vi.fn(),
  vaultManagerGenerateFilePath: vi.fn(),
  cdnIsEphemeral: vi.fn(),
}));

// Mock TimelineView to avoid deep import chain requiring Obsidian Component
vi.mock('../../../views/TimelineView', () => ({
  TimelineView: class MockTimelineView {
    suppressAutoRefresh() {}
    resumeAutoRefresh(_triggerRefresh?: boolean) {}
  },
  VIEW_TYPE_TIMELINE: 'timeline',
}));

vi.mock('../../../services/VaultManager', () => ({
  VaultManager: vi.fn().mockImplementation(() => ({
    generateFilePath: serviceMocks.vaultManagerGenerateFilePath,
  })),
}));

vi.mock('../../../services/VaultStorageService', () => ({
  VaultStorageService: vi.fn().mockImplementation(() => ({
    savePost: serviceMocks.vaultStorageSavePost,
  })),
}));

vi.mock('../../../services/MediaHandler', () => ({
  MediaHandler: vi.fn().mockImplementation(() => ({
    downloadMedia: serviceMocks.mediaHandlerDownloadMedia,
  })),
}));

vi.mock('../../../services/CdnExpiryDetector', () => ({
  CdnExpiryDetector: {
    isEphemeralCdn: serviceMocks.cdnIsEphemeral,
  },
}));

vi.mock('../../../shared/platforms', () => ({
  getPlatformName: vi.fn().mockReturnValue('X'),
  // Partial mock: the service only needs the `web` case here (feedback #139 widened the real one).
  isWebLanePlatform: (platform: string) => platform === 'web',
}));

import {
  SubscriptionSyncService,
} from '../../../plugin/subscriptions/SubscriptionSyncService';
import type {
  SubscriptionSyncServiceDeps,
} from '../../../plugin/subscriptions/SubscriptionSyncService';
import { LocalLockRegistry } from '../../../plugin/locks/LocalLockRegistry';
import { SubscriptionManager } from '../../../services/SubscriptionManager';
import type { PendingPost } from '../../../services/SubscriptionManager';

// ---- Mock SubscriptionManager -----------------------------------------------

function makeMockSubscriptionManager(overrides: {
  isInitialized?: boolean;
  syncResult?: { total: number; saved: number; failed?: number };
} = {}) {
  const { isInitialized = true, syncResult = { total: 0, saved: 0, failed: 0 } } = overrides;

  return {
    isInitialized,
    syncPendingPosts: vi.fn().mockResolvedValue(syncResult),
    fetchPendingPosts: vi.fn().mockResolvedValue([]),
    acknowledgePendingPosts: vi.fn().mockResolvedValue(undefined),
  };
}

// ---- Minimal deps builder ---------------------------------------------------

function makeDeps(overrides: Partial<SubscriptionSyncServiceDeps> = {}): SubscriptionSyncServiceDeps {
  return {
    app: {
      workspace: {
        getLeavesOfType: vi.fn().mockReturnValue([]),
      },
      vault: {
        getAbstractFileByPath: vi.fn().mockReturnValue(null),
        read: vi.fn().mockResolvedValue(''),
        adapter: { writeBinary: vi.fn() },
        createFolder: vi.fn(),
        create: vi.fn(),
        process: vi.fn(),
      },
      fileManager: {
        processFrontMatter: vi.fn(),
      },
      metadataCache: {
        getFileCache: vi.fn().mockReturnValue(null),
      },
    } as any,
    settings: () => ({
      archivePath: 'Social Archives',
      mediaPath: 'attachments/social-archives',
      archiveOrganization: 'platform',
      fileNameFormat: 'default',
      downloadMedia: 'images-and-videos',
      downloadAuthorAvatars: false,
      overwriteAuthorAvatar: false,
      includeComments: false,
    } as any),
    subscriptionManager: () => undefined,
    apiClient: () => undefined,
    authorAvatarService: () => undefined,
    archiveCompletionService: undefined,
    refreshTimelineView: vi.fn(),
    ensureFolderExists: vi.fn().mockResolvedValue(undefined),
    notify: vi.fn(),
    withArchiveWriteLocks: <T>(_archiveId: string, fn: () => Promise<T>): Promise<T> => fn(),
    ...overrides,
  };
}

/**
 * Advance fake timers by `ms` and then flush pending microtasks (resolved
 * promises inside timer callbacks) WITHOUT recursively running additional
 * scheduled timers. This avoids the infinite-loop problem with
 * `vi.runAllTimersAsync()` when the timer callback schedules the next timer.
 */
async function advanceAndFlush(ms: number): Promise<void> {
  vi.advanceTimersByTime(ms);
  // Flush microtasks so that async timer callbacks (the `void this.runRecoveryPollOnce()`)
  // settle. Multiple rounds are needed because the async chain uses chained `.then()`.
  for (let i = 0; i < 10; i++) {
    await Promise.resolve();
  }
}

function makePendingPost(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pending-1',
    subscriptionId: 'subscription-1',
    subscriptionName: 'Mobile Sync',
    destinationFolder: 'Social Archives',
    archivedAt: '2026-04-23T00:00:00.000Z',
    post: {
      platform: 'x',
      id: 'post-1',
      url: 'https://x.com/alice/status/1',
      title: 'Post',
      author: {
        name: 'Alice',
        handle: '@alice',
        url: 'https://x.com/alice',
      },
      content: { text: 'hello' },
      media: [
        { type: 'image', url: 'https://cdn.example.com/main.jpg' },
        { type: 'video', url: 'https://video.twimg.com/ext/main.mp4' },
      ],
      metadata: {
        timestamp: '2026-04-23T00:00:00.000Z',
        externalLinkImage: 'https://cdn.example.com/main-link.jpg',
      },
      quotedPost: {
        platform: 'x',
        id: 'quoted-1',
        url: 'https://x.com/bob/status/2',
        author: { name: 'Bob', url: 'https://x.com/bob' },
        content: { text: 'quoted' },
        media: [
          { type: 'video', url: 'https://video.twimg.com/ext/quoted.mp4' },
          { type: 'image', url: 'https://cdn.example.com/quoted.jpg' },
        ],
        metadata: {
          timestamp: '2026-04-22T00:00:00.000Z',
          externalLinkImage: 'https://cdn.example.com/quoted-link.jpg',
        },
      },
      ...overrides,
    },
  } as any;
}

// ---- Tests ------------------------------------------------------------------

describe('SubscriptionSyncService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    serviceMocks.mediaHandlerDownloadMedia.mockReset();
    serviceMocks.mediaHandlerDownloadMedia.mockResolvedValue([]);
    serviceMocks.vaultStorageSavePost.mockReset();
    serviceMocks.vaultStorageSavePost.mockResolvedValue({
      path: 'Social Archives/X/Post.md',
      file: { path: 'Social Archives/X/Post.md' },
    });
    serviceMocks.vaultManagerGenerateFilePath.mockReset();
    serviceMocks.vaultManagerGenerateFilePath.mockReturnValue('Social Archives/X/Post.md');
    serviceMocks.cdnIsEphemeral.mockReset();
    serviceMocks.cdnIsEphemeral.mockReturnValue(false);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('replaceExistingLimitedArchiveFile', () => {
    it('updates a limited archive note in place when replacement content is rich', async () => {
      const deps = makeDeps();
      vi.mocked(deps.app.vault.read).mockResolvedValue(
        '---\nplatform: web\n---\n\n> [!warning] Limited archive\n> Access denied (403)\n',
      );

      const service = new SubscriptionSyncService(deps);
      const file = { path: 'Social Archives/Web Article/2026/05/wikidocs.md' } as TFile;
      const pendingPost = makePendingPost({
        platform: 'web',
        id: 'web-wikidocs',
        url: 'https://wikidocs.net/blog/@jaehong/12725/',
        title: 'Wikidocs article',
        author: { name: 'jaehong', url: 'https://wikidocs.net/blog/@jaehong' },
        content: {
          text: 'Real article body from the clipper.',
          markdown: '# Wikidocs article\n\nReal article body from the clipper.',
        },
        media: [],
        quotedPost: undefined,
        metadata: {
          timestamp: '2026-05-26T00:00:00.000Z',
        },
      });

      const result = await service.replaceExistingLimitedArchiveFile(file, pendingPost);

      expect(result.status).toBe('updated');
      expect(serviceMocks.vaultStorageSavePost).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://wikidocs.net/blog/@jaehong/12725/',
          content: expect.objectContaining({
            markdown: expect.stringContaining('Real article body from the clipper.'),
          }),
        }),
        undefined,
        file.path,
        undefined,
      );
    });

    describe('inline body images localized into the vault (inline image PRD §6.3)', () => {
      const heroUrl = 'https://cdn.example.com/hero.jpg';
      const heroEmbed = '![](attachments/social-archives/web/post-1/20261103-writer-post-1-1.jpg)';
      const webPost = () => makePendingPost({
        platform: 'web',
        id: 'post-1',
        url: 'https://example.com/story',
        title: 'Story',
        author: { name: 'Writer', url: 'https://example.com' },
        content: { text: 'Body', markdown: 'Body' },
        media: [{ type: 'image', url: heroUrl, r2Url: 'https://r2.example.com/media/0.jpg' }],
        quotedPost: undefined,
        metadata: { timestamp: '2026-11-03T00:00:00.000Z' },
      });

      it.each([
        ['before localization', '![Chart](https://cdn.example.com/chart.png)\n\n![Photo](https://cdn.example.com/p.jpg?a=1&amp;b=2)'],
        ['after localization', '![Chart](attachments/social-archives/web/post-1/i-0123456789abcdef.png)\n\n![Photo](My%20Media%20%28old%29/web/post-1/i-fedcba9876543210.webp)'],
      ])('does not count the note as media-poorer %s', async (_label, bodyImages) => {
        const deps = makeDeps();
        vi.mocked(deps.app.vault.read).mockResolvedValue(
          `---\nplatform: web\n---\n\n${heroEmbed}\n\nBody\n\n${bodyImages}\n`,
        );

        const service = new SubscriptionSyncService(deps);
        const file = { path: 'Social Archives/Web/story.md' } as TFile;
        const result = await service.replaceExistingLimitedArchiveFile(file, webPost());

        expect(result.status).toBe('existing');
        expect(serviceMocks.vaultStorageSavePost).not.toHaveBeenCalled();
      });
    });

    describe('publisher API outlink notes', () => {
      const nytUrl = 'https://www.nytimes.com/2026/11/02/world/asia/chinas-message.html';
      // What the server writes when a paywalled article could not be read.
      const outlinkNote = [
        '---', 'platform: web', '---', '',
        'Beijing is using its factories as leverage.', '',
        '**Section:** World › Asia Pacific', '',
        `[Read the full article on The New York Times →](${nytUrl})`, '',
        '> [!note] Headline and summary from the official New York Times API. The full article is on nytimes.com.',
      ].join('\n');
      const fullText = Array.from({ length: 12 }, (_, i) => `Paragraph ${i + 1} of the full article from a subscriber clip.`).join('\n\n');

      it('replaces the outlink once the same archive carries the full text', async () => {
        const deps = makeDeps();
        vi.mocked(deps.app.vault.read).mockResolvedValue(outlinkNote);

        const service = new SubscriptionSyncService(deps);
        const file = { path: 'Social Archives/Web Article/2026/11/china.md' } as TFile;
        const result = await service.replaceExistingLimitedArchiveFile(file, makePendingPost({
          platform: 'web',
          id: 'pub-nytimes-0123456789abcdef',
          url: nytUrl,
          title: 'China’s Message to Its Rivals',
          content: { text: fullText, markdown: fullText },
          media: [],
          quotedPost: undefined,
        }));

        expect(result.status).toBe('updated');
        expect(serviceMocks.vaultStorageSavePost).toHaveBeenCalledWith(
          expect.objectContaining({ content: expect.objectContaining({ markdown: fullText }) }),
          undefined,
          file.path,
          undefined,
        );
      });

      it('also replaces an FT barrier outlink, whose wording differs after the shared prefix', async () => {
        const deps = makeDeps();
        vi.mocked(deps.app.vault.read).mockResolvedValue([
          '---', 'platform: web', '---', '',
          'Standfirst from the barrier page.', '',
          "> [!note] Headline and summary from the Financial Times' public preview. The full article is on ft.com.",
        ].join('\n'));

        const service = new SubscriptionSyncService(deps);
        const result = await service.replaceExistingLimitedArchiveFile(
          { path: 'Social Archives/Web Article/2026/11/ft.md' } as TFile,
          makePendingPost({ platform: 'web', url: 'https://www.ft.com/content/abc', content: { text: fullText, markdown: fullText }, media: [], quotedPost: undefined }),
        );

        expect(result.status).toBe('updated');
      });

      it('keeps the outlink when the update is still an outlink', async () => {
        const deps = makeDeps();
        vi.mocked(deps.app.vault.read).mockResolvedValue(outlinkNote);

        const service = new SubscriptionSyncService(deps);
        const body = 'Updated summary.\n\n> [!note] Headline and summary from the official New York Times API. The full article is on nytimes.com.';
        const result = await service.replaceExistingLimitedArchiveFile(
          { path: 'Social Archives/Web Article/2026/11/china.md' } as TFile,
          makePendingPost({ platform: 'web', url: nytUrl, content: { text: body, markdown: body }, media: [], quotedPost: undefined }),
        );

        expect(result.status).toBe('existing');
        expect(serviceMocks.vaultStorageSavePost).not.toHaveBeenCalled();
      });

      it('never rewrites an ordinary note that merely mentions the phrase in a quote', async () => {
        const deps = makeDeps();
        vi.mocked(deps.app.vault.read).mockResolvedValue('---\nplatform: x\n---\n\nHeadline and summary from the official account.');

        const service = new SubscriptionSyncService(deps);
        const result = await service.replaceExistingLimitedArchiveFile(
          { path: 'Social Archives/X/post.md' } as TFile,
          makePendingPost({ platform: 'x', content: { text: fullText }, media: [], quotedPost: undefined }),
        );

        expect(result.status).toBe('existing');
      });
    });

    it('leaves an existing rich archive note untouched', async () => {
      const deps = makeDeps();
      vi.mocked(deps.app.vault.read).mockResolvedValue(
        '---\nplatform: web\n---\n\nAlready has real content.\n',
      );

      const service = new SubscriptionSyncService(deps);
      const file = { path: 'Social Archives/Web Article/2026/05/wikidocs.md' } as TFile;
      const result = await service.replaceExistingLimitedArchiveFile(file, makePendingPost({
        platform: 'web',
        media: [],
        quotedPost: undefined,
        content: { text: 'Replacement body' },
      }));

      expect(result.status).toBe('existing');
      expect(serviceMocks.vaultStorageSavePost).not.toHaveBeenCalled();
    });

    describe('bookmark stub notes', () => {
      const file = { path: 'Social Archives/Web/2026/11/example.md' } as TFile;

      function makeStubDeps(notePostId: string) {
        const deps = makeDeps();
        // Rich-looking body: nothing but the stub rule may trigger a rewrite.
        vi.mocked(deps.app.vault.read).mockResolvedValue([
          '---',
          'platform: web',
          'sourceArchiveId: stub-archive-1',
          `postId: ${notePostId}`,
          '---',
          '',
          '> Page excerpt',
          '',
          '**Source:** [Article](https://example.com/article)',
        ].join('\n'));
        vi.mocked(deps.app.metadataCache.getFileCache).mockReturnValue(
          { frontmatter: { platform: 'web', postId: notePostId } } as any,
        );
        return deps;
      }

      function makeArchive(id: string) {
        return makePendingPost({
          platform: 'instagram',
          id,
          url: 'https://example.com/article',
          media: [],
          quotedPost: undefined,
          content: { text: 'Full post' },
          metadata: { timestamp: '2026-11-01T00:00:00.000Z' },
        });
      }

      it('fills a stub note in place with the first real archive of its URL', async () => {
        const service = new SubscriptionSyncService(makeStubDeps('bm-0123456789abcdef'));

        const result = await service.replaceExistingLimitedArchiveFile(file, makeArchive('DRPFtcOEvbl'));

        expect(result.status).toBe('updated');
        expect(serviceMocks.vaultStorageSavePost).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'DRPFtcOEvbl', platform: 'instagram' }),
          undefined,
          file.path,
          undefined,
        );
      });

      it('never fills a stub note with another stub', async () => {
        const service = new SubscriptionSyncService(makeStubDeps('bm-0123456789abcdef'));

        const result = await service.replaceExistingLimitedArchiveFile(file, makeArchive('bm-fedcba9876543210'));

        expect(result.status).toBe('existing');
        expect(serviceMocks.vaultStorageSavePost).not.toHaveBeenCalled();
      });

      it('leaves a non-stub note alone even when it records a postId', async () => {
        const service = new SubscriptionSyncService(makeStubDeps('DRPFtcOEvbl'));

        const result = await service.replaceExistingLimitedArchiveFile(file, makeArchive('C9xYz123'));

        expect(result.status).toBe('existing');
        expect(serviceMocks.vaultStorageSavePost).not.toHaveBeenCalled();
      });
    });

    it('updates a web article note truncated at the first horizontal rule', async () => {
      const deps = makeDeps();
      vi.mocked(deps.app.vault.read).mockResolvedValue([
        '---',
        'platform: web',
        'sourceArchiveId: WQvuevjWqQ',
        'originalUrl: https://wikidocs.net/blog/@Allen/18956/',
        'title: "Marp로 마크다운 슬라이드 만들기"',
        '---',
        '',
        '# Marp로 마크다운 슬라이드 만들기',
        '',
        '> **한 줄 결론:** Marp는 마크다운 한 파일로 발표 슬라이드를 만듭니다.',
        '',
        '---',
        '',
        '**Platform:** Web Article | **Author:** wikidocs.net',
      ].join('\n'));

      const fullBody = [
        '> **한 줄 결론:** Marp는 마크다운 한 파일로 발표 슬라이드를 만듭니다.',
        '',
        '---',
        '',
        '### 1. Marp란 무엇인가요?',
        '',
        'Marp는 마크다운 문서 하나를 슬라이드 덱으로 변환합니다.',
        '',
        '발표 자료를 코드처럼 관리할 수 있고, PDF와 HTML로도 내보낼 수 있습니다.',
        '',
        '디자인보다 내용 흐름을 먼저 정리해야 하는 문서형 발표에 특히 유용합니다.',
      ].join('\n');

      const service = new SubscriptionSyncService(deps);
      const file = { path: 'Social Archives/Web Article/2026/06/wikidocs.md' } as TFile;
      const result = await service.replaceExistingLimitedArchiveFile(file, makePendingPost({
        platform: 'web',
        id: 'wikidocs:@Allen:18956',
        url: 'https://wikidocs.net/blog/@Allen/18956/',
        title: 'Marp로 마크다운 슬라이드 만들기',
        author: { name: 'wikidocs.net', url: 'https://wikidocs.net/blog/@Allen/18956/' },
        content: {
          text: fullBody,
          markdown: fullBody,
          rawMarkdown: fullBody,
        },
        media: [],
        quotedPost: undefined,
        metadata: {
          timestamp: '2026-06-19T05:14:00.000Z',
        },
      }));

      expect(result.status).toBe('updated');
      expect(serviceMocks.vaultStorageSavePost).toHaveBeenCalledWith(
        expect.objectContaining({
          content: expect.objectContaining({
            rawMarkdown: expect.stringContaining('### 1. Marp란 무엇인가요?'),
          }),
        }),
        undefined,
        file.path,
        undefined,
      );
    });

    it('updates a non-limited note when a later sync has more preserved media', async () => {
      const deps = makeDeps();
      vi.mocked(deps.app.vault.read).mockResolvedValue([
        '---',
        'platform: instagram',
        'sourceArchiveId: archive-1',
        '---',
        '',
        'Caption',
        '',
        '![image 1](localpath:media/CPOST/00-image.jpg)',
        '',
        '![image 2](localpath:media/CPOST/01-image.jpg)',
        '',
        '[🎥 Video](https://www.instagram.com/p/CPOST/)',
      ].join('\n'));

      const service = new SubscriptionSyncService(deps);
      const file = { path: 'Social Archives/Instagram/2023/10/post.md' } as TFile;
      const pendingPost = makePendingPost({
        platform: 'instagram',
        id: 'CPOST',
        url: 'https://www.instagram.com/p/CPOST/',
        author: { name: 'Yon', handle: '@hihihiyeon', url: 'https://www.instagram.com/hihihiyeon' },
        content: { text: 'Caption' },
        mediaPreservationStatus: 'completed',
        media: [
          { type: 'image', url: 'https://cdn.example.com/00.jpg', r2Url: 'https://api.example/media/00.jpg' },
          { type: 'image', url: 'https://cdn.example.com/01.jpg', r2Url: 'https://api.example/media/01.jpg' },
          { type: 'video', url: 'https://cdn.example.com/02.mp4', r2Url: 'https://api.example/media/02.mp4' },
          { type: 'image', url: 'https://cdn.example.com/03.jpg', r2Url: 'https://api.example/media/03.jpg' },
        ],
        quotedPost: undefined,
      });

      const result = await service.replaceExistingLimitedArchiveFile(file, pendingPost);

      expect(result.status).toBe('updated');
      expect(serviceMocks.vaultStorageSavePost).toHaveBeenCalledWith(
        expect.objectContaining({
          platform: 'instagram',
          media: expect.arrayContaining([
            expect.objectContaining({ url: 'https://cdn.example.com/03.jpg' }),
          ]),
        }),
        undefined,
        file.path,
        undefined,
      );
    });

    it('leaves a note alone when the server media is only a localpath sentinel (Unavailable callout renders zero embeds)', async () => {
      const deps = makeDeps();
      vi.mocked(deps.app.vault.read).mockResolvedValue([
        '---',
        'platform: instagram',
        'sourceArchiveId: archive-1',
        '---',
        '',
        'Caption',
        '',
        '<!-- sa:media:start id=archive-1 -->',
        '> [!note] Media Unavailable',
        '> This media is stored only on the original device.',
        '<!-- sa:media:end -->',
      ].join('\n'));

      const service = new SubscriptionSyncService(deps);
      const file = { path: 'Social Archives/Instagram/2022/12/post.md' } as TFile;
      const result = await service.replaceExistingLimitedArchiveFile(file, makePendingPost({
        platform: 'instagram',
        mediaPreservationStatus: 'failed',
        media: [{ type: 'video', url: 'localpath:media/CmzwMjzPUa0/00-video.mp4' }],
        quotedPost: undefined,
      }));

      expect(result.status).toBe('existing');
      expect(serviceMocks.vaultStorageSavePost).not.toHaveBeenCalled();
    });

    it('upgrades a failed-download CDN fallback link once the server holds an R2 copy', async () => {
      const deps = makeDeps();
      vi.mocked(deps.app.vault.read).mockResolvedValue([
        '---',
        'platform: instagram',
        'sourceArchiveId: archive-1',
        '---',
        '',
        'Caption',
        '',
        '[🎥 Video](https://scontent-sea5-1.cdninstagram.com/o1/v/t2/f2/m86/AQMz.mp4?oe=6A83180F)',
      ].join('\n'));

      const service = new SubscriptionSyncService(deps);
      const file = { path: 'Social Archives/Instagram/2026/07/post.md' } as TFile;
      const withCdnOnly = await service.replaceExistingLimitedArchiveFile(file, makePendingPost({
        platform: 'instagram',
        mediaPreservationStatus: 'failed',
        media: [{ type: 'video', url: 'https://scontent-sea5-1.cdninstagram.com/o1/v/t2/f2/m86/AQMz.mp4?oe=6A83180F' }],
        quotedPost: undefined,
      }));
      expect(withCdnOnly.status).toBe('existing');

      const withR2 = await service.replaceExistingLimitedArchiveFile(file, makePendingPost({
        platform: 'instagram',
        mediaPreservationStatus: 'completed',
        media: [{
          type: 'video',
          url: 'https://scontent-sea5-1.cdninstagram.com/o1/v/t2/f2/m86/AQMz.mp4?oe=6A83180F',
          r2Url: 'https://api.example/media/archives/patrickng/kNQE8YmoYe/00-video.mp4',
        }],
        quotedPost: undefined,
      }));
      expect(withR2.status).toBe('updated');
      expect(serviceMocks.vaultStorageSavePost).toHaveBeenCalledTimes(1);
    });

    it('does not replace a non-limited note while server media preservation is still processing', async () => {
      const deps = makeDeps();
      vi.mocked(deps.app.vault.read).mockResolvedValue([
        '---',
        'platform: instagram',
        'sourceArchiveId: archive-1',
        '---',
        '',
        '![image 1](localpath:media/CPOST/00-image.jpg)',
      ].join('\n'));

      const service = new SubscriptionSyncService(deps);
      const file = { path: 'Social Archives/Instagram/2023/10/post.md' } as TFile;
      const result = await service.replaceExistingLimitedArchiveFile(file, makePendingPost({
        platform: 'instagram',
        mediaPreservationStatus: 'processing',
        media: [
          { type: 'image', url: 'https://cdn.example.com/00.jpg' },
          { type: 'image', url: 'https://cdn.example.com/01.jpg' },
        ],
        quotedPost: undefined,
      }));

      expect(result.status).toBe('existing');
      expect(serviceMocks.vaultStorageSavePost).not.toHaveBeenCalled();
    });
  });

  // --------------------------------------------------------------------------
  // 1. Getter returns manager: uses the returned manager for sync
  // --------------------------------------------------------------------------

  describe('syncSubscriptionPosts', () => {
    it('calls syncPendingPosts on the manager returned by getter', async () => {
      const manager = makeMockSubscriptionManager({ syncResult: { total: 2, saved: 2 } });
      const deps = makeDeps({
        subscriptionManager: () => manager as any,
      });

      const service = new SubscriptionSyncService(deps);
      await service.syncSubscriptionPosts('test');

      expect(manager.syncPendingPosts).toHaveBeenCalledOnce();
      // The callback passed to syncPendingPosts should be a function
      expect(typeof manager.syncPendingPosts.mock.calls[0][0]).toBe('function');
    });

    // --------------------------------------------------------------------------
    // 1b. Vault index gate: no vault work before MetadataCache resolves
    // --------------------------------------------------------------------------

    it('does not pull pending posts until the vault index gate resolves', async () => {
      const manager = makeMockSubscriptionManager({ syncResult: { total: 1, saved: 1 } });
      let openGate!: () => void;
      const gate = new Promise<void>((resolve) => { openGate = resolve; });
      const deps = makeDeps({
        subscriptionManager: () => manager as any,
        waitForVaultIndexReady: () => gate,
      });

      const service = new SubscriptionSyncService(deps);
      const pending = service.syncSubscriptionPosts('test');
      await Promise.resolve();

      // Dedup index is not ready yet — syncing now would re-create existing notes
      expect(manager.syncPendingPosts).not.toHaveBeenCalled();

      openGate();
      await pending;
      expect(manager.syncPendingPosts).toHaveBeenCalledOnce();
    });

    // --------------------------------------------------------------------------
    // 2. Getter returns undefined: returns early without error
    // --------------------------------------------------------------------------

    it('returns early without error when getter returns undefined', async () => {
      const deps = makeDeps({
        subscriptionManager: () => undefined,
      });

      const service = new SubscriptionSyncService(deps);

      // Should not throw and should return empty result
      const result = await service.syncSubscriptionPosts('test');
      expect(result).toEqual({ total: 0, saved: 0, failed: 0 });
    });

    // --------------------------------------------------------------------------
    // 3. Manager not initialized: returns early without error
    // --------------------------------------------------------------------------

    it('returns early without error when manager is not initialized', async () => {
      const manager = makeMockSubscriptionManager({ isInitialized: false });
      const deps = makeDeps({
        subscriptionManager: () => manager as any,
      });

      const service = new SubscriptionSyncService(deps);
      const result = await service.syncSubscriptionPosts('test');

      // syncPendingPosts should NOT have been called
      expect(manager.syncPendingPosts).not.toHaveBeenCalled();
      expect(result).toEqual({ total: 0, saved: 0, failed: 0 });
    });

    // --------------------------------------------------------------------------
    // 4. Concurrent sync serialization
    // --------------------------------------------------------------------------

    it('serializes concurrent sync calls via debounce', async () => {
      const manager = makeMockSubscriptionManager({
        syncResult: { total: 1, saved: 1 },
      });

      // Make syncPendingPosts take some time to simulate concurrent calls
      let syncResolve: (() => void) | undefined;
      const syncPromise = new Promise<void>((resolve) => {
        syncResolve = resolve;
      });

      manager.syncPendingPosts.mockImplementation(() => {
        return syncPromise.then(() => ({ total: 1, saved: 1, failed: 0 }));
      });

      const deps = makeDeps({
        subscriptionManager: () => manager as any,
      });

      const service = new SubscriptionSyncService(deps);

      // Start first sync (will block on the promise)
      const firstSync = service.syncSubscriptionPosts('first');

      // Start second sync while first is in progress -- should schedule debounce
      const secondSync = service.syncSubscriptionPosts('second');

      // Only one call to syncPendingPosts so far (the first one)
      expect(manager.syncPendingPosts).toHaveBeenCalledTimes(1);

      // The second call should have returned the empty result immediately
      const secondResult = await secondSync;
      expect(secondResult).toEqual({ total: 0, saved: 0, failed: 0 });

      // Resolve the first sync
      syncResolve!();
      await firstSync;

      // Now the debounced retry should be scheduled (500ms)
      // Reset the mock for the retry with a simpler implementation
      manager.syncPendingPosts.mockResolvedValue({ total: 0, saved: 0, failed: 0 });

      await advanceAndFlush(500);

      // Second call should eventually have been invoked via debounce
      expect(manager.syncPendingPosts).toHaveBeenCalledTimes(2);
    });

    it('waits behind an in-flight direct archive materialization before saving the same pending archive', async () => {
      // Given
      const archiveId = 'archive-1';
      const registry = new LocalLockRegistry();
      const pendingPost = { ...makePendingPost(), archiveId };
      const manager = new SubscriptionManager({ apiBaseUrl: 'https://api.example.com' });
      vi.spyOn(manager, 'isInitialized', 'get').mockReturnValue(true);
      vi.spyOn(manager, 'syncPendingPosts').mockImplementation(
        async (savePost: (post: PendingPost) => Promise<boolean>) => {
          const saved = await savePost(pendingPost);
          return { total: 1, saved: saved ? 1 : 0, failed: saved ? 0 : 1 };
        },
      );

      let markDirectWriterEntered: (() => void) | undefined;
      const directWriterEntered = new Promise<void>((resolve) => {
        markDirectWriterEntered = resolve;
      });
      let releaseDirectWriter: (() => void) | undefined;
      const directWriterRelease = new Promise<void>((resolve) => {
        releaseDirectWriter = resolve;
      });
      const directWriter = registry.withLocks(
        [
          { kind: 'archiveMaterialization', archiveId },
          { kind: 'markdownWrite', archiveId },
        ],
        async () => {
          markDirectWriterEntered?.();
          await directWriterRelease;
        },
      );
      await directWriterEntered;

      const deps = {
        ...makeDeps({ subscriptionManager: () => manager }),
        withArchiveWriteLocks: <T>(lockedArchiveId: string, fn: () => Promise<T>): Promise<T> =>
          registry.withLocks(
            [
              { kind: 'archiveMaterialization', archiveId: lockedArchiveId },
              { kind: 'markdownWrite', archiveId: lockedArchiveId },
            ],
            fn,
          ),
      };
      const service = new SubscriptionSyncService(deps);
      const savePost = vi.spyOn(service, 'saveSubscriptionPost').mockResolvedValue(true);

      // When
      const sync = service.syncSubscriptionPosts('race-regression');
      await Promise.resolve();

      // Then
      expect(savePost).not.toHaveBeenCalled();

      releaseDirectWriter?.();
      await Promise.all([directWriter, sync]);
      expect(savePost).toHaveBeenCalledOnce();
    });
  });

  describe('saveSubscriptionPostDetailed media download mode', () => {
    it('skips creation when a pending subscription post already exists by originalUrl', async () => {
      const existingFile = new TFile('Social Archives/Facebook/existing.md');
      const lookup = {
        findBySourceArchiveId: vi.fn().mockReturnValue(null),
        findByOriginalUrl: vi.fn().mockReturnValue([existingFile]),
        backfillFileIdentity: vi.fn().mockResolvedValue(undefined),
        indexSavedFile: vi.fn(),
      };
      const deps = makeDeps({
        archiveLookupService: () => lookup as any,
        apiClient: () => ({ proxyMedia: vi.fn() } as any),
      });

      const service = new SubscriptionSyncService(deps);
      const result = await service.saveSubscriptionPostDetailed(makePendingPost({
        platform: 'facebook',
        url: 'https://www.facebook.com/example/posts/1',
      }));

      expect(result).toEqual({
        status: 'existing',
        file: existingFile,
        path: existingFile.path,
        reason: 'originalUrl',
      });
      expect(lookup.findByOriginalUrl).toHaveBeenCalledWith('https://www.facebook.com/example/posts/1');
      expect(serviceMocks.vaultManagerGenerateFilePath).not.toHaveBeenCalled();
      expect(serviceMocks.vaultStorageSavePost).not.toHaveBeenCalled();
      expect(serviceMocks.mediaHandlerDownloadMedia).not.toHaveBeenCalled();
    });

    describe('bookmark stub found by sourceArchiveId (sync-queue / realtime save)', () => {
      const stubFile = new TFile('Social Archives/Web/2026/11/example.md');

      function makeStubLookupDeps() {
        const lookup = {
          findBySourceArchiveId: vi.fn().mockReturnValue(stubFile),
          findByOriginalUrl: vi.fn().mockReturnValue([]),
          backfillFileIdentity: vi.fn().mockResolvedValue(undefined),
          indexSavedFile: vi.fn(),
        };
        const deps = makeDeps({ archiveLookupService: () => lookup as any });
        vi.mocked(deps.app.metadataCache.getFileCache).mockImplementation(
          (file) => (file === stubFile ? { frontmatter: { postId: 'bm-0123456789abcdef' } } : null) as any,
        );
        return deps;
      }

      function makeArchive(id: string) {
        return {
          ...makePendingPost({
            platform: 'instagram',
            id,
            url: 'https://example.com/article',
            media: [],
            quotedPost: undefined,
            metadata: { timestamp: '2026-11-01T00:00:00.000Z' },
          }),
          archiveId: 'stub-archive-1',
        };
      }

      it('rewrites the stub note at its own path instead of reporting it as existing', async () => {
        const service = new SubscriptionSyncService(makeStubLookupDeps());

        const result = await service.saveSubscriptionPostDetailed(makeArchive('DRPFtcOEvbl'));

        expect(result.status).toBe('updated');
        expect(serviceMocks.vaultManagerGenerateFilePath).not.toHaveBeenCalled();
        expect(serviceMocks.vaultStorageSavePost).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'DRPFtcOEvbl', sourceArchiveId: 'stub-archive-1' }),
          undefined,
          stubFile.path,
          undefined,
        );
      });

      it('keeps returning the stub as existing for an incoming stub', async () => {
        const service = new SubscriptionSyncService(makeStubLookupDeps());

        const result = await service.saveSubscriptionPostDetailed(makeArchive('bm-0123456789abcdef'));

        expect(result).toMatchObject({ status: 'existing', file: stubFile, reason: 'sourceArchiveId' });
        expect(serviceMocks.vaultStorageSavePost).not.toHaveBeenCalled();
      });
    });

    it('copies pending archiveId into PostData before saving KV-fetched posts', async () => {
      const deps = makeDeps({
        apiClient: () => undefined,
      });

      const service = new SubscriptionSyncService(deps);
      const result = await service.saveSubscriptionPostDetailed({
        ...makePendingPost(),
        archiveId: 'archive-from-kv',
      });

      expect(result.status).toBe('created');
      expect(serviceMocks.vaultStorageSavePost).toHaveBeenCalledOnce();
      expect(serviceMocks.vaultStorageSavePost.mock.calls[0][0]).toMatchObject({
        sourceArchiveId: 'archive-from-kv',
      });
    });

    it('returns the post\'s own downloaded media (no quoted or link images) for the composed baseline', async () => {
      const deps = makeDeps({
        settings: () => ({
          archivePath: 'Social Archives',
          mediaPath: 'attachments/social-archives',
          archiveOrganization: 'platform',
          fileNameFormat: 'default',
          downloadMedia: 'images-only',
          downloadAuthorAvatars: false,
          overwriteAuthorAvatar: false,
          includeComments: false,
        } as any),
        apiClient: () => ({ proxyMedia: vi.fn() } as any),
      });
      serviceMocks.mediaHandlerDownloadMedia.mockImplementation(async (items: Array<{ url: string; type: string }>) =>
        items.map((item, sourceIndex) => ({
          originalUrl: item.url, localPath: `attachments/${sourceIndex}.jpg`, type: item.type, size: 1, file: {}, sourceIndex, fallbackKind: 'none',
        })));

      const result = await new SubscriptionSyncService(deps).saveSubscriptionPostDetailed(makePendingPost());

      expect(result.media).toEqual([{ url: 'https://cdn.example.com/main.jpg', localPath: 'attachments/0.jpg' }]);
    });

    it('downloads images but skips videos when settings are images-only', async () => {
      const deps = makeDeps({
        settings: () => ({
          archivePath: 'Social Archives',
          mediaPath: 'attachments/social-archives',
          archiveOrganization: 'platform',
          fileNameFormat: 'default',
          downloadMedia: 'images-only',
          downloadAuthorAvatars: false,
          overwriteAuthorAvatar: false,
          includeComments: false,
        } as any),
        apiClient: () => ({ proxyMedia: vi.fn() } as any),
      });

      const service = new SubscriptionSyncService(deps);
      const result = await service.saveSubscriptionPostDetailed(makePendingPost());

      expect(result.status).toBe('created');
      expect(serviceMocks.mediaHandlerDownloadMedia).toHaveBeenCalledOnce();
      const downloadedMedia = serviceMocks.mediaHandlerDownloadMedia.mock.calls[0][0];
      expect(downloadedMedia).toEqual([
        { type: 'image', url: 'https://cdn.example.com/main.jpg' },
        { type: 'image', url: 'https://cdn.example.com/quoted.jpg' },
        { type: 'image', url: 'https://cdn.example.com/quoted-link.jpg' },
        { type: 'image', url: 'https://cdn.example.com/main-link.jpg' },
      ]);
      expect(downloadedMedia.some((item: { type: string }) => item.type === 'video')).toBe(false);
    });

    it('does not download any post media when settings are text-only', async () => {
      const deps = makeDeps({
        settings: () => ({
          archivePath: 'Social Archives',
          mediaPath: 'attachments/social-archives',
          archiveOrganization: 'platform',
          fileNameFormat: 'default',
          downloadMedia: 'text-only',
          downloadAuthorAvatars: false,
          overwriteAuthorAvatar: false,
          includeComments: false,
        } as any),
        apiClient: () => ({ proxyMedia: vi.fn() } as any),
      });

      const service = new SubscriptionSyncService(deps);
      const result = await service.saveSubscriptionPostDetailed(makePendingPost());

      expect(result.status).toBe('created');
      expect(serviceMocks.mediaHandlerDownloadMedia).not.toHaveBeenCalled();
    });

    it('skips podcast audio by default', async () => {
      const deps = makeDeps({
        apiClient: () => ({ proxyMedia: vi.fn() } as any),
      });

      const service = new SubscriptionSyncService(deps);
      const result = await service.saveSubscriptionPostDetailed(makePendingPost({
        platform: 'podcast',
        url: 'https://podcasts.example.com/episodes/1',
        media: [
          { type: 'audio', url: 'https://cdn.example.com/episode-1.mp3' },
        ],
        metadata: {
          timestamp: '2026-04-23T00:00:00.000Z',
        },
        quotedPost: undefined,
      }));

      expect(result.status).toBe('created');
      expect(serviceMocks.mediaHandlerDownloadMedia).not.toHaveBeenCalled();
    });

    it('does not download podcast audio directly from the RSS URL', async () => {
      const deps = makeDeps({
        settings: () => ({
          archivePath: 'Social Archives',
          mediaPath: 'attachments/social-archives',
          archiveOrganization: 'platform',
          fileNameFormat: 'default',
          downloadMedia: 'text-only',
          downloadAuthorAvatars: false,
          overwriteAuthorAvatar: false,
          includeComments: false,
        } as any),
        apiClient: () => ({ proxyMedia: vi.fn() } as any),
      });

      const service = new SubscriptionSyncService(deps);
      const result = await service.saveSubscriptionPostDetailed(makePendingPost({
        platform: 'podcast',
        url: 'https://podcasts.example.com/episodes/1',
        podcastAutoDownloadAudio: true,
        media: [
          { type: 'audio', url: 'https://cdn.example.com/episode-1.mp3' },
        ],
        metadata: {
          timestamp: '2026-04-23T00:00:00.000Z',
        },
        quotedPost: undefined,
      }));

      expect(result.status).toBe('created');
      expect(serviceMocks.mediaHandlerDownloadMedia).not.toHaveBeenCalled();
    });

    it('downloads podcast audio only after server-preserved sync provides an R2 URL', async () => {
      const deps = makeDeps({
        settings: () => ({
          archivePath: 'Social Archives',
          mediaPath: 'attachments/social-archives',
          archiveOrganization: 'platform',
          fileNameFormat: 'default',
          downloadMedia: 'text-only',
          downloadAuthorAvatars: false,
          overwriteAuthorAvatar: false,
          includeComments: false,
        } as any),
        apiClient: () => ({ proxyMedia: vi.fn() } as any),
      });

      const service = new SubscriptionSyncService(deps);
      const result = await service.saveSubscriptionPostDetailed(makePendingPost({
        platform: 'podcast',
        url: 'https://podcasts.example.com/episodes/1',
        podcastAutoDownloadAudio: true,
        media: [
          {
            type: 'audio',
            url: 'https://cdn.example.com/episode-1.mp3',
            r2Url: 'https://social-archiver-api.social-archive.org/media/archives/u/a/podcast-audio.mp3',
          },
        ],
        metadata: {
          timestamp: '2026-04-23T00:00:00.000Z',
        },
        quotedPost: undefined,
      }));

      expect(result.status).toBe('created');
      expect(serviceMocks.mediaHandlerDownloadMedia).toHaveBeenCalledOnce();
      expect(serviceMocks.mediaHandlerDownloadMedia.mock.calls[0][0]).toEqual([
        {
          type: 'audio',
          url: 'https://cdn.example.com/episode-1.mp3',
          r2Url: 'https://social-archiver-api.social-archive.org/media/archives/u/a/podcast-audio.mp3',
        },
      ]);
    });
  });

  // --------------------------------------------------------------------------
  // Recovery Polling
  // --------------------------------------------------------------------------

  describe('recovery polling', () => {
    // --------------------------------------------------------------------------
    // 5. Recovery polling starts and stops
    // --------------------------------------------------------------------------

    it('startRecoveryPolling schedules initial poll after RECOVERY_POLL_INITIAL_DELAY', async () => {
      const manager = makeMockSubscriptionManager();
      const deps = makeDeps({
        subscriptionManager: () => manager as any,
      });

      const service = new SubscriptionSyncService(deps);
      service.startRecoveryPolling();

      // No sync call yet (initial delay is 10s)
      expect(manager.syncPendingPosts).not.toHaveBeenCalled();

      // Advance to the initial delay (10_000ms) and flush microtasks
      await advanceAndFlush(10_000);

      // syncPendingPosts should now have been called once
      expect(manager.syncPendingPosts).toHaveBeenCalledOnce();

      // Stop to prevent further polling
      service.stopRecoveryPolling();
    });

    it('stopRecoveryPolling cancels the pending poll timer', async () => {
      const manager = makeMockSubscriptionManager();
      const deps = makeDeps({
        subscriptionManager: () => manager as any,
      });

      const service = new SubscriptionSyncService(deps);
      service.startRecoveryPolling();

      // Stop before the initial delay fires
      service.stopRecoveryPolling();

      // Advance well past the initial delay
      await advanceAndFlush(60_000);

      // syncPendingPosts should never have been called
      expect(manager.syncPendingPosts).not.toHaveBeenCalled();
    });

    // --------------------------------------------------------------------------
    // 6. Recovery polling backoff: 5min -> 10min -> 15min on empty results
    // --------------------------------------------------------------------------

    it('backs off 5min -> 10min -> 15min when no pending posts', async () => {
      const manager = makeMockSubscriptionManager({
        syncResult: { total: 0, saved: 0, failed: 0 },
      });
      const deps = makeDeps({
        subscriptionManager: () => manager as any,
      });

      const service = new SubscriptionSyncService(deps);
      service.startRecoveryPolling();

      // Poll 1: fires after initial delay (10s)
      // After poll 1: interval backs off from 5min to 10min (5 + 5)
      await advanceAndFlush(10_000);
      expect(manager.syncPendingPosts).toHaveBeenCalledTimes(1);

      // Poll 2: fires after 10min (next scheduled interval)
      // After poll 2: interval backs off from 10min to 15min (10 + 5)
      await advanceAndFlush(10 * 60 * 1000);
      expect(manager.syncPendingPosts).toHaveBeenCalledTimes(2);

      // Poll 3: fires after 15min
      // After poll 3: interval stays at 15min (capped at max)
      await advanceAndFlush(15 * 60 * 1000);
      expect(manager.syncPendingPosts).toHaveBeenCalledTimes(3);

      // Poll 4: fires after 15min again (no further backoff)
      await advanceAndFlush(15 * 60 * 1000);
      expect(manager.syncPendingPosts).toHaveBeenCalledTimes(4);

      service.stopRecoveryPolling();
    });

    // --------------------------------------------------------------------------
    // 7. Recovery polling reset: resets to 5min after posts found
    // --------------------------------------------------------------------------

    it('resets interval to 5min when pending posts are found', async () => {
      // Start with empty results to build up backoff
      const manager = makeMockSubscriptionManager({
        syncResult: { total: 0, saved: 0, failed: 0 },
      });
      const deps = makeDeps({
        subscriptionManager: () => manager as any,
      });

      const service = new SubscriptionSyncService(deps);
      service.startRecoveryPolling();

      // Poll 1: initial delay (10s) -> 0 posts -> interval becomes 10min
      await advanceAndFlush(10_000);
      expect(manager.syncPendingPosts).toHaveBeenCalledTimes(1);

      // Poll 2: after 10min -> 0 posts -> interval becomes 15min
      await advanceAndFlush(10 * 60 * 1000);
      expect(manager.syncPendingPosts).toHaveBeenCalledTimes(2);

      // Make next poll return posts found
      manager.syncPendingPosts.mockResolvedValueOnce({ total: 3, saved: 3, failed: 0 });

      // Poll 3: after 15min -> 3 posts found -> interval resets to 5min
      await advanceAndFlush(15 * 60 * 1000);
      expect(manager.syncPendingPosts).toHaveBeenCalledTimes(3);

      // Poll 4: should fire after 5min (the reset interval)
      await advanceAndFlush(5 * 60 * 1000);
      expect(manager.syncPendingPosts).toHaveBeenCalledTimes(4);

      service.stopRecoveryPolling();
    });

    it('resets interval to 5min on sync error', async () => {
      const manager = makeMockSubscriptionManager({
        syncResult: { total: 0, saved: 0, failed: 0 },
      });
      const deps = makeDeps({
        subscriptionManager: () => manager as any,
      });

      const service = new SubscriptionSyncService(deps);
      service.startRecoveryPolling();

      // Poll 1: initial delay, 0 posts -> interval becomes 10min
      await advanceAndFlush(10_000);
      expect(manager.syncPendingPosts).toHaveBeenCalledTimes(1);

      // Poll 2: after 10min, also empty -> interval becomes 15min
      await advanceAndFlush(10 * 60 * 1000);
      expect(manager.syncPendingPosts).toHaveBeenCalledTimes(2);

      // Make next poll throw an error
      manager.syncPendingPosts.mockRejectedValueOnce(new Error('Network error'));

      // Poll 3: after 15min, throws error -> interval resets to 5min
      await advanceAndFlush(15 * 60 * 1000);
      expect(manager.syncPendingPosts).toHaveBeenCalledTimes(3);

      // Poll 4: should fire after 5min (reset due to error)
      manager.syncPendingPosts.mockResolvedValue({ total: 0, saved: 0, failed: 0 });
      await advanceAndFlush(5 * 60 * 1000);
      expect(manager.syncPendingPosts).toHaveBeenCalledTimes(4);

      service.stopRecoveryPolling();
    });

    // --------------------------------------------------------------------------
    // 8. Double start is no-op
    // --------------------------------------------------------------------------

    it('calling startRecoveryPolling twice does not create two timers', async () => {
      const manager = makeMockSubscriptionManager({
        syncResult: { total: 0, saved: 0, failed: 0 },
      });
      const deps = makeDeps({
        subscriptionManager: () => manager as any,
      });

      const service = new SubscriptionSyncService(deps);

      // Start twice
      service.startRecoveryPolling();
      service.startRecoveryPolling();

      // Advance past the initial delay
      await advanceAndFlush(10_000);

      // Only ONE poll should have fired (no duplicate timer)
      expect(manager.syncPendingPosts).toHaveBeenCalledTimes(1);

      service.stopRecoveryPolling();
    });

    // --------------------------------------------------------------------------
    // Additional: manager not ready during recovery poll
    // --------------------------------------------------------------------------

    it('returns empty result when manager is not ready during recovery poll', async () => {
      let managerReady = false;
      const manager = makeMockSubscriptionManager({
        syncResult: { total: 0, saved: 0, failed: 0 },
      });

      const deps = makeDeps({
        subscriptionManager: () => {
          if (!managerReady) return undefined;
          return manager as any;
        },
      });

      const service = new SubscriptionSyncService(deps);
      service.startRecoveryPolling();

      // Poll 1: initial delay (10s) - manager not ready, syncSubscriptionPosts returns early
      await advanceAndFlush(10_000);
      // syncPendingPosts on the manager should NOT have been called (manager was undefined)
      expect(manager.syncPendingPosts).not.toHaveBeenCalled();

      // Make manager ready
      managerReady = true;

      // The poll returned empty (manager not ready) so next poll is scheduled
      // with backed-off interval (10min).
      // Advance past that interval.
      await advanceAndFlush(10 * 60 * 1000);

      // Now it should have called syncPendingPosts since manager is ready
      expect(manager.syncPendingPosts).toHaveBeenCalledTimes(1);

      service.stopRecoveryPolling();
    });
  });

  describe('createProfileNote', () => {
    const message = {
      platform: 'instagram',
      handle: 'natgeo',
      profileUrl: 'https://www.instagram.com/natgeo/',
      authorKey: 'instagram:url:https://instagram.com/natgeo',
      metadata: { displayName: 'National Geographic' },
    };

    it('hands the ws:profile_metadata event to the profile note writer, overwriting as before', async () => {
      const write = vi.fn().mockResolvedValue(new TFile('Social Archives/Profiles/Profile - @natgeo.md'));
      const service = new SubscriptionSyncService(makeDeps({ profileNoteWriter: { write } }));

      await service.createProfileNote(message);

      expect(write).toHaveBeenCalledWith(message, { overwrite: true });
    });

    it('lets a writer error reach the event bridge, which logs it', async () => {
      const write = vi.fn().mockRejectedValue(new Error('disk full'));
      const service = new SubscriptionSyncService(makeDeps({ profileNoteWriter: { write } }));

      await expect(service.createProfileNote(message)).rejects.toThrow('disk full');
    });
  });
});
