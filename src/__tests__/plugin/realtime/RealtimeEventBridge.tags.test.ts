/**
 * RealtimeEventBridge — archive_tags_updated handling tests
 *
 * Tests the new tag sync behavior introduced in the full cross-platform sync:
 * 1. `archive_tags_updated` writes to `archiveTags` (NOT `tags`)
 * 2. Server tags REPLACE existing archiveTags (replacement semantics, not additive)
 * 3. Own `sourceClientId` echo is skipped
 * 4. Suppressed archiveId is skipped (via ArchiveTagOutboundService)
 * 5. `tags` frontmatter is NOT modified
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock TimelineView (and its deep imports that require Obsidian Component) before importing RealtimeEventBridge
vi.mock('../../../views/TimelineView', () => ({
  TimelineView: class MockTimelineView {
    suppressAutoRefresh() {}
    resumeAutoRefresh() {}
  },
  VIEW_TYPE_TIMELINE: 'timeline',
}));

import { RealtimeEventBridge } from '../../../plugin/realtime/RealtimeEventBridge';
import type { RealtimeEventBridgeDeps } from '../../../plugin/realtime/RealtimeEventBridge';
import type { TFile } from 'obsidian';
import { ArchiveTagOutboundService } from '../../../plugin/sync/ArchiveTagOutboundService';

// ─── Helpers ─────────────────────────────────────────────

function makeFile(path: string): TFile {
  return { path } as unknown as TFile;
}

/**
 * Minimal Events implementation that supports on/offref/trigger.
 * Matches what RealtimeEventBridge requires.
 */
function makeEvents() {
  type Listener = (data: unknown) => void;
  const map = new Map<string, Set<Listener>>();
  let refCount = 0;
  const refToEventName = new Map<number, string>();

  return {
    on(name: string, cb: Listener) {
      if (!map.has(name)) map.set(name, new Set());
      map.get(name)!.add(cb);
      const ref = refCount++;
      refToEventName.set(ref, name);
      return ref;
    },
    offref(ref: number) {
      // noop — good enough for tests
      refToEventName.delete(ref);
    },
    async trigger(name: string, data: unknown) {
      const listeners = map.get(name);
      if (!listeners) return;
      for (const listener of listeners) {
        await (listener as (data: unknown) => Promise<void> | void)(data);
      }
    },
  };
}

function makeApp(options: {
  processFrontMatterFn?: (file: TFile, updater: (fm: Record<string, unknown>) => void) => Promise<void>;
} = {}) {
  return {
    workspace: {
      getLeavesOfType: vi.fn().mockReturnValue([]),
    },
    vault: {
      getMarkdownFiles: vi.fn().mockReturnValue([]),
    },
    fileManager: {
      processFrontMatter: vi.fn().mockImplementation(
        async (file: TFile, updater: (fm: Record<string, unknown>) => void) => {
          options.processFrontMatterFn?.(file, updater);
        }
      ),
    },
    metadataCache: {
      getFileCache: vi.fn(),
    },
  };
}

// ─── Minimal deps builder ─────────────────────────────────

function makeDeps(overrides: Partial<RealtimeEventBridgeDeps> = {}): RealtimeEventBridgeDeps {
  return {
    events: makeEvents() as any,
    app: makeApp() as any,
    pendingJobsManager: { getJobByWorkerJobId: vi.fn(), getJob: vi.fn(), updateJob: vi.fn(), removeJob: vi.fn() },
    archiveJobTracker: { completeJob: vi.fn(), failJob: vi.fn() } as any,
    crawlJobTracker: {
      getJobByWorkerJobId: vi.fn(),
      failJob: vi.fn(),
      getJob: vi.fn(),
      getInternalJobIdByWorkerJobId: vi.fn(),
      getAllJobs: vi.fn().mockReturnValue([]),
      startJob: vi.fn(),
      completeJob: vi.fn(),
      incrementProgressByWorkerJobId: vi.fn(),
    } as any,
    acknowledgePendingPosts: undefined,
    archiveLookupService: undefined,
    annotationSyncService: undefined,
    archiveDeleteSyncService: undefined,
    archiveTagOutboundService: undefined,
    settings: () => ({ enableMobileAnnotationSync: true, syncClientId: 'my-client-id' } as any),
    apiClient: () => undefined,
    processCompletedJob: vi.fn(),
    processFailedJob: vi.fn(),
    saveSubscriptionPost: vi.fn().mockResolvedValue(false),
    syncSubscriptionPosts: vi.fn().mockResolvedValue(undefined),
    createProfileNote: vi.fn().mockResolvedValue(undefined),
    refreshTimelineView: vi.fn(),
    recoverLocationFrontmatterSync: vi.fn().mockResolvedValue(true),
    processPendingSyncQueue: vi.fn().mockResolvedValue(undefined),
    processSyncQueueItem: vi.fn().mockResolvedValue(false),
    getReadableErrorMessage: vi.fn().mockReturnValue('error'),
    processingJobs: new Set(),
    notify: vi.fn(),
    schedule: vi.fn(),
    currentCrawlWorkerJobId: { value: undefined },
    wsPostBatchCount: { value: 0 },
    wsPostBatchTimer: { value: undefined },
    ...overrides,
  };
}

// ─── Tests ───────────────────────────────────────────────

describe('RealtimeEventBridge — archive_tags_updated handling', () => {
  it('pulls tag definitions and rebuilds outbound tag cache on user_tags_updated', async () => {
    const apiClient = {};
    const tagDefinitions = [
      { id: 'tag-1', name: 'research' },
      { id: 'tag-2', name: 'ai' },
    ];
    const tagStore = {
      pullTagDefinitionsFromServer: vi.fn().mockResolvedValue(2),
      getTagDefinitions: vi.fn().mockReturnValue(tagDefinitions),
    };
    const archiveTagOutboundService = {
      rebuildTagCache: vi.fn(),
    };

    const events = makeEvents();
    const deps = makeDeps({
      events: events as unknown as RealtimeEventBridgeDeps['events'],
      apiClient: () => apiClient as RealtimeEventBridgeDeps['apiClient'] extends () => infer T ? T : never,
      tagStore: tagStore as RealtimeEventBridgeDeps['tagStore'],
      archiveTagOutboundService: archiveTagOutboundService as unknown as RealtimeEventBridgeDeps['archiveTagOutboundService'],
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:user_tags_updated', {
      type: 'user_tags_updated',
      data: {
        updatedAt: '2026-01-01T00:00:00Z',
        timestamp: Date.now(),
        sourceClientId: 'other-client',
      },
    });

    expect(tagStore.pullTagDefinitionsFromServer).toHaveBeenCalledWith(apiClient);
    expect(archiveTagOutboundService.rebuildTagCache).toHaveBeenCalledWith(tagDefinitions);
  });

  // ── Test 1: writes to archiveTags, not tags ──

  it('writes server tags to archiveTags frontmatter field (NOT tags)', async () => {
    const file = makeFile('Social Archives/post.md');
    const capturedFm: Record<string, unknown> = { tags: ['local-tag'], archiveTags: [] };

    const app = makeApp({
      processFrontMatterFn: (_file, updater) => { updater(capturedFm); return Promise.resolve(); },
    });

    const archiveLookupService = {
      findBySourceArchiveId: vi.fn().mockReturnValue(file),
      findByOriginalUrl: vi.fn().mockReturnValue([]),
    };

    const events = makeEvents();
    const deps = makeDeps({
      events: events as any,
      app: app as any,
      archiveLookupService: archiveLookupService as any,
      settings: () => ({ enableMobileAnnotationSync: true, syncClientId: 'my-client-id' } as any),
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:archive_tags_updated', {
      type: 'archive_tags_updated',
      data: {
        archiveId: 'archive-abc',
        tags: ['server-tag-1', 'server-tag-2'],
        updatedAt: '2026-01-01T00:00:00Z',
        timestamp: Date.now(),
        sourceClientId: 'other-client',
      },
    });

    // archiveTags must be replaced with server tags
    expect(capturedFm.archiveTags).toEqual(['server-tag-1', 'server-tag-2']);
    expect(capturedFm.tags).toEqual(['local-tag']);
  });

  it('mirrors server archive tags into native tags when enabled', async () => {
    const file = makeFile('Social Archives/post.md');
    const capturedFm: Record<string, unknown> = {
      tags: ['local-tag', 'old-tag'],
      archiveTags: ['old-tag'],
    };

    const app = makeApp({
      processFrontMatterFn: (_file, updater) => { updater(capturedFm); return Promise.resolve(); },
    });

    const archiveLookupService = {
      findBySourceArchiveId: vi.fn().mockReturnValue(file),
      findByOriginalUrl: vi.fn().mockReturnValue([]),
    };

    const events = makeEvents();
    const deps = makeDeps({
      events: events as any,
      app: app as any,
      archiveLookupService: archiveLookupService as any,
      settings: () => ({
        enableMobileAnnotationSync: true,
        syncClientId: 'my-client-id',
        mirrorArchiveTagsToObsidianTags: true,
      } as any),
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:archive_tags_updated', {
      type: 'archive_tags_updated',
      data: {
        archiveId: 'archive-abc',
        tags: ['new-tag'],
        updatedAt: '2026-01-01T00:00:00Z',
        timestamp: Date.now(),
        sourceClientId: 'other-client',
      },
    });

    expect(capturedFm.archiveTags).toEqual(['new-tag']);
    expect(capturedFm.tags).toEqual(['local-tag', 'new-tag']);
  });

  it('drops the old mirrored tag when archiveTags was a scalar string', async () => {
    const file = makeFile('Social Archives/post.md');
    const capturedFm: Record<string, unknown> = {
      tags: ['local-tag', 'old-tag'],
      archiveTags: 'old-tag', // `archiveTags: old-tag` — valid YAML
    };

    const app = makeApp({
      processFrontMatterFn: (_file, updater) => { updater(capturedFm); return Promise.resolve(); },
    });

    const events = makeEvents();
    const deps = makeDeps({
      events: events as any,
      app: app as any,
      archiveLookupService: {
        findBySourceArchiveId: vi.fn().mockReturnValue(file),
        findByOriginalUrl: vi.fn().mockReturnValue([]),
      } as any,
      settings: () => ({
        enableMobileAnnotationSync: true,
        syncClientId: 'my-client-id',
        mirrorArchiveTagsToObsidianTags: true,
      } as any),
    });

    new RealtimeEventBridge(deps).setup();

    await events.trigger('ws:archive_tags_updated', {
      type: 'archive_tags_updated',
      data: {
        archiveId: 'archive-abc',
        tags: ['new-tag'],
        updatedAt: '2026-01-01T00:00:00Z',
        timestamp: Date.now(),
        sourceClientId: 'other-client',
      },
    });

    expect(capturedFm.tags).toEqual(['local-tag', 'new-tag']);
  });

  // ── Test 2: replacement semantics ──

  it('REPLACES archiveTags with server list (does not merge)', async () => {
    const file = makeFile('Social Archives/post.md');
    const capturedFm: Record<string, unknown> = {
      archiveTags: ['old-tag-a', 'old-tag-b', 'old-tag-c'],
    };

    const app = makeApp({
      processFrontMatterFn: (_file, updater) => { updater(capturedFm); return Promise.resolve(); },
    });

    const archiveLookupService = {
      findBySourceArchiveId: vi.fn().mockReturnValue(file),
      findByOriginalUrl: vi.fn().mockReturnValue([]),
    };

    const events = makeEvents();
    const deps = makeDeps({
      events: events as any,
      app: app as any,
      archiveLookupService: archiveLookupService as any,
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:archive_tags_updated', {
      type: 'archive_tags_updated',
      data: {
        archiveId: 'archive-abc',
        tags: ['new-tag-x'],
        updatedAt: '2026-01-01T00:00:00Z',
        timestamp: Date.now(),
        sourceClientId: 'other-client',
      },
    });

    // Old tags must be fully replaced — no merging
    expect(capturedFm.archiveTags).toEqual(['new-tag-x']);
    expect(Array.isArray(capturedFm.archiveTags)).toBe(true);
    expect((capturedFm.archiveTags as string[]).includes('old-tag-a')).toBe(false);
  });

  // ── Test 3: own sourceClientId echo suppression ──

  it('skips processing when sourceClientId matches our own syncClientId', async () => {
    const file = makeFile('Social Archives/post.md');
    const app = makeApp();
    const processFrontMatterSpy = app.fileManager.processFrontMatter;

    const archiveLookupService = {
      findBySourceArchiveId: vi.fn().mockReturnValue(file),
      findByOriginalUrl: vi.fn().mockReturnValue([]),
    };

    const events = makeEvents();
    const deps = makeDeps({
      events: events as any,
      app: app as any,
      archiveLookupService: archiveLookupService as any,
      settings: () => ({ enableMobileAnnotationSync: true, syncClientId: 'my-client-id' } as any),
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:archive_tags_updated', {
      type: 'archive_tags_updated',
      data: {
        archiveId: 'archive-abc',
        tags: ['tag-1'],
        updatedAt: '2026-01-01T00:00:00Z',
        timestamp: Date.now(),
        sourceClientId: 'my-client-id', // same as our syncClientId
      },
    });

    // processFrontMatter must NOT be called (echo skipped)
    expect(processFrontMatterSpy).not.toHaveBeenCalled();
  });

  // ── Test 4: suppressed archiveId via ArchiveTagOutboundService ──

  it('skips when ArchiveTagOutboundService reports suppression', async () => {
    const file = makeFile('Social Archives/post.md');
    const app = makeApp();
    const processFrontMatterSpy = app.fileManager.processFrontMatter;

    const archiveTagOutboundService = {
      isSuppressed: vi.fn().mockReturnValue(true), // suppressed!
      addSuppression: vi.fn(),
    };

    const archiveLookupService = {
      findBySourceArchiveId: vi.fn().mockReturnValue(file),
      findByOriginalUrl: vi.fn().mockReturnValue([]),
    };

    const events = makeEvents();
    const deps = makeDeps({
      events: events as any,
      app: app as any,
      archiveLookupService: archiveLookupService as any,
      archiveTagOutboundService: archiveTagOutboundService as any,
      settings: () => ({ enableMobileAnnotationSync: true, syncClientId: 'my-client-id' } as any),
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:archive_tags_updated', {
      type: 'archive_tags_updated',
      data: {
        archiveId: 'archive-abc',
        tags: ['tag-1'],
        updatedAt: '2026-01-01T00:00:00Z',
        timestamp: Date.now(),
        sourceClientId: 'other-client', // not our own clientId
      },
    });

    // processFrontMatter must NOT be called — suppressed
    expect(processFrontMatterSpy).not.toHaveBeenCalled();
  });

  // ── Test 5: tags frontmatter is NOT modified ──

  it('does NOT modify the tags frontmatter field', async () => {
    const file = makeFile('Social Archives/post.md');
    const capturedFm: Record<string, unknown> = {
      tags: ['local-tag-a', 'local-tag-b'],
      archiveTags: [],
    };

    const app = makeApp({
      processFrontMatterFn: (_file, updater) => { updater(capturedFm); return Promise.resolve(); },
    });

    const archiveLookupService = {
      findBySourceArchiveId: vi.fn().mockReturnValue(file),
      findByOriginalUrl: vi.fn().mockReturnValue([]),
    };

    const events = makeEvents();
    const deps = makeDeps({
      events: events as any,
      app: app as any,
      archiveLookupService: archiveLookupService as any,
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:archive_tags_updated', {
      type: 'archive_tags_updated',
      data: {
        archiveId: 'archive-abc',
        tags: ['server-tag'],
        updatedAt: '2026-01-01T00:00:00Z',
        timestamp: Date.now(),
        sourceClientId: 'other-client',
      },
    });

    // tags must remain completely unchanged
    expect(capturedFm.tags).toEqual(['local-tag-a', 'local-tag-b']);
  });

  // ── Test 6: no vault file found ──

  it('does nothing when no vault file matches the archiveId', async () => {
    const app = makeApp();
    const processFrontMatterSpy = app.fileManager.processFrontMatter;

    const archiveLookupService = {
      findBySourceArchiveId: vi.fn().mockReturnValue(null), // no match
      findByOriginalUrl: vi.fn().mockReturnValue([]),
    };

    const events = makeEvents();
    const deps = makeDeps({
      events: events as any,
      app: app as any,
      archiveLookupService: archiveLookupService as any,
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:archive_tags_updated', {
      type: 'archive_tags_updated',
      data: {
        archiveId: 'nonexistent-archive',
        tags: ['tag-1'],
        updatedAt: '2026-01-01T00:00:00Z',
        timestamp: Date.now(),
        sourceClientId: 'other-client',
      },
    });

    expect(processFrontMatterSpy).not.toHaveBeenCalled();
  });

  // ── Test 7: feature toggle off ──

  it('does nothing when enableMobileAnnotationSync is off', async () => {
    const file = makeFile('Social Archives/post.md');
    const app = makeApp();
    const processFrontMatterSpy = app.fileManager.processFrontMatter;

    const archiveLookupService = {
      findBySourceArchiveId: vi.fn().mockReturnValue(file),
      findByOriginalUrl: vi.fn().mockReturnValue([]),
    };

    const events = makeEvents();
    const deps = makeDeps({
      events: events as any,
      app: app as any,
      archiveLookupService: archiveLookupService as any,
      settings: () => ({ enableMobileAnnotationSync: false, syncClientId: 'my-client-id' } as any),
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:archive_tags_updated', {
      type: 'archive_tags_updated',
      data: {
        archiveId: 'archive-abc',
        tags: ['tag-1'],
        updatedAt: '2026-01-01T00:00:00Z',
        timestamp: Date.now(),
        sourceClientId: 'other-client',
      },
    });

    expect(processFrontMatterSpy).not.toHaveBeenCalled();
  });

  // ── Test 8: the inbound write is marked before writing, the baseline primed after ──

  it('marks the inbound write before writing frontmatter and primes the snapshot after', async () => {
    const file = makeFile('Social Archives/post.md');
    const addSuppressionCallOrder: string[] = [];

    const app = makeApp({
      processFrontMatterFn: (_file, updater) => {
        addSuppressionCallOrder.push('processFrontMatter');
        updater({});
        return Promise.resolve();
      },
    });

    const archiveTagOutboundService = {
      isSuppressed: vi.fn().mockReturnValue(false),
      markInboundWrite: vi.fn().mockImplementation(() => {
        addSuppressionCallOrder.push('markInboundWrite');
      }),
      primeSnapshot: vi.fn().mockImplementation(() => {
        addSuppressionCallOrder.push('primeSnapshot');
      }),
    };

    const archiveLookupService = {
      findBySourceArchiveId: vi.fn().mockReturnValue(file),
      findByOriginalUrl: vi.fn().mockReturnValue([]),
    };

    const events = makeEvents();
    const deps = makeDeps({
      events: events as any,
      app: app as any,
      archiveLookupService: archiveLookupService as any,
      archiveTagOutboundService: archiveTagOutboundService as any,
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:archive_tags_updated', {
      type: 'archive_tags_updated',
      data: {
        archiveId: 'archive-abc',
        tags: ['tag-1'],
        updatedAt: '2026-01-01T00:00:00Z',
        timestamp: Date.now(),
        sourceClientId: 'other-client',
      },
    });

    expect(addSuppressionCallOrder).toEqual(['markInboundWrite', 'processFrontMatter', 'primeSnapshot']);
    expect(archiveTagOutboundService.primeSnapshot).toHaveBeenCalledWith(file.path, ['tag-1']);
  });
});

describe('RealtimeEventBridge — transcript_variants_updated', () => {
  it('forwards the event payload to the caption-language sync service', async () => {
    const handleUpdatedEvent = vi.fn().mockResolvedValue(undefined);
    const events = makeEvents();
    const bridge = new RealtimeEventBridge(makeDeps({
      events: events as unknown as RealtimeEventBridgeDeps['events'],
      captionVariantSyncService: { handleUpdatedEvent },
    }));
    bridge.setup();

    const data = {
      archiveId: 'a1',
      action: 'primary_changed',
      language: 'ja',
      languages: [{ language: 'ja', kind: 'manual', primary: true }, { language: 'en', kind: 'manual' }],
      updatedAt: '2026-10-09T08:00:00.000Z',
      sourceClientId: 'mobile-123',
    };
    await events.trigger('ws:transcript_variants_updated', { type: 'transcript_variants_updated', data });

    expect(handleUpdatedEvent).toHaveBeenCalledWith(data);
  });

  it('swallows sync failures instead of raising from the WS listener', async () => {
    const events = makeEvents();
    const bridge = new RealtimeEventBridge(makeDeps({
      events: events as unknown as RealtimeEventBridgeDeps['events'],
      captionVariantSyncService: { handleUpdatedEvent: vi.fn().mockRejectedValue(new Error('offline')) },
    }));
    bridge.setup();

    await expect(events.trigger('ws:transcript_variants_updated', { data: { archiveId: 'a1' } })).resolves.toBeUndefined();
  });

});

// ── Changes from another device in quick succession (an MCP agent's burst) ──

describe('RealtimeEventBridge — archive tags from other devices', () => {

  describe('with the real outbound service', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    function wire() {
      const file = { path: 'Social Archives/post.md', extension: 'md', stat: { mtime: 0 } } as unknown as TFile;
      const fm: Record<string, unknown> = { sourceArchiveId: 'archive-1', archiveTags: ['old'] };
      const changed = new Set<(file: TFile) => void>();
      const app = {
        workspace: { getLeavesOfType: vi.fn().mockReturnValue([]) },
        vault: { getMarkdownFiles: vi.fn().mockReturnValue([]) },
        metadataCache: {
          resolved: true,
          on: vi.fn((name: string, cb: (file: TFile) => void) => {
            if (name === 'changed') changed.add(cb);
            return { name, cb };
          }),
          offref: vi.fn(),
          getFileCache: vi.fn(() => ({ frontmatter: fm })),
        },
        fileManager: {
          // Writes, then Obsidian re-indexes the note.
          processFrontMatter: vi.fn(async (_file: TFile, updater: (fm: Record<string, unknown>) => void) => {
            updater(fm);
            for (const cb of changed) cb(file);
          }),
        },
      };
      const server = {
        upsertTags: vi.fn().mockResolvedValue({}),
        upsertArchiveTags: vi.fn().mockResolvedValue({}),
        deleteArchiveTags: vi.fn().mockResolvedValue({}),
      };
      const settings = () => ({ enableMobileAnnotationSync: true, syncClientId: 'my-client-id' } as any);
      const lookup = { findBySourceArchiveId: vi.fn().mockReturnValue(file), findByOriginalUrl: vi.fn().mockReturnValue([]) };
      const outbound = new ArchiveTagOutboundService(app as any, server as any, lookup as any, settings);
      outbound.start();
      outbound.primeSnapshot(file.path, ['old']); // in sync with the server

      const events = makeEvents();
      new RealtimeEventBridge(makeDeps({
        events: events as any,
        app: app as any,
        archiveLookupService: lookup as any,
        archiveTagOutboundService: outbound,
        settings,
      })).setup();
      const serverSays = (tags: string[]) => events.trigger('ws:archive_tags_updated', {
        type: 'archive_tags_updated',
        data: { archiveId: 'archive-1', tags, updatedAt: new Date().toISOString(), timestamp: Date.now() },
      });
      const userEdits = (tags: string[]) => {
        fm.archiveTags = tags;
        for (const cb of changed) cb(file);
      };
      return { fm, server, serverSays, userEdits };
    }

    it('applies a second change 2 s after the first, and a later edit pushes only itself', async () => {
      const { fm, server, serverSays, userEdits } = wire();

      await serverSays(['old', 'A']);
      await vi.advanceTimersByTimeAsync(2_000);
      await serverSays(['old']); // the agent took A off again

      expect(fm.archiveTags).toEqual(['old']);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(server.upsertArchiveTags).not.toHaveBeenCalled();

      userEdits(['old', 'B']);
      await vi.advanceTimersByTimeAsync(5_000);

      // Only B goes up: A, removed elsewhere, is not put back.
      expect(server.upsertTags).toHaveBeenCalledTimes(1);
      expect(server.upsertTags.mock.calls[0]![0].map((tag: { name: string }) => tag.name)).toEqual(['B']);
      expect(server.upsertArchiveTags).toHaveBeenCalledTimes(1);
      expect(server.deleteArchiveTags).not.toHaveBeenCalled();
    });

    it('still ignores an echo of its own push that came without a client id', async () => {
      const { fm, server, serverSays, userEdits } = wire();

      userEdits(['old', 'B']);
      await vi.advanceTimersByTimeAsync(3_000); // debounce fired, push landed
      expect(server.upsertArchiveTags).toHaveBeenCalledTimes(1);

      await serverSays(['old']); // a stale state from before the push
      expect(fm.archiveTags).toEqual(['old', 'B']);
    });
  });

  it('catches up on tags 4 s after a reconnect', async () => {
    const catchUpArchiveTags = vi.fn().mockResolvedValue(undefined);
    const scheduled: Array<[() => void, number]> = [];
    const events = makeEvents();
    new RealtimeEventBridge(makeDeps({
      events: events as any,
      catchUpArchiveTags,
      schedule: vi.fn((cb: () => void, delay: number) => { scheduled.push([cb, delay]); }) as any,
    })).setup();

    await events.trigger('ws:connected', undefined);
    expect(catchUpArchiveTags).not.toHaveBeenCalled();
    for (const [cb, delay] of scheduled) if (delay === 4000) cb();
    expect(catchUpArchiveTags).toHaveBeenCalledTimes(1);
  });
});
