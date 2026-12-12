/**
 * RealtimeEventBridge -- subscription sync reliability tests
 *
 * Tests the defense-in-depth sync behavior introduced for subscription post
 * reliability:
 *
 * 1. `ws:connected` schedules `syncSubscriptionPosts()` with ~1s delay
 * 2. `archive_added` with `source=subscription` triggers debounced sync
 * 3. `archive_added` with other source does NOT trigger sync
 * 4. Multiple `archive_added` events within debounce window produce ONE sync
 * 5. `clear()` cancels pending `archive_added` debounce timer
 * 6. `subscription_post` ACK uses injected capability on success
 * 7. ACK failure after direct save is non-fatal
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { EventRef, Events } from 'obsidian';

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
import {
  SyncQueueDrainService,
  type SyncQueueDrainItem,
  type SyncQueueListOutcome,
} from '../../../plugin/sync/SyncQueueDrainService';

// ---- Helpers ---------------------------------------------------------------

/**
 * Minimal Events implementation that supports on/offref/trigger.
 * Matches what RealtimeEventBridge requires.
 */
type TestEventListener = (...data: unknown[]) => unknown;

class TestEvents implements Events {
  private readonly listeners = new Map<string, Set<TestEventListener>>();
  private readonly refs = new Map<EventRef, { readonly name: string; readonly listener: TestEventListener }>();

  on(name: string, listener: TestEventListener): EventRef {
    const listeners = this.listeners.get(name) ?? new Set<TestEventListener>();
    listeners.add(listener);
    this.listeners.set(name, listeners);
    const ref: EventRef = {};
    this.refs.set(ref, { name, listener });
    return ref;
  }

  off(name: string, listener: TestEventListener): void {
    this.listeners.get(name)?.delete(listener);
  }

  offref(ref: EventRef): void {
    const entry = this.refs.get(ref);
    if (!entry) return;
    this.off(entry.name, entry.listener);
    this.refs.delete(ref);
  }

  async trigger(name: string, ...data: unknown[]): Promise<void> {
    const listeners = this.listeners.get(name);
    if (!listeners) return;
    for (const listener of listeners) {
      await listener(...data);
    }
  }

  tryTrigger(ref: EventRef, args: unknown[]): void {
    const listener = this.refs.get(ref)?.listener;
    if (listener) void listener(...args);
  }
}

function makeEvents(): TestEvents {
  return new TestEvents();
}

function makeApp() {
  return {
    workspace: {
      getLeavesOfType: vi.fn().mockReturnValue([]),
    },
    vault: {
      getMarkdownFiles: vi.fn().mockReturnValue([]),
    },
    fileManager: {
      processFrontMatter: vi.fn(),
    },
    metadataCache: {
      getFileCache: vi.fn(),
    },
  };
}

// ---- Minimal deps builder --------------------------------------------------

function makeDeps(overrides: Partial<RealtimeEventBridgeDeps> = {}): RealtimeEventBridgeDeps {
  return {
    events: makeEvents(),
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
    syncSubscriptionPosts: vi.fn().mockResolvedValue({ total: 0, saved: 0, failed: 0 }),
    createProfileNote: vi.fn().mockResolvedValue(undefined),
    refreshBillingUsage: vi.fn().mockResolvedValue(true),
    refreshTimelineView: vi.fn(),
    recoverLocationFrontmatterSync: vi.fn().mockResolvedValue(true),
    processPendingSyncQueue: vi.fn().mockResolvedValue(undefined),
    processSyncQueueItem: vi.fn().mockResolvedValue(false),
    ingestRemoteArchive: vi.fn().mockResolvedValue('skipped'),
    getReadableErrorMessage: vi.fn().mockReturnValue('error'),
    processingJobs: new Set(),
    notify: vi.fn(),
    schedule: vi.fn().mockImplementation((cb: () => void, delay: number) => {
      return window.setTimeout(cb, delay);
    }),
    currentCrawlWorkerJobId: { value: undefined },
    wsPostBatchCount: { value: 0 },
    wsPostBatchTimer: { value: undefined },
    ...overrides,
  };
}

// ---- Tests -----------------------------------------------------------------

describe('RealtimeEventBridge -- subscription sync reliability', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('refreshes billing usage when billing status update arrives over WebSocket', async () => {
    const events = makeEvents() as any;
    const refreshBillingUsage = vi.fn().mockResolvedValue(true);
    const deps = makeDeps({ events, refreshBillingUsage });
    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:billing_status_updated', {
      type: 'billing_status_updated',
      data: {
        reason: 'revenuecat_webhook',
        eventType: 'INITIAL_PURCHASE',
        updatedAt: '2026-04-29T00:00:00.000Z',
        timestamp: Date.UTC(2026, 3, 29),
      },
    });

    expect(refreshBillingUsage).toHaveBeenCalledOnce();
  });

  // --------------------------------------------------------------------------
  // 1. WS reconnect trigger
  // --------------------------------------------------------------------------

  it('schedules syncSubscriptionPosts on ws:connected with ~1s delay', async () => {
    const syncSubscriptionPosts = vi.fn().mockResolvedValue(undefined);
    const scheduleFn = vi.fn().mockImplementation((cb: () => void, delay: number) => {
      return window.setTimeout(cb, delay);
    });

    const events = makeEvents();
    const deps = makeDeps({
      events,
      syncSubscriptionPosts,
      schedule: scheduleFn,
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    // Trigger ws:connected
    await events.trigger('ws:connected', undefined);

    // schedule() should have been called with a ~1s delay for subscription sync
    const subscriptionSyncCall = scheduleFn.mock.calls.find(
      (call: [() => void, number]) => call[1] === 1000
    );
    expect(subscriptionSyncCall).toBeDefined();

    // syncSubscriptionPosts should NOT have been called yet (it's scheduled)
    expect(syncSubscriptionPosts).not.toHaveBeenCalled();

    // Advance timer past the 1s delay
    vi.advanceTimersByTime(1000);

    // Allow the async callback (void promise) to resolve
    await vi.runAllTimersAsync();

    // Now it should have been called with 'ws-connected' trigger
    expect(syncSubscriptionPosts).toHaveBeenCalledWith('ws-connected');
  });

  it('drains AI comment/action backlog after ws:connected', async () => {
    const drainBacklog = vi.fn().mockResolvedValue(undefined);
    const scheduleFn = vi.fn().mockImplementation((cb: () => void, delay: number) => {
      return window.setTimeout(cb, delay);
    });

    const events = makeEvents();
    const deps = makeDeps({
      events,
      schedule: scheduleFn,
      aiCommentJobProcessor: {
        drainBacklog,
        handleRequestedJob: vi.fn().mockResolvedValue(undefined),
        handleRequestedAIActionJob: vi.fn().mockResolvedValue(undefined),
        handleStatusEvent: vi.fn().mockResolvedValue(undefined),
      },
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:connected', undefined);

    const aiBacklogCall = scheduleFn.mock.calls.find(
      (call: [() => void, number]) => call[1] === 3000
    );
    expect(aiBacklogCall).toBeDefined();
    expect(drainBacklog).not.toHaveBeenCalled();

    vi.advanceTimersByTime(3000);
    await vi.runAllTimersAsync();

    expect(drainBacklog).toHaveBeenCalledOnce();
  });

  it('handles AI comment status updates when AI job execution is disabled', async () => {
    const drainBacklog = vi.fn().mockResolvedValue(undefined);
    const handleRequestedJob = vi.fn().mockResolvedValue(undefined);
    const handleRequestedAIActionJob = vi.fn().mockResolvedValue(undefined);
    const handleStatusEvent = vi.fn().mockResolvedValue(undefined);
    const scheduleFn = vi.fn().mockImplementation((cb: () => void, delay: number) => {
      return window.setTimeout(cb, delay);
    });

    const events = makeEvents();
    const deps = makeDeps({
      events,
      schedule: scheduleFn,
      canExecuteAICommentJobs: () => false,
      aiCommentJobProcessor: {
        drainBacklog,
        handleRequestedJob,
        handleRequestedAIActionJob,
        handleStatusEvent,
      },
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:ai_comment_status_updated', {
      data: {
        jobId: 'job-1',
        archiveId: 'archive-1',
        status: 'running',
        progressPercentage: 42,
        progressMessage: 'Running in Obsidian...',
      },
    });

    expect(handleStatusEvent).toHaveBeenCalledWith(expect.objectContaining({
      jobId: 'job-1',
      archiveId: 'archive-1',
      status: 'running',
      progressPercentage: 42,
      progressMessage: 'Running in Obsidian...',
    }));

    await events.trigger('ws:ai_comment_requested', {
      data: { jobId: 'job-2', targetClientId: 'my-client-id' },
    });
    await events.trigger('ws:ai_action_requested', {
      data: { jobId: 'job-3', targetClientId: 'my-client-id' },
    });
    await events.trigger('ws:connected', undefined);

    expect(handleRequestedJob).not.toHaveBeenCalled();
    expect(handleRequestedAIActionJob).not.toHaveBeenCalled();
    expect(scheduleFn.mock.calls.some((call: [() => void, number]) => call[1] === 3000)).toBe(false);

    vi.advanceTimersByTime(3000);
    await vi.runAllTimersAsync();

    expect(drainBacklog).not.toHaveBeenCalled();
  });

  it('routes AI action job IDs to action processing even from legacy comment events', async () => {
    const events = makeEvents();
    const handleRequestedJob = vi.fn().mockResolvedValue(undefined);
    const handleRequestedAIActionJob = vi.fn().mockResolvedValue(undefined);
    const deps = makeDeps({
      events,
      aiCommentJobProcessor: {
        drainBacklog: vi.fn().mockResolvedValue(undefined),
        handleRequestedJob,
        handleRequestedAIActionJob,
        handleStatusEvent: vi.fn().mockResolvedValue(undefined),
      },
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:ai_comment_requested', {
      data: { jobId: 'aiaj_comment-summary', targetClientId: 'my-client-id' },
    });
    await events.trigger('ws:ai_action_requested', {
      data: { jobId: 'aicj_legacy-comment', targetClientId: 'my-client-id' },
    });

    expect(handleRequestedAIActionJob).toHaveBeenCalledWith('aiaj_comment-summary', 'my-client-id');
    expect(handleRequestedJob).toHaveBeenCalledWith('aicj_legacy-comment', 'my-client-id');
  });

  it('refreshes the timeline when an AI comment update arrives over WebSocket', async () => {
    const events = makeEvents();
    const refreshTimelineView = vi.fn();
    const deps = makeDeps({
      events,
      refreshTimelineView,
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:ai_comment_updated', {
      data: {
        jobId: 'job-server-summary',
        archiveId: 'archive-1',
        targetClientId: 'server-ai',
        updatedAt: '2026-05-24T10:00:00.000Z',
      },
    });

    await vi.waitFor(() => expect(refreshTimelineView).toHaveBeenCalledTimes(1));
  });

  it('pulls an AI comment another executor finished into the note, but not one it wrote itself', async () => {
    const events = makeEvents();
    const resyncArchive = vi.fn().mockResolvedValue(undefined);
    const handleStatusEvent = vi.fn().mockResolvedValue(undefined);
    const bridge = new RealtimeEventBridge(makeDeps({
      events,
      annotationSyncService: { resyncArchive } as any,
      aiCommentJobProcessor: { handleRequestedJob: vi.fn(), handleStatusEvent } as any,
    }));
    bridge.setup();

    await events.trigger('ws:ai_comment_updated', {
      data: { jobId: 'aiaj_apple', archiveId: 'archive-1', targetClientId: 'cli-executor', updatedAt: '2026-09-27T00:00:00.000Z' },
    });
    await events.trigger('ws:ai_comment_updated', {
      data: { jobId: 'aiaj_own', archiveId: 'archive-2', targetClientId: 'my-client-id' },
    });

    expect(resyncArchive).toHaveBeenCalledTimes(1);
    expect(resyncArchive).toHaveBeenCalledWith('archive-1');
    // The result routes send no terminal status: this event settles the job banner.
    expect(handleStatusEvent).toHaveBeenCalledWith({
      jobId: 'aiaj_apple',
      archiveId: 'archive-1',
      status: 'completed',
      updatedAt: '2026-09-27T00:00:00.000Z',
    });
  });

  it('refreshes the timeline only after another executor\'s comment is in the note', async () => {
    const events = makeEvents();
    const refreshTimelineView = vi.fn();
    let finishResync: () => void = () => {};
    const resyncArchive = vi.fn(() => new Promise<void>((resolve) => { finishResync = resolve; }));
    const bridge = new RealtimeEventBridge(makeDeps({
      events,
      refreshTimelineView,
      annotationSyncService: { resyncArchive } as any,
    }));
    bridge.setup();

    await events.trigger('ws:ai_comment_updated', {
      data: { jobId: 'aiaj_apple', archiveId: 'archive-1', targetClientId: 'cli-executor' },
    });
    expect(resyncArchive).toHaveBeenCalledWith('archive-1');
    expect(refreshTimelineView).not.toHaveBeenCalled();

    finishResync();
    await vi.waitFor(() => expect(refreshTimelineView).toHaveBeenCalledTimes(1));
  });

  it('refreshes the timeline right away for a comment this vault wrote itself', async () => {
    const events = makeEvents();
    const refreshTimelineView = vi.fn();
    const resyncArchive = vi.fn();
    const bridge = new RealtimeEventBridge(makeDeps({
      events,
      refreshTimelineView,
      annotationSyncService: { resyncArchive } as any,
    }));
    bridge.setup();

    await events.trigger('ws:ai_comment_updated', {
      data: { jobId: 'aiaj_own', archiveId: 'archive-2', targetClientId: 'my-client-id' },
    });

    expect(resyncArchive).not.toHaveBeenCalled();
    expect(refreshTimelineView).toHaveBeenCalledTimes(1);
  });

  it('leaves the note alone when Mobile Annotation Sync is off', async () => {
    const events = makeEvents();
    const resyncArchive = vi.fn().mockResolvedValue(undefined);
    const bridge = new RealtimeEventBridge(makeDeps({
      events,
      annotationSyncService: { resyncArchive } as any,
      settings: () => ({ enableMobileAnnotationSync: false, syncClientId: 'my-client-id' } as any),
    }));
    bridge.setup();

    await events.trigger('ws:ai_comment_updated', {
      data: { jobId: 'aiaj_apple', archiveId: 'archive-1', targetClientId: 'cli-executor' },
    });

    expect(resyncArchive).not.toHaveBeenCalled();
  });

  it('hands a media-marks-only action_updated to the annotation sync', async () => {
    const events = makeEvents();
    const handleActionUpdated = vi.fn().mockResolvedValue(undefined);
    const bridge = new RealtimeEventBridge(makeDeps({
      events,
      annotationSyncService: { handleActionUpdated } as any,
    }));
    bridge.setup();

    const data = { archiveId: 'archive-1', changes: { hasMediaMarksUpdate: true }, updatedAt: '', timestamp: 0 };
    await events.trigger('ws:action_updated', { type: 'action_updated', data });
    await vi.waitFor(() => expect(handleActionUpdated).toHaveBeenCalledWith(data));
  });

  it('handles transcription status updates when transcription execution is disabled', async () => {
    const drainBacklog = vi.fn().mockResolvedValue(undefined);
    const handleRequestedJob = vi.fn().mockResolvedValue(undefined);
    const handleStatusEvent = vi.fn().mockResolvedValue(undefined);
    const handleCancelledEvent = vi.fn().mockResolvedValue(undefined);
    const handleUpdatedEvent = vi.fn().mockResolvedValue(undefined);
    const scheduleFn = vi.fn().mockImplementation((cb: () => void, delay: number) => {
      return window.setTimeout(cb, delay);
    });

    const events = makeEvents();
    const deps = makeDeps({
      events,
      schedule: scheduleFn,
      canExecuteAICommentJobs: () => false,
      canExecuteTranscriptionJobs: () => false,
      transcriptionJobProcessor: {
        drainBacklog,
        handleRequestedJob,
        handleStatusEvent,
        handleCancelledEvent,
        handleUpdatedEvent,
      },
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:transcription_status_updated', {
      data: {
        jobId: 'trj-1',
        archiveId: 'archive-1',
        targetClientId: 'desktop-client',
        status: 'running',
        uiStatus: 'running',
        progressPercentage: 44,
        progressCode: 'running',
      },
    });

    expect(handleStatusEvent).toHaveBeenCalledWith(expect.objectContaining({
      jobId: 'trj-1',
      archiveId: 'archive-1',
      targetClientId: 'desktop-client',
      status: 'running',
      uiStatus: 'running',
      progressPercentage: 44,
      progressCode: 'running',
    }));

    await events.trigger('ws:transcription_requested', {
      data: { jobId: 'trj-2', targetClientId: 'my-client-id' },
    });
    await events.trigger('ws:transcription_updated', {
      data: { jobId: 'trj-1', archiveId: 'archive-1', transcriptResultId: 'result-1' },
    });
    await events.trigger('ws:connected', undefined);

    expect(handleRequestedJob).not.toHaveBeenCalled();
    expect(handleUpdatedEvent).toHaveBeenCalledWith(expect.objectContaining({
      jobId: 'trj-1',
      archiveId: 'archive-1',
      transcriptResultId: 'result-1',
    }));
    expect(scheduleFn.mock.calls.some((call: [() => void, number]) => call[1] === 2500)).toBe(false);

    vi.advanceTimersByTime(2500);
    await vi.runAllTimersAsync();

    expect(drainBacklog).not.toHaveBeenCalled();
  });

  // --------------------------------------------------------------------------
  // 2. archive_added with source=subscription triggers sync
  // --------------------------------------------------------------------------

  it('triggers debounced syncSubscriptionPosts on archive_added with source=subscription', async () => {
    const syncSubscriptionPosts = vi.fn().mockResolvedValue({ total: 1, saved: 1, failed: 0 });
    const ingestRemoteArchive = vi.fn().mockResolvedValue('created');

    const events = makeEvents();
    const deps = makeDeps({
      events,
      syncSubscriptionPosts,
      ingestRemoteArchive,
      schedule: vi.fn().mockImplementation((cb: () => void, delay: number) => {
        return window.setTimeout(cb, delay);
      }),
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    // Trigger archive_added with source=subscription
    await events.trigger('ws:archive_added', {
      type: 'archive_added',
      data: {
        archiveId: 'archive-1',
        source: 'subscription',
        subscriptionId: 'sub-1',
      },
    });

    // Not called yet (debounced)
    expect(syncSubscriptionPosts).not.toHaveBeenCalled();

    // Advance past the 2s debounce window
    vi.advanceTimersByTime(2000);
    await vi.runAllTimersAsync();

    // Now it should fire with 'archive-added' trigger
    expect(syncSubscriptionPosts).toHaveBeenCalledWith('archive-added');
    expect(ingestRemoteArchive).not.toHaveBeenCalled();
  });

  it('falls back to direct archive ingest when archive_added pending sync finds no posts', async () => {
    const syncSubscriptionPosts = vi.fn().mockResolvedValue({ total: 0, saved: 0, failed: 0 });
    const ingestRemoteArchive = vi.fn().mockResolvedValue('created');

    const events = makeEvents();
    const deps = makeDeps({
      events,
      syncSubscriptionPosts,
      ingestRemoteArchive,
      schedule: vi.fn().mockImplementation((cb: () => void, delay: number) => {
        return window.setTimeout(cb, delay);
      }),
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:archive_added', {
      type: 'archive_added',
      data: {
        archiveId: 'archive-kidsnote-1',
        platform: 'kidsnote',
        source: 'subscription',
        subscriptionId: 'sub-kidsnote-1',
      },
    });

    vi.advanceTimersByTime(2000);
    await vi.runAllTimersAsync();

    expect(syncSubscriptionPosts).toHaveBeenCalledWith('archive-added');
    expect(ingestRemoteArchive).toHaveBeenCalledWith('archive-kidsnote-1', 'archive_complete');
  });

  // --------------------------------------------------------------------------
  // 3. archive_added with other source does NOT trigger sync
  // --------------------------------------------------------------------------

  it('does NOT trigger sync on archive_added with non-subscription source', async () => {
    const syncSubscriptionPosts = vi.fn().mockResolvedValue(undefined);

    const events = makeEvents();
    const deps = makeDeps({
      events,
      syncSubscriptionPosts,
      schedule: vi.fn().mockImplementation((cb: () => void, delay: number) => {
        return window.setTimeout(cb, delay);
      }),
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    // Trigger archive_added with a non-subscription source
    await events.trigger('ws:archive_added', {
      type: 'archive_added',
      data: {
        archiveId: 'archive-1',
        source: 'manual',
      },
    });

    // Advance well past any possible debounce
    vi.advanceTimersByTime(5000);
    await vi.runAllTimersAsync();

    // Should never be called for non-subscription sources
    expect(syncSubscriptionPosts).not.toHaveBeenCalledWith('archive-added');
  });

  it('reconciles an explicitly created provider archive without entering subscription sync', async () => {
    // Given a provider-backed archive_added event and an existing vault note.
    const syncSubscriptionPosts = vi.fn().mockResolvedValue(undefined);
    const reconcileArchiveIds = vi.fn().mockResolvedValue(undefined);
    const refreshTimelineView = vi.fn();
    const events = makeEvents();
    const deps = makeDeps({
      events,
      syncSubscriptionPosts,
      refreshTimelineView,
      locationFrontmatterSyncService: { reconcileArchiveIds },
    });
    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    // When the provisional provider archive is created or explicitly revived.
    await events.trigger('ws:archive_added', {
      type: 'archive_added',
      data: { archiveId: 'place-target', source: 'provider_search' },
    });
    await Promise.resolve();

    // Then the exact provider target is reconciled and subscription KV is untouched.
    expect(reconcileArchiveIds).toHaveBeenCalledWith(['place-target']);
    expect(refreshTimelineView).toHaveBeenCalledOnce();
    expect(syncSubscriptionPosts).not.toHaveBeenCalled();
  });

  it('does NOT trigger sync on archive_added with no source field', async () => {
    const syncSubscriptionPosts = vi.fn().mockResolvedValue(undefined);

    const events = makeEvents();
    const deps = makeDeps({
      events,
      syncSubscriptionPosts,
      schedule: vi.fn().mockImplementation((cb: () => void, delay: number) => {
        return window.setTimeout(cb, delay);
      }),
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    // Trigger archive_added with no data.source
    await events.trigger('ws:archive_added', {
      type: 'archive_added',
      data: { archiveId: 'archive-1' },
    });

    vi.advanceTimersByTime(5000);
    await vi.runAllTimersAsync();

    expect(syncSubscriptionPosts).not.toHaveBeenCalledWith('archive-added');
  });

  // --------------------------------------------------------------------------
  // 4. Debounce: multiple archive_added events produce ONE sync call
  // --------------------------------------------------------------------------

  it('debounces multiple archive_added events into a single sync call', async () => {
    const syncSubscriptionPosts = vi.fn().mockResolvedValue(undefined);

    const events = makeEvents();
    const deps = makeDeps({
      events,
      syncSubscriptionPosts,
      schedule: vi.fn().mockImplementation((cb: () => void, delay: number) => {
        return window.setTimeout(cb, delay);
      }),
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    // Fire 5 archive_added events in rapid succession (500ms apart)
    for (let i = 0; i < 5; i++) {
      await events.trigger('ws:archive_added', {
        type: 'archive_added',
        data: {
          archiveId: `archive-${i}`,
          source: 'subscription',
          subscriptionId: `sub-${i}`,
        },
      });
      vi.advanceTimersByTime(500);
    }

    // Advance past the debounce window from the last event
    vi.advanceTimersByTime(2000);
    await vi.runAllTimersAsync();

    // Only ONE sync call should fire (debounced)
    const archiveAddedCalls = syncSubscriptionPosts.mock.calls.filter(
      (call: [string?]) => call[0] === 'archive-added'
    );
    expect(archiveAddedCalls.length).toBe(1);
  });

  // --------------------------------------------------------------------------
  // 5. clear() cancels archive_added debounce timer
  // --------------------------------------------------------------------------

  it('clear() cancels pending archive_added debounce timer', async () => {
    const syncSubscriptionPosts = vi.fn().mockResolvedValue(undefined);

    const events = makeEvents();
    const deps = makeDeps({
      events,
      syncSubscriptionPosts,
      schedule: vi.fn().mockImplementation((cb: () => void, delay: number) => {
        return window.setTimeout(cb, delay);
      }),
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    // Trigger archive_added to start a debounce timer
    await events.trigger('ws:archive_added', {
      type: 'archive_added',
      data: {
        archiveId: 'archive-1',
        source: 'subscription',
      },
    });

    // Call clear() before debounce fires
    bridge.clear();

    // Advance past the debounce window
    vi.advanceTimersByTime(5000);
    await vi.runAllTimersAsync();

    // Sync should NOT have been triggered (timer was cancelled)
    expect(syncSubscriptionPosts).not.toHaveBeenCalledWith('archive-added');
  });

  // --------------------------------------------------------------------------
  // 6. subscription_post ACK uses injected capability
  // --------------------------------------------------------------------------

  it('calls acknowledgePendingPosts after successful subscription_post save', async () => {
    const acknowledgePendingPosts = vi.fn().mockResolvedValue(undefined);
    const saveSubscriptionPost = vi.fn().mockResolvedValue(true); // save succeeds

    const events = makeEvents();
    const deps = makeDeps({
      events,
      acknowledgePendingPosts,
      saveSubscriptionPost,
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:subscription_post', {
      post: {
        platform: 'x',
        id: 'post-1',
        content: { text: 'hello' },
        author: { name: 'test' },
        media: [],
        metadata: {},
      },
      destinationFolder: 'Social Archives/X',
      pendingPostId: 'pending-abc',
      subscriptionId: 'sub-1',
      subscriptionName: 'Test Sub',
    });

    // ACK should have been called with the pendingPostId
    expect(acknowledgePendingPosts).toHaveBeenCalledWith(['pending-abc']);
  });

  it('does NOT call acknowledgePendingPosts when save returns false', async () => {
    const acknowledgePendingPosts = vi.fn().mockResolvedValue(undefined);
    const saveSubscriptionPost = vi.fn().mockResolvedValue(false); // save fails

    const events = makeEvents();
    const deps = makeDeps({
      events,
      acknowledgePendingPosts,
      saveSubscriptionPost,
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:subscription_post', {
      post: {
        platform: 'x',
        id: 'post-1',
        content: { text: 'hello' },
        author: { name: 'test' },
        media: [],
        metadata: {},
      },
      destinationFolder: 'Social Archives/X',
      pendingPostId: 'pending-abc',
      subscriptionId: 'sub-1',
    });

    expect(acknowledgePendingPosts).not.toHaveBeenCalled();
  });

  // --------------------------------------------------------------------------
  // 7. ACK failure after direct save is non-fatal
  // --------------------------------------------------------------------------

  it('ACK failure after successful save does not throw or break the handler', async () => {
    const acknowledgePendingPosts = vi.fn().mockRejectedValue(new Error('ACK failed'));
    const saveSubscriptionPost = vi.fn().mockResolvedValue(true);
    const syncSubscriptionPosts = vi.fn().mockResolvedValue(undefined);

    const events = makeEvents();
    const deps = makeDeps({
      events,
      acknowledgePendingPosts,
      saveSubscriptionPost,
      syncSubscriptionPosts,
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    // This should NOT throw even though ACK fails
    await expect(
      events.trigger('ws:subscription_post', {
        post: {
          platform: 'x',
          id: 'post-1',
          content: { text: 'hello' },
          author: { name: 'test' },
          media: [],
          metadata: {},
        },
        destinationFolder: 'Social Archives/X',
        pendingPostId: 'pending-abc',
        subscriptionId: 'sub-1',
      })
    ).resolves.not.toThrow();

    // Save was called and succeeded
    expect(saveSubscriptionPost).toHaveBeenCalled();

    // ACK was attempted
    expect(acknowledgePendingPosts).toHaveBeenCalledWith(['pending-abc']);

    // The handler should not have fallen through to the fallback sync
    // (the catch around ACK is non-critical, so the save is still considered successful)
    expect(syncSubscriptionPosts).not.toHaveBeenCalledWith('subscription-post-fallback');
  });

  it('saves Threads profile discovery posts from profile_crawl_complete', async () => {
    const saveSubscriptionPost = vi.fn().mockResolvedValue(true);
    const crawlJobTracker = {
      getJobByWorkerJobId: vi.fn(),
      failJob: vi.fn(),
      getJob: vi.fn(),
      getInternalJobIdByWorkerJobId: vi.fn(),
      getAllJobs: vi.fn().mockReturnValue([]),
      startJob: vi.fn(),
      completeJob: vi.fn(),
      incrementProgressByWorkerJobId: vi.fn(),
    };

    const events = makeEvents();
    const deps = makeDeps({
      events,
      saveSubscriptionPost,
      crawlJobTracker: crawlJobTracker as any,
      settings: () => ({ enableMobileAnnotationSync: true, syncClientId: 'my-client-id', archivePath: 'Threads Archive' } as any),
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:profile_crawl_complete', {
      type: 'profile_crawl_complete',
      jobId: 'threads_crawl_123',
      handle: 'fine.irean',
      platform: 'threads',
      stats: {
        processedCount: 1,
        totalPosts: 1,
        skippedDuplicates: 0,
        allDuplicates: false,
      },
      posts: [
        {
          platform: 'threads',
          id: 'threads-post-1',
          url: 'https://www.threads.net/@fine.irean/post/1',
          content: { text: 'hello from threads' },
          author: { name: 'fine.irean', username: 'fine.irean' },
          media: [],
          metadata: {},
        },
      ],
      isThreadsOfficialApi: true,
    });

    expect(crawlJobTracker.startJob).toHaveBeenCalledWith(
      {
        jobId: 'threads_crawl_123',
        handle: 'fine.irean',
        platform: 'threads',
        estimatedPosts: 1,
      },
      'threads_crawl_123',
    );
    expect(crawlJobTracker.completeJob).toHaveBeenCalledWith('threads_crawl_123', 1);
    expect(saveSubscriptionPost).toHaveBeenCalledWith(expect.objectContaining({
      subscriptionId: 'threads_crawl_123',
      subscriptionName: 'Profile Crawl: @fine.irean',
      destinationFolder: 'Threads Archive',
      post: expect.objectContaining({
        platform: 'threads',
        id: 'threads-post-1',
      }),
    }));
  });

  // --------------------------------------------------------------------------
  // Additional edge case: ws:connected also triggers processPendingSyncQueue
  // --------------------------------------------------------------------------

  it('ws:connected schedules processPendingSyncQueue when syncClientId is set', async () => {
    const processPendingSyncQueue = vi.fn().mockResolvedValue(undefined);
    const scheduleFn = vi.fn().mockImplementation((cb: () => void, delay: number) => {
      return window.setTimeout(cb, delay);
    });

    const events = makeEvents();
    const deps = makeDeps({
      events,
      processPendingSyncQueue,
      schedule: scheduleFn,
      settings: () => ({ enableMobileAnnotationSync: true, syncClientId: 'client-1' } as any),
    });

    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:connected', undefined);

    // Should have scheduled a 2s delayed call for processPendingSyncQueue
    const syncQueueCall = scheduleFn.mock.calls.find(
      (call: [() => void, number]) => call[1] === 2000
    );
    expect(syncQueueCall).toBeDefined();
  });

  // --------------------------------------------------------------------------
  // WS + poll share ONE single-flight drain processor / idempotency store
  // --------------------------------------------------------------------------

  it('routes ws:connected and a concurrent poll through one single-flight drain (no double-processing)', async () => {
    // The shared processor is a real SyncQueueDrainService. Both the bridge's
    // ws:connected path and an explicit poll invoke the SAME drainOnce, so a
    // race must collapse to a single in-flight processor and ACK each item once.
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => { releaseGate = resolve; });
    let active = 0;
    let maxActive = 0;
    const processed: string[] = [];
    let remaining = ['q1', 'q2', 'q3'];

    const drain = new SyncQueueDrainService({
      listPage: async ({ cursor }): Promise<SyncQueueListOutcome> => {
        const start = cursor === null ? 0 : Number(cursor);
        const items: SyncQueueDrainItem[] = remaining
          .slice(start)
          .map((queueId) => ({ queueId, archiveId: `a-${queueId}`, clientId: 'client-1', versionToken: `v-${queueId}` }));
        return { kind: 'page', items, nextCursor: null, hasMore: false };
      },
      processItem: async (item) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await gate;
        remaining = remaining.filter((id) => id !== item.queueId);
        processed.push(item.queueId);
        active -= 1;
        return 'saved';
      },
      scheduleContinuation: () => undefined,
      limits: { pageLimit: 10 },
    });
    const processPendingSyncQueue = () => drain.drainOnce().then(() => undefined);

    const events = makeEvents();
    const deps = makeDeps({
      events,
      processPendingSyncQueue,
      schedule: vi.fn().mockImplementation((cb: () => void, delay: number) => window.setTimeout(cb, delay)),
      settings: () => ({ enableMobileAnnotationSync: true, syncClientId: 'client-1' } as any),
    });
    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    // Poll starts first and blocks inside processItem on the gate.
    const poll = processPendingSyncQueue();
    await Promise.resolve();

    // WS reconnect fires its scheduled drain WHILE the poll is still in flight.
    await events.trigger('ws:connected', undefined);
    await vi.advanceTimersByTimeAsync(2000);

    // The ws-triggered drain saw inFlight and became a no-op — never a 2nd processor.
    expect(maxActive).toBe(1);

    releaseGate();
    await poll;
    await vi.runAllTimersAsync();

    // Each item processed exactly once by the single shared processor.
    expect(processed.sort()).toEqual(['q1', 'q2', 'q3']);
  });
});

describe('RealtimeEventBridge -- bulk location convergence', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('retries failed IDs together with IDs received while the cleared batch is in flight', async () => {
    let finishFirstReconcile: ((result: { failedArchiveIds: readonly string[] }) => void) | undefined;
    const firstReconcile = new Promise<{ failedArchiveIds: readonly string[] }>((resolve) => {
      finishFirstReconcile = resolve;
    });
    const reconcileArchiveIds = vi.fn()
      .mockReturnValueOnce(firstReconcile)
      .mockResolvedValueOnce({ failedArchiveIds: [] });
    const events = makeEvents();
    const deps = makeDeps({
      events,
      locationFrontmatterSyncService: { reconcileArchiveIds },
      random: () => 0.5,
    });
    const bridge = new RealtimeEventBridge(deps);
    const initialIds = Array.from({ length: 65 }, (_, index) => `archive-${index}`);
    bridge.setup();

    await events.trigger('ws:archives_bulk_updated', {
      type: 'archives_bulk_updated',
      data: { archiveIds: initialIds, sourceClientId: 'remote-client' },
    });
    await vi.advanceTimersByTimeAsync(2000);
    await events.trigger('ws:archives_bulk_updated', {
      type: 'archives_bulk_updated',
      data: { archiveIds: ['archive-new'], sourceClientId: 'remote-client' },
    });
    finishFirstReconcile?.({ failedArchiveIds: ['archive-31'] });
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(2000);

    expect(reconcileArchiveIds).toHaveBeenNthCalledWith(1, initialIds);
    expect(reconcileArchiveIds).toHaveBeenNthCalledWith(2, ['archive-new', 'archive-31']);
    expect(deps.refreshTimelineView).toHaveBeenCalledTimes(2);
  });

  it('requeues the entire cleared batch when the reconcile operation rejects', async () => {
    const reconcileArchiveIds = vi.fn()
      .mockRejectedValueOnce(new Error('temporary outage'))
      .mockResolvedValueOnce({ failedArchiveIds: [] });
    const events = makeEvents();
    const deps = makeDeps({
      events,
      locationFrontmatterSyncService: { reconcileArchiveIds },
      random: () => 0.5,
    });
    const bridge = new RealtimeEventBridge(deps);
    const archiveIds = ['archive-1', 'archive-2'];
    bridge.setup();

    await events.trigger('ws:archives_bulk_updated', {
      type: 'archives_bulk_updated',
      data: { archiveIds, sourceClientId: 'remote-client' },
    });
    await vi.advanceTimersByTimeAsync(4000);

    expect(reconcileArchiveIds).toHaveBeenNthCalledWith(1, archiveIds);
    expect(reconcileArchiveIds).toHaveBeenNthCalledWith(2, archiveIds);
  });

  it('stops direct retries after three attempts and hands exact IDs to library recovery', async () => {
    const reconcileArchiveIds = vi.fn().mockResolvedValue({
      failedArchiveIds: ['archive-persistent'],
    });
    const recoverLocationFrontmatterSync = vi.fn().mockResolvedValue(true);
    const schedule = vi.fn().mockImplementation((callback: () => void, delay: number) =>
      window.setTimeout(callback, delay));
    const events = makeEvents();
    const deps = makeDeps({
      events,
      locationFrontmatterSyncService: { reconcileArchiveIds },
      recoverLocationFrontmatterSync,
      random: () => 0.5,
      schedule,
    });
    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:archives_bulk_updated', {
      type: 'archives_bulk_updated',
      data: { archiveIds: ['archive-persistent'], sourceClientId: 'remote-client' },
    });
    await vi.advanceTimersByTimeAsync(8000);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(reconcileArchiveIds).toHaveBeenCalledTimes(3);
    expect(schedule.mock.calls.map(([, delay]) => delay)).toEqual([2000, 2000, 4000]);
    expect(recoverLocationFrontmatterSync).toHaveBeenCalledOnce();
    expect(recoverLocationFrontmatterSync).toHaveBeenCalledWith(['archive-persistent']);
  });

  it('retains terminal IDs when recovery rejects and retries the handoff on reconnect', async () => {
    const reconcileArchiveIds = vi.fn().mockResolvedValue({
      failedArchiveIds: ['archive-recovery'],
    });
    const recoverLocationFrontmatterSync = vi.fn()
      .mockRejectedValueOnce(new Error('library sync unavailable'))
      .mockResolvedValueOnce(true);
    const events = makeEvents();
    const deps = makeDeps({
      events,
      locationFrontmatterSyncService: { reconcileArchiveIds },
      recoverLocationFrontmatterSync,
      random: () => 0.5,
    });
    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:archives_bulk_updated', {
      type: 'archives_bulk_updated',
      data: { archiveIds: ['archive-recovery'], sourceClientId: 'remote-client' },
    });
    await vi.advanceTimersByTimeAsync(8000);
    await Promise.resolve();
    await events.trigger('ws:connected');
    await Promise.resolve();

    expect(recoverLocationFrontmatterSync).toHaveBeenCalledTimes(2);
    expect(recoverLocationFrontmatterSync).toHaveBeenLastCalledWith(['archive-recovery']);
  });

  it('keeps a slow reconcile single-flight and drains later arrivals after it settles', async () => {
    let finishFirstReconcile: ((result: { failedArchiveIds: readonly string[] }) => void) | undefined;
    const firstReconcile = new Promise<{ failedArchiveIds: readonly string[] }>((resolve) => {
      finishFirstReconcile = resolve;
    });
    const reconcileArchiveIds = vi.fn()
      .mockReturnValueOnce(firstReconcile)
      .mockResolvedValueOnce({ failedArchiveIds: [] });
    const events = makeEvents();
    const deps = makeDeps({
      events,
      locationFrontmatterSyncService: { reconcileArchiveIds },
    });
    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:archives_bulk_updated', {
      type: 'archives_bulk_updated',
      data: { archiveIds: ['archive-slow'], sourceClientId: 'remote-client' },
    });
    await vi.advanceTimersByTimeAsync(2000);
    await events.trigger('ws:archives_bulk_updated', {
      type: 'archives_bulk_updated',
      data: { archiveIds: ['archive-later'], sourceClientId: 'remote-client' },
    });
    await vi.advanceTimersByTimeAsync(60_000);

    expect(reconcileArchiveIds).toHaveBeenCalledTimes(1);
    finishFirstReconcile?.({ failedArchiveIds: [] });
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(2000);

    expect(reconcileArchiveIds).toHaveBeenNthCalledWith(2, ['archive-later']);
  });

  it('does not requeue or recover a stale in-flight result after clear changes generation', async () => {
    let finishReconcile: ((result: { failedArchiveIds: readonly string[] }) => void) | undefined;
    const reconcile = new Promise<{ failedArchiveIds: readonly string[] }>((resolve) => {
      finishReconcile = resolve;
    });
    const reconcileArchiveIds = vi.fn().mockReturnValue(reconcile);
    const recoverLocationFrontmatterSync = vi.fn().mockResolvedValue(true);
    const events = makeEvents();
    const deps = makeDeps({
      events,
      locationFrontmatterSyncService: { reconcileArchiveIds },
      recoverLocationFrontmatterSync,
    });
    const bridge = new RealtimeEventBridge(deps);
    bridge.setup();

    await events.trigger('ws:archives_bulk_updated', {
      type: 'archives_bulk_updated',
      data: { archiveIds: ['archive-stale'], sourceClientId: 'remote-client' },
    });
    await vi.advanceTimersByTimeAsync(2000);
    bridge.clear();
    finishReconcile?.({ failedArchiveIds: ['archive-stale'] });
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(reconcileArchiveIds).toHaveBeenCalledOnce();
    expect(recoverLocationFrontmatterSync).not.toHaveBeenCalled();
    expect(deps.refreshTimelineView).not.toHaveBeenCalled();
  });
});

/**
 * The product upsert/clear endpoints broadcast through the same notifier as
 * place confirms, so a price enriched on another device rides this batch. These
 * pin the fan-out, which is the part most likely to be dropped by a later edit
 * to the location reconcile path.
 */
describe('RealtimeEventBridge -- bulk commerce convergence', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs the product reconciler over the same batch as the location one', async () => {
    const locationReconcile = vi.fn().mockResolvedValue({ failedArchiveIds: [] });
    const productReconcile = vi.fn().mockResolvedValue({ failedArchiveIds: [] });
    const events = makeEvents();
    const deps = makeDeps({
      events,
      locationFrontmatterSyncService: { reconcileArchiveIds: locationReconcile },
      productFrontmatterSyncService: { reconcileArchiveIds: productReconcile },
      random: () => 0.5,
    });
    new RealtimeEventBridge(deps).setup();

    await events.trigger('ws:archives_bulk_updated', {
      type: 'archives_bulk_updated',
      data: { archiveIds: ['archive-1'], sourceClientId: 'mobile-client' },
    });
    await vi.advanceTimersByTimeAsync(2000);

    expect(locationReconcile).toHaveBeenCalledWith(['archive-1']);
    expect(productReconcile).toHaveBeenCalledWith(['archive-1']);
  });

  it('retries an archive the product reconciler failed on', async () => {
    const locationReconcile = vi.fn().mockResolvedValue({ failedArchiveIds: [] });
    const productReconcile = vi.fn()
      .mockResolvedValueOnce({ failedArchiveIds: ['archive-1'] })
      .mockResolvedValueOnce({ failedArchiveIds: [] });
    const events = makeEvents();
    const deps = makeDeps({
      events,
      locationFrontmatterSyncService: { reconcileArchiveIds: locationReconcile },
      productFrontmatterSyncService: { reconcileArchiveIds: productReconcile },
      random: () => 0.5,
    });
    new RealtimeEventBridge(deps).setup();

    await events.trigger('ws:archives_bulk_updated', {
      type: 'archives_bulk_updated',
      data: { archiveIds: ['archive-1'], sourceClientId: 'mobile-client' },
    });
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(60000);

    expect(productReconcile).toHaveBeenCalledTimes(2);
  });

  it('still reconciles commerce when no location service is wired', async () => {
    const productReconcile = vi.fn().mockResolvedValue({ failedArchiveIds: [] });
    const events = makeEvents();
    const deps = makeDeps({
      events,
      locationFrontmatterSyncService: undefined,
      productFrontmatterSyncService: { reconcileArchiveIds: productReconcile },
      random: () => 0.5,
    });
    new RealtimeEventBridge(deps).setup();

    await events.trigger('ws:archives_bulk_updated', {
      type: 'archives_bulk_updated',
      data: { archiveIds: ['archive-1'], sourceClientId: 'mobile-client' },
    });
    await vi.advanceTimersByTimeAsync(2000);

    expect(productReconcile).toHaveBeenCalledWith(['archive-1']);
  });

  it('skips commerce reconcile on bulk note batches, same as location', async () => {
    // Those batches carry 100-200 ids and never change a product; fanning out
    // per-archive GETs for them is what the flag exists to prevent.
    const productReconcile = vi.fn().mockResolvedValue({ failedArchiveIds: [] });
    const events = makeEvents();
    const deps = makeDeps({
      events,
      productFrontmatterSyncService: { reconcileArchiveIds: productReconcile },
      random: () => 0.5,
    });
    new RealtimeEventBridge(deps).setup();

    await events.trigger('ws:archives_bulk_updated', {
      type: 'archives_bulk_updated',
      data: {
        archiveIds: ['archive-1'],
        sourceClientId: 'mobile-client',
        hasAnnotationUpdate: true,
      },
    });
    await vi.advanceTimersByTimeAsync(2000);

    expect(productReconcile).not.toHaveBeenCalled();
  });
});
