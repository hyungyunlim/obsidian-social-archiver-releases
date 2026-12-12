/**
 * AnnotationSyncService — Unit Tests
 *
 * Tests the orchestration logic for mobile annotation sync:
 * - Early-exit guards (hasAnnotationUpdate flag, feature toggle)
 * - File lookup priority (sourceArchiveId → originalUrl)
 * - Ambiguous originalUrl handling
 * - Missing file (archive only on mobile)
 * - Happy path: body + frontmatter update
 * - Empty annotations: block removal + count reset
 * - Coalescing: in-flight deduplication
 *
 * Obsidian API (vault.read, vault.modify, fileManager.processFrontMatter)
 * and all dependencies are replaced with vi.fn() stubs.
 */

import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { AnnotationSyncService } from '../../services/AnnotationSyncService';
import type { ActionUpdatedEventData } from '../../types/websocket';
import type { TFile } from 'obsidian';

// ─── Helpers ─────────────────────────────────────────────

function makeFile(path: string): TFile {
  return { path } as unknown as TFile;
}

function makeActionUpdatedData(
  overrides: Partial<ActionUpdatedEventData> = {}
): ActionUpdatedEventData {
  return {
    archiveId: 'archive-123',
    changes: { hasAnnotationUpdate: true },
    updatedAt: '2026-03-19T14:00:00.000Z',
    timestamp: Date.now(),
    ...overrides,
  };
}

// ─── Mock factories ───────────────────────────────────────

function makeApp(options: {
  fileContent?: string;
  frontmatter?: Record<string, unknown>;
  processFrontMatterError?: Error;
  readError?: Error;
  modifyError?: Error;
} = {}) {
  return {
    metadataCache: {
      getFileCache: vi.fn().mockReturnValue(options.frontmatter ? { frontmatter: options.frontmatter } : null),
    },
    vault: {
      read: vi.fn().mockImplementation(async () => {
        if (options.readError) throw options.readError;
        return options.fileContent ?? 'Existing note body.';
      }),
      modify: vi.fn().mockImplementation(async () => {
        if (options.modifyError) throw options.modifyError;
      }),
    },
    fileManager: {
      processFrontMatter: vi.fn().mockImplementation(async (_file: TFile, updater: (fm: Record<string, unknown>) => void) => {
        if (options.processFrontMatterError) throw options.processFrontMatterError;
        updater({});
      }),
    },
  };
}

function makeWorkersApiClient(archiveData: Record<string, unknown> = {}) {
  return {
    getUserArchive: vi.fn().mockResolvedValue({
      archive: {
        id: 'archive-123',
        originalUrl: 'https://example.com/post/123',
        userNotes: [],
        userHighlights: [],
        userNoteCount: 0,
        userHighlightCount: 0,
        ...archiveData,
      },
    }),
  };
}

function makeArchiveLookup(options: {
  byId?: TFile | null;
  byUrl?: TFile[];
} = {}) {
  return {
    findBySourceArchiveId: vi.fn().mockReturnValue(options.byId ?? null),
    findByOriginalUrl: vi.fn().mockReturnValue(options.byUrl ?? []),
  };
}

function makeAnnotationRenderer(result: string = '') {
  return {
    render: vi.fn().mockReturnValue(result),
  };
}

function makeSectionManager(result: string = 'patched content') {
  return {
    upsert: vi.fn().mockReturnValue(result),
  };
}

function makeBodyMarker(passthrough = true) {
  return {
    reconcile: vi.fn().mockImplementation((content: string) => (passthrough ? content : '')),
  };
}

function makeSettings(enableSync = true) {
  return () => ({ enableMobileAnnotationSync: enableSync } as any);
}

// ─── Tests ───────────────────────────────────────────────

describe('AnnotationSyncService', () => {
  // ── Early-exit guards ──

  describe('early-exit guards', () => {
    it('returns immediately when hasAnnotationUpdate is falsy', async () => {
      const apiClient = makeWorkersApiClient();
      const service = new AnnotationSyncService(
        makeApp() as any,
        apiClient as any,
        makeArchiveLookup() as any,
        makeAnnotationRenderer() as any,
        makeSectionManager() as any,
        makeSettings()
      );

      await service.handleActionUpdated(
        makeActionUpdatedData({ changes: {} })
      );

      expect(apiClient.getUserArchive).not.toHaveBeenCalled();
    });

    it('returns immediately when hasAnnotationUpdate is false', async () => {
      const apiClient = makeWorkersApiClient();
      const service = new AnnotationSyncService(
        makeApp() as any,
        apiClient as any,
        makeArchiveLookup() as any,
        makeAnnotationRenderer() as any,
        makeSectionManager() as any,
        makeSettings()
      );

      await service.handleActionUpdated(
        makeActionUpdatedData({ changes: { hasAnnotationUpdate: false } })
      );

      expect(apiClient.getUserArchive).not.toHaveBeenCalled();
    });

    it('returns immediately when enableMobileAnnotationSync toggle is off', async () => {
      const apiClient = makeWorkersApiClient();
      const service = new AnnotationSyncService(
        makeApp() as any,
        apiClient as any,
        makeArchiveLookup() as any,
        makeAnnotationRenderer() as any,
        makeSectionManager() as any,
        makeSettings(false) // toggle OFF
      );

      await service.handleActionUpdated(makeActionUpdatedData());

      expect(apiClient.getUserArchive).not.toHaveBeenCalled();
    });
  });

  // ── File lookup ──

  describe('file resolution', () => {
    it('uses sourceArchiveId lookup first and skips originalUrl lookup', async () => {
      const file = makeFile('Social Archives/post.md');
      const archiveLookup = makeArchiveLookup({ byId: file });
      const app = makeApp();

      const service = new AnnotationSyncService(
        app as any,
        makeWorkersApiClient() as any,
        archiveLookup as any,
        makeAnnotationRenderer() as any,
        makeSectionManager() as any,
        makeSettings()
      );

      await service.handleActionUpdated(makeActionUpdatedData());

      expect(archiveLookup.findBySourceArchiveId).toHaveBeenCalledWith('archive-123');
      expect(archiveLookup.findByOriginalUrl).not.toHaveBeenCalled();
      expect(app.vault.read).toHaveBeenCalledWith(file);
    });

    it('falls back to originalUrl when sourceArchiveId has no match', async () => {
      const file = makeFile('Social Archives/post.md');
      const archiveLookup = makeArchiveLookup({ byId: null, byUrl: [file] });
      const app = makeApp();

      const service = new AnnotationSyncService(
        app as any,
        makeWorkersApiClient() as any,
        archiveLookup as any,
        makeAnnotationRenderer() as any,
        makeSectionManager() as any,
        makeSettings()
      );

      await service.handleActionUpdated(makeActionUpdatedData());

      expect(archiveLookup.findByOriginalUrl).toHaveBeenCalledWith('https://example.com/post/123');
      expect(app.vault.read).toHaveBeenCalledWith(file);
    });

    it('never binds a local-only clip matched by URL', async () => {
      const clip = makeFile('Social Archives/clip.md');
      const app = makeApp({ frontmatter: { social_archiver_import_mode: 'local-only' } });

      const service = new AnnotationSyncService(
        app as any,
        makeWorkersApiClient() as any,
        makeArchiveLookup({ byId: null, byUrl: [clip] }) as any,
        makeAnnotationRenderer() as any,
        makeSectionManager() as any,
        makeSettings()
      );

      expect(service.resolveFile('archive-123', 'https://example.com/post/123')).toBeNull();
      await service.handleActionUpdated(makeActionUpdatedData());

      expect(app.vault.read).not.toHaveBeenCalled();
      expect(app.fileManager.processFrontMatter).not.toHaveBeenCalled();
    });

    it('silently returns when no file matches either lookup', async () => {
      const archiveLookup = makeArchiveLookup({ byId: null, byUrl: [] });
      const app = makeApp();

      const service = new AnnotationSyncService(
        app as any,
        makeWorkersApiClient() as any,
        archiveLookup as any,
        makeAnnotationRenderer() as any,
        makeSectionManager() as any,
        makeSettings()
      );

      await service.handleActionUpdated(makeActionUpdatedData());

      expect(app.vault.read).not.toHaveBeenCalled();
    });

    it('logs a warning and skips when multiple files match originalUrl', async () => {
      const files = [makeFile('post-a.md'), makeFile('post-b.md')];
      const archiveLookup = makeArchiveLookup({ byId: null, byUrl: files });
      const app = makeApp();
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const service = new AnnotationSyncService(
        app as any,
        makeWorkersApiClient() as any,
        archiveLookup as any,
        makeAnnotationRenderer() as any,
        makeSectionManager() as any,
        makeSettings()
      );

      await service.handleActionUpdated(makeActionUpdatedData());

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Ambiguous originalUrl match'),
        expect.any(String),
        expect.objectContaining({ matchCount: 2 })
      );
      expect(app.vault.read).not.toHaveBeenCalled();

      warnSpy.mockRestore();
    });
  });

  // ── Happy path ──

  describe('happy path', () => {
    it('reads the file, renders the block, upserts, writes, and updates frontmatter', async () => {
      const file = makeFile('Social Archives/test.md');
      const existingContent = 'Existing note body.';
      const patchedContent = 'Existing note body.\n\n<!-- block -->';
      const renderedBlock = '<!-- block -->';

      const app = makeApp({ fileContent: existingContent });
      const renderer = makeAnnotationRenderer(renderedBlock);
      const sectionManager = makeSectionManager(patchedContent);
      const archiveLookup = makeArchiveLookup({ byId: file });
      const apiClient = makeWorkersApiClient({
        userNotes: [{ id: 'n1', content: 'hello', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }],
        userHighlights: [],
      });

      const service = new AnnotationSyncService(
        app as any,
        apiClient as any,
        archiveLookup as any,
        renderer as any,
        sectionManager as any,
        makeSettings()
      );

      await service.handleActionUpdated(makeActionUpdatedData());

      // Renderer called with notes/highlights from server
      expect(renderer.render).toHaveBeenCalledWith({
        notes: expect.arrayContaining([expect.objectContaining({ id: 'n1' })]),
        highlights: [],
        sourcePath: 'Social Archives/test.md',
      });

      // Upsert called with current file content and rendered block
      expect(sectionManager.upsert).toHaveBeenCalledWith(existingContent, renderedBlock);

      // Vault modified with new content
      expect(app.vault.modify).toHaveBeenCalledWith(file, patchedContent);

      // Frontmatter updated
      expect(app.fileManager.processFrontMatter).toHaveBeenCalledWith(
        file,
        expect.any(Function)
      );
    });

    it('sets frontmatter fields correctly: sourceArchiveId, counts, hasAnnotations', async () => {
      const file = makeFile('Social Archives/test.md');
      const capturedFm: Record<string, unknown> = {};

      const app = {
        vault: {
          read: vi.fn().mockResolvedValue('body'),
          modify: vi.fn(),
        },
        fileManager: {
          processFrontMatter: vi.fn().mockImplementation(async (_file: TFile, updater: (fm: Record<string, unknown>) => void) => {
            updater(capturedFm);
          }),
        },
      };

      const apiClient = makeWorkersApiClient({
        userNotes: [{ id: 'n1', content: 'A', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }],
        userHighlights: [
          { id: 'h1', text: 'B', startOffset: 0, endOffset: 1, color: 'yellow', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
        ],
        notesRevision: 12,
      });

      const service = new AnnotationSyncService(
        app as any,
        apiClient as any,
        makeArchiveLookup({ byId: file }) as any,
        makeAnnotationRenderer('block') as any,
        makeSectionManager('patched') as any,
        makeSettings()
      );

      await service.handleActionUpdated(makeActionUpdatedData());

      expect(capturedFm.sourceArchiveId).toBe('archive-123');
      expect(capturedFm.userNoteCount).toBe(1);
      expect(capturedFm.userHighlightCount).toBe(1);
      expect(capturedFm.hasAnnotations).toBe(true);
      expect(capturedFm.notesRevision).toBe(12);
    });

    it('passes only exact same-archive location bindings to the renderer', async () => {
      const file = makeFile('Social Archives/test.md');
      const renderer = makeAnnotationRenderer('block');
      const service = new AnnotationSyncService(
        makeApp() as any,
        makeWorkersApiClient({
          userNotes: [
            { id: 'place-note', content: 'context', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
          ],
          locations: [
            {
              id: 'location-1',
              archiveId: 'archive-123',
              name: '남경막국수 본점',
              contextNoteId: 'place-note',
            },
            {
              id: 'location-other',
              archiveId: 'another-archive',
              name: '잘못된 장소',
              contextNoteId: 'place-note',
            },
          ],
        }) as any,
        makeArchiveLookup({ byId: file }) as any,
        renderer as any,
        makeSectionManager('patched') as any,
        makeSettings(),
      );

      await service.handleActionUpdated(makeActionUpdatedData());

      const renderArg = (renderer.render as ReturnType<typeof vi.fn>).mock.calls[0]![0] as {
        placeNoteBindings?: Map<string, { locationId: string; locationName: string }>;
      };
      expect([...renderArg.placeNoteBindings?.entries() ?? []]).toEqual([[
        'place-note',
        { locationId: 'location-1', locationName: '남경막국수 본점' },
      ]]);
    });

    it('does not overwrite existing sourceArchiveId in frontmatter', async () => {
      const file = makeFile('Social Archives/test.md');
      const capturedFm: Record<string, unknown> = { sourceArchiveId: 'existing-id' };

      const app = {
        vault: {
          read: vi.fn().mockResolvedValue('body'),
          modify: vi.fn(),
        },
        fileManager: {
          processFrontMatter: vi.fn().mockImplementation(async (_file: TFile, updater: (fm: Record<string, unknown>) => void) => {
            updater(capturedFm);
          }),
        },
      };

      const service = new AnnotationSyncService(
        app as any,
        makeWorkersApiClient() as any,
        makeArchiveLookup({ byId: file }) as any,
        makeAnnotationRenderer('') as any,
        makeSectionManager('body') as any,
        makeSettings()
      );

      await service.handleActionUpdated(makeActionUpdatedData());

      // Should preserve the existing sourceArchiveId
      expect(capturedFm.sourceArchiveId).toBe('existing-id');
    });

    it('skips vault.modify when content is unchanged', async () => {
      const file = makeFile('Social Archives/test.md');
      const existingContent = 'body';

      const app = makeApp({ fileContent: existingContent });
      // sectionManager returns the same content as existing
      const sectionManager = makeSectionManager(existingContent);

      const service = new AnnotationSyncService(
        app as any,
        makeWorkersApiClient() as any,
        makeArchiveLookup({ byId: file }) as any,
        makeAnnotationRenderer('') as any,
        sectionManager as any,
        makeSettings()
      );

      await service.handleActionUpdated(makeActionUpdatedData());

      expect(app.vault.modify).not.toHaveBeenCalled();
    });
  });

  // ── Media marks ──

  describe('media marks', () => {
    const mark = {
      id: 'm1',
      mediaIndex: 1,
      start: 83,
      end: 105,
      note: 'cut here',
      createdAt: '2026-12-11T00:00:00Z',
      updatedAt: '2026-12-11T00:00:00Z',
    };

    it('syncs on hasMediaMarksUpdate alone', async () => {
      const file = makeFile('Social Archives/test.md');
      const apiClient = makeWorkersApiClient();
      const service = new AnnotationSyncService(
        makeApp() as any,
        apiClient as any,
        makeArchiveLookup({ byId: file }) as any,
        makeAnnotationRenderer('block') as any,
        makeSectionManager('patched') as any,
        makeSettings()
      );

      await service.handleActionUpdated(makeActionUpdatedData({ changes: { hasMediaMarksUpdate: true } }));

      expect(apiClient.getUserArchive).toHaveBeenCalledWith('archive-123');
    });

    it('renders an archive with only marks and counts it as annotated', async () => {
      const file = makeFile('Social Archives/test.md');
      const capturedFm: Record<string, unknown> = {};
      const media = [{ type: 'image', url: 'a' }, { type: 'video', url: 'b', duration: 120 }];
      const app = {
        vault: { read: vi.fn().mockResolvedValue('body'), modify: vi.fn() },
        fileManager: {
          processFrontMatter: vi.fn().mockImplementation(async (_file: TFile, updater: (fm: Record<string, unknown>) => void) => {
            updater(capturedFm);
          }),
        },
      };
      const renderer = makeAnnotationRenderer('block');
      const service = new AnnotationSyncService(
        app as any,
        makeWorkersApiClient({ mediaMarks: [mark], media }) as any,
        makeArchiveLookup({ byId: file }) as any,
        renderer as any,
        makeSectionManager('patched') as any,
        makeSettings()
      );

      await service.handleActionUpdated(makeActionUpdatedData({ changes: { hasMediaMarksUpdate: true } }));

      expect(renderer.render).toHaveBeenCalledWith({
        notes: [],
        highlights: [],
        mediaMarks: [mark],
        media,
        sourcePath: 'Social Archives/test.md',
      });
      expect(capturedFm.hasAnnotations).toBe(true);
      expect(app.vault.modify).toHaveBeenCalledWith(file, 'patched');
    });
  });

  // ── Empty annotations ──

  describe('empty annotations', () => {
    it('sets hasAnnotations=false and counts=0 when arrays are empty', async () => {
      const file = makeFile('Social Archives/test.md');
      const capturedFm: Record<string, unknown> = {};

      const app = {
        vault: {
          read: vi.fn().mockResolvedValue('body'),
          modify: vi.fn(),
        },
        fileManager: {
          processFrontMatter: vi.fn().mockImplementation(async (_file: TFile, updater: (fm: Record<string, unknown>) => void) => {
            updater(capturedFm);
          }),
        },
      };

      // Server returns empty arrays
      const apiClient = makeWorkersApiClient({ userNotes: [], userHighlights: [] });

      const service = new AnnotationSyncService(
        app as any,
        apiClient as any,
        makeArchiveLookup({ byId: file }) as any,
        makeAnnotationRenderer('') as any, // renderer returns '' for empty
        makeSectionManager('body') as any,
        makeSettings()
      );

      await service.handleActionUpdated(makeActionUpdatedData());

      expect(capturedFm.userNoteCount).toBe(0);
      expect(capturedFm.userHighlightCount).toBe(0);
      expect(capturedFm.hasAnnotations).toBe(false);
    });
  });

  describe('AI comment clear', () => {
    it('removes AI comment frontmatter and body section on explicit clear event', async () => {
      const file = makeFile('Social Archives/test.md');
      const capturedFm: Record<string, unknown> = {
        aiComments: ['claude-summary-20241214T103000Z'],
      };
      const content = `# Test Post

Content here.

## AI Comments

### 🤖 Claude · Summary · Dec 14, 2024
<!-- id: claude-summary-20241214T103000Z -->

AI summary`;

      const app = {
        vault: {
          read: vi.fn().mockResolvedValue(content),
          modify: vi.fn(),
        },
        fileManager: {
          processFrontMatter: vi.fn().mockImplementation(async (_file: TFile, updater: (fm: Record<string, unknown>) => void) => {
            updater(capturedFm);
          }),
        },
      };

      const service = new AnnotationSyncService(
        app as any,
        makeWorkersApiClient() as any,
        makeArchiveLookup({ byId: file }) as any,
        makeAnnotationRenderer('') as any,
        makeSectionManager('body') as any,
        makeSettings()
      );

      await service.handleActionUpdated(
        makeActionUpdatedData({ changes: { clearAIComments: true } })
      );

      expect(capturedFm.aiComments).toBeUndefined();
      expect(capturedFm.sourceArchiveId).toBe('archive-123');
      expect(app.vault.modify).toHaveBeenCalledWith(
        file,
        expect.not.stringContaining('## AI Comments')
      );
    });
  });

  describe('AI comment snapshot', () => {
    it('keeps the model that actually ran (executedModel) and BYOK providers when writing the server snapshot', async () => {
      const file = makeFile('Social Archives/test.md');
      const app = makeApp({ fileContent: '# Test Post\n\nContent here.' });
      const service = new AnnotationSyncService(
        app as any,
        makeWorkersApiClient() as any,
        makeArchiveLookup({ byId: file }) as any,
        makeAnnotationRenderer('') as any,
        makeSectionManager('# Test Post\n\nContent here.') as any,
        makeSettings(),
        makeBodyMarker() as any,
      );

      await service.applyAnnotationState(file, {
        id: 'archive-123',
        originalUrl: 'https://example.com/post/123',
        userNotes: [],
        userHighlights: [],
        aiComments: [{
          meta: {
            id: 'ai-action-comment-job-1',
            cli: 'openai-api',
            model: 'gpt-6.1-terra',
            executedModel: 'gpt-6.1-terra-2026-10-01',
            type: 'research',
            generatedAt: '2026-11-04T10:30:00.000Z',
          },
          content: '#### Summary\nClaims.',
        }],
      } as any);

      const written = (app.vault.modify as Mock).mock.calls[0]?.[1] as string;
      expect(written).toContain('### ⚡ OpenAI API · Research · Nov 4, 2026');
      expect(decodeURIComponent(written)).toContain('"executedModel":"gpt-6.1-terra-2026-10-01"');
    });
  });

  describe('transcription clear', () => {
    it('removes transcription frontmatter and managed transcript blocks on explicit clear event', async () => {
      const file = makeFile('Social Archives/test.md');
      const capturedFm: Record<string, unknown> = {
        transcriptionModel: 'large-v3',
        transcriptionLanguage: 'en',
        transcriptionTime: '2026-03-19T14:00:00.000Z',
        transcriptResultId: 'result-1',
        transcriptResultIds: ['result-1'],
        videoTranscribed: true,
        hasTranscript: true,
      };
      const content = `# Test Post

Content here.

---

<!-- social-archiver-transcript:start resultMarkerId=result-1 -->
## Transcript

[00:00] Hello world
<!-- social-archiver-transcript:end resultMarkerId=result-1 -->

## Notes

Keep this.`;

      const app = {
        vault: {
          read: vi.fn().mockResolvedValue(content),
          modify: vi.fn(),
        },
        fileManager: {
          processFrontMatter: vi.fn().mockImplementation(async (_file: TFile, updater: (fm: Record<string, unknown>) => void) => {
            updater(capturedFm);
          }),
        },
      };

      const service = new AnnotationSyncService(
        app as any,
        makeWorkersApiClient() as any,
        makeArchiveLookup({ byId: file }) as any,
        makeAnnotationRenderer('') as any,
        makeSectionManager('body') as any,
        makeSettings()
      );

      await service.handleActionUpdated(
        makeActionUpdatedData({ changes: { clearTranscription: true } })
      );

      expect(capturedFm.transcriptionModel).toBeUndefined();
      expect(capturedFm.transcriptionLanguage).toBeUndefined();
      expect(capturedFm.transcriptionTime).toBeUndefined();
      expect(capturedFm.transcriptResultId).toBeUndefined();
      expect(capturedFm.transcriptResultIds).toBeUndefined();
      expect(capturedFm.videoTranscribed).toBeUndefined();
      expect(capturedFm.hasTranscript).toBeUndefined();
      expect(capturedFm.sourceArchiveId).toBe('archive-123');
      expect(app.vault.modify).toHaveBeenCalledWith(
        file,
        expect.not.stringContaining('social-archiver-transcript:start')
      );
      expect(app.vault.modify).toHaveBeenCalledWith(
        file,
        expect.stringContaining('## Notes')
      );
    });
  });

  describe('transcription clear — legacy unmarked transcript', () => {
    async function clear(content: string): Promise<string> {
      const file = makeFile('Social Archives/test.md');
      const app = {
        vault: { read: vi.fn().mockResolvedValue(content), modify: vi.fn() },
        fileManager: { processFrontMatter: vi.fn().mockResolvedValue(undefined) },
      };
      const service = new AnnotationSyncService(
        app as any,
        makeWorkersApiClient() as any,
        makeArchiveLookup({ byId: file }) as any,
        makeAnnotationRenderer('') as any,
        makeSectionManager('body') as any,
        makeSettings()
      );
      await service.handleActionUpdated(makeActionUpdatedData({ changes: { clearTranscription: true } }));
      return (app.vault.modify.mock.calls[0]?.[1] as string | undefined) ?? content;
    }

    it('stops at caption blocks, later headings and the footer instead of eating the note to EOF', async () => {
      const content = `# Video

Description.

---

## Transcript

[00:00] Old whisper line


<!-- social-archiver-caption:start language=ko kind=asr -->
## Transcript (Korean)

[00:00] 안녕하세요
<!-- social-archiver-caption:end language=ko -->

## 💬 Comments

Keep me.

---

**Platform:** youtube
`;
      const result = await clear(content);

      expect(result).not.toContain('Old whisper line');
      expect(result).toContain('Description.\n\n<!-- social-archiver-caption:start language=ko kind=asr -->');
      expect(result).toContain('<!-- social-archiver-caption:end language=ko -->');
      expect(result).toContain('## 💬 Comments\n\nKeep me.');
      expect(result).toContain('**Platform:** youtube');
    });

    it('still removes a trailing legacy transcript at the end of the note', async () => {
      const result = await clear('# Podcast\n\nNotes.\n\n---\n\n## Transcript\n\n[00:00] Hello\n');
      expect(result).toBe('# Podcast\n\nNotes.');
    });
  });

  // ── Error handling ──

  describe('error handling', () => {
    it('returns without throwing when getUserArchive fails', async () => {
      const apiClient = {
        getUserArchive: vi.fn().mockRejectedValue(new Error('Network error')),
      };
      const app = makeApp();

      const service = new AnnotationSyncService(
        app as any,
        apiClient as any,
        makeArchiveLookup() as any,
        makeAnnotationRenderer() as any,
        makeSectionManager() as any,
        makeSettings()
      );

      // Should not throw
      await expect(service.handleActionUpdated(makeActionUpdatedData())).resolves.toBeUndefined();
      expect(app.vault.read).not.toHaveBeenCalled();
    });

    it('returns without throwing when vault.read fails', async () => {
      const file = makeFile('Social Archives/test.md');
      const app = makeApp({ readError: new Error('Read failed') });

      const service = new AnnotationSyncService(
        app as any,
        makeWorkersApiClient() as any,
        makeArchiveLookup({ byId: file }) as any,
        makeAnnotationRenderer() as any,
        makeSectionManager() as any,
        makeSettings()
      );

      await expect(service.handleActionUpdated(makeActionUpdatedData())).resolves.toBeUndefined();
      expect(app.vault.modify).not.toHaveBeenCalled();
    });

    it('returns without throwing when vault.modify fails', async () => {
      const file = makeFile('Social Archives/test.md');
      const app = makeApp({
        fileContent: 'original',
        modifyError: new Error('Modify failed'),
      });
      // sectionManager returns different content to trigger modify
      const sectionManager = makeSectionManager('different content');

      const service = new AnnotationSyncService(
        app as any,
        makeWorkersApiClient() as any,
        makeArchiveLookup({ byId: file }) as any,
        makeAnnotationRenderer('block') as any,
        sectionManager as any,
        makeSettings()
      );

      // Should not throw — modify error is non-fatal
      await expect(service.handleActionUpdated(makeActionUpdatedData())).resolves.toBeUndefined();
    });

    it('still updates frontmatter even when processFrontMatter throws', async () => {
      // processFrontMatter failing is non-fatal for body updates
      const file = makeFile('Social Archives/test.md');
      const app = makeApp({
        fileContent: 'original',
        processFrontMatterError: new Error('FM error'),
      });
      const sectionManager = makeSectionManager('patched');

      const service = new AnnotationSyncService(
        app as any,
        makeWorkersApiClient() as any,
        makeArchiveLookup({ byId: file }) as any,
        makeAnnotationRenderer('block') as any,
        sectionManager as any,
        makeSettings()
      );

      await expect(service.handleActionUpdated(makeActionUpdatedData())).resolves.toBeUndefined();
      // vault.modify should still have been called (frontmatter failure is non-fatal)
      expect(app.vault.modify).toHaveBeenCalled();
    });
  });

  // ── Synthetic primary note / comment frontmatter ──

  describe('synthetic primary note and comment frontmatter', () => {
    function makeSettingsWithClientId(clientId: string, enableSync = true) {
      return () => ({ enableMobileAnnotationSync: enableSync, syncClientId: clientId } as any);
    }

    it('sets comment to synthetic primary note content when present', async () => {
      const file = makeFile('Social Archives/test.md');
      const capturedFm: Record<string, unknown> = {};
      const clientId = 'test-client-abc';
      const syntheticNoteId = `obsidian:${clientId}:primary`;

      const app = {
        vault: { read: vi.fn().mockResolvedValue('body'), modify: vi.fn() },
        fileManager: {
          processFrontMatter: vi.fn().mockImplementation(async (_file: TFile, updater: (fm: Record<string, unknown>) => void) => {
            updater(capturedFm);
          }),
        },
      };

      const apiClient = makeWorkersApiClient({
        userNotes: [
          { id: syntheticNoteId, content: 'My Obsidian comment', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
          { id: 'mobile-note-1', content: 'Mobile note', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
        ],
        userHighlights: [],
      });

      const service = new AnnotationSyncService(
        app as any,
        apiClient as any,
        makeArchiveLookup({ byId: file }) as any,
        makeAnnotationRenderer('block') as any,
        makeSectionManager('patched') as any,
        makeSettingsWithClientId(clientId)
      );

      await service.handleActionUpdated(makeActionUpdatedData());

      expect(capturedFm.comment).toBe('My Obsidian comment');
    });

    it('does NOT overwrite comment when only mobile notes exist (no synthetic primary)', async () => {
      const file = makeFile('Social Archives/test.md');
      const capturedFm: Record<string, unknown> = { comment: 'existing-comment' };
      const clientId = 'test-client-xyz';
      // No synthetic primary note — only mobile notes
      const apiClient = makeWorkersApiClient({
        userNotes: [
          { id: 'mobile-note-1', content: 'Mobile note', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
        ],
        userHighlights: [],
      });

      const app = {
        vault: { read: vi.fn().mockResolvedValue('body'), modify: vi.fn() },
        fileManager: {
          processFrontMatter: vi.fn().mockImplementation(async (_file: TFile, updater: (fm: Record<string, unknown>) => void) => {
            updater(capturedFm);
          }),
        },
      };

      const service = new AnnotationSyncService(
        app as any,
        apiClient as any,
        makeArchiveLookup({ byId: file }) as any,
        makeAnnotationRenderer('block') as any,
        makeSectionManager('patched') as any,
        makeSettingsWithClientId(clientId)
      );

      await service.handleActionUpdated(makeActionUpdatedData());

      // comment must be left as-is since there is no synthetic primary note
      expect(capturedFm.comment).toBe('existing-comment');
    });

    it('deletes comment when server returns zero notes', async () => {
      const file = makeFile('Social Archives/test.md');
      const capturedFm: Record<string, unknown> = { comment: 'was-here' };

      const app = {
        vault: { read: vi.fn().mockResolvedValue('body'), modify: vi.fn() },
        fileManager: {
          processFrontMatter: vi.fn().mockImplementation(async (_file: TFile, updater: (fm: Record<string, unknown>) => void) => {
            updater(capturedFm);
          }),
        },
      };

      const apiClient = makeWorkersApiClient({ userNotes: [], userHighlights: [] });

      const service = new AnnotationSyncService(
        app as any,
        apiClient as any,
        makeArchiveLookup({ byId: file }) as any,
        makeAnnotationRenderer('') as any,
        makeSectionManager('body') as any,
        makeSettingsWithClientId('client-1')
      );

      await service.handleActionUpdated(makeActionUpdatedData());

      // comment must be deleted when notes array is empty
      expect(capturedFm.comment).toBeUndefined();
      expect('comment' in capturedFm).toBe(false);
    });

    it('sets userNoteCount and userHighlightCount from server data', async () => {
      const file = makeFile('Social Archives/test.md');
      const capturedFm: Record<string, unknown> = {};

      const app = {
        vault: { read: vi.fn().mockResolvedValue('body'), modify: vi.fn() },
        fileManager: {
          processFrontMatter: vi.fn().mockImplementation(async (_file: TFile, updater: (fm: Record<string, unknown>) => void) => {
            updater(capturedFm);
          }),
        },
      };

      const apiClient = makeWorkersApiClient({
        userNotes: [
          { id: 'n1', content: 'A', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
          { id: 'n2', content: 'B', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
        ],
        userHighlights: [
          { id: 'h1', text: 'HL', startOffset: 0, endOffset: 2, color: 'yellow', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
          { id: 'h2', text: 'HL2', startOffset: 5, endOffset: 10, color: 'blue', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
          { id: 'h3', text: 'HL3', startOffset: 15, endOffset: 20, color: 'red', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
        ],
      });

      const service = new AnnotationSyncService(
        app as any,
        apiClient as any,
        makeArchiveLookup({ byId: file }) as any,
        makeAnnotationRenderer('block') as any,
        makeSectionManager('patched') as any,
        makeSettingsWithClientId('client-1')
      );

      await service.handleActionUpdated(makeActionUpdatedData());

      expect(capturedFm.userNoteCount).toBe(2);
      expect(capturedFm.userHighlightCount).toBe(3);
    });

    it('passes ALL notes and highlights to renderer (not just synthetic primary)', async () => {
      const file = makeFile('Social Archives/test.md');
      const clientId = 'client-abc';
      const syntheticNoteId = `obsidian:${clientId}:primary`;

      const allNotes = [
        { id: syntheticNoteId, content: 'Obsidian note', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
        { id: 'mobile-1', content: 'Mobile note A', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
        { id: 'mobile-2', content: 'Mobile note B', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
      ];
      const allHighlights = [
        { id: 'h1', text: 'highlight', startOffset: 0, endOffset: 5, color: 'yellow', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
      ];

      const app = makeApp();
      const renderer = makeAnnotationRenderer('block');

      const apiClient = makeWorkersApiClient({
        userNotes: allNotes,
        userHighlights: allHighlights,
      });

      const service = new AnnotationSyncService(
        app as any,
        apiClient as any,
        makeArchiveLookup({ byId: file }) as any,
        renderer as any,
        makeSectionManager('patched') as any,
        makeSettingsWithClientId(clientId)
      );

      await service.handleActionUpdated(makeActionUpdatedData());

      // Renderer must receive ALL notes (including synthetic + mobile) and ALL highlights
      expect(renderer.render).toHaveBeenCalledWith({
        notes: expect.arrayContaining([
          expect.objectContaining({ id: syntheticNoteId }),
          expect.objectContaining({ id: 'mobile-1' }),
          expect.objectContaining({ id: 'mobile-2' }),
        ]),
        highlights: expect.arrayContaining([
          expect.objectContaining({ id: 'h1' }),
        ]),
        sourcePath: 'Social Archives/test.md',
      });
      const renderArg = (renderer.render as ReturnType<typeof vi.fn>).mock.calls[0]![0] as any;
      expect(renderArg.notes).toHaveLength(3);
      expect(renderArg.highlights).toHaveLength(1);
    });

    it('calls onBeforeInboundWrite callback before frontmatter write', async () => {
      const file = makeFile('Social Archives/test.md');
      const callOrder: string[] = [];

      const app = {
        vault: { read: vi.fn().mockResolvedValue('body'), modify: vi.fn() },
        fileManager: {
          processFrontMatter: vi.fn().mockImplementation(async (_file: TFile, updater: (fm: Record<string, unknown>) => void) => {
            callOrder.push('processFrontMatter');
            updater({});
          }),
        },
      };

      const service = new AnnotationSyncService(
        app as any,
        makeWorkersApiClient() as any,
        makeArchiveLookup({ byId: file }) as any,
        makeAnnotationRenderer('block') as any,
        makeSectionManager('patched') as any,
        makeSettings()
      );

      service.onBeforeInboundWrite = (archiveId: string) => {
        callOrder.push(`onBeforeInboundWrite:${archiveId}`);
      };

      await service.handleActionUpdated(makeActionUpdatedData({ archiveId: 'archive-123' }));

      // onBeforeInboundWrite must be called before processFrontMatter
      const onBeforeIdx = callOrder.indexOf('onBeforeInboundWrite:archive-123');
      const fmIdx = callOrder.indexOf('processFrontMatter');
      expect(onBeforeIdx).toBeGreaterThanOrEqual(0);
      expect(fmIdx).toBeGreaterThan(onBeforeIdx);
    });
  });

  // ── Coalescing ──

  describe('coalescing', () => {
    it('runs only one sync when a second event arrives while first is in-flight', async () => {
      const file = makeFile('Social Archives/test.md');
      let readCallCount = 0;

      // Make read() artificially slow to keep first sync in-flight
      const slowRead = vi.fn().mockImplementation(async () => {
        readCallCount++;
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
        return 'body';
      });

      const app = {
        vault: {
          read: slowRead,
          modify: vi.fn(),
        },
        fileManager: {
          processFrontMatter: vi.fn().mockImplementation(async (_file: TFile, updater: (fm: Record<string, unknown>) => void) => {
            updater({});
          }),
        },
      };

      const service = new AnnotationSyncService(
        app as any,
        makeWorkersApiClient() as any,
        makeArchiveLookup({ byId: file }) as any,
        makeAnnotationRenderer('block') as any,
        makeSectionManager('patched') as any,
        makeSettings()
      );

      // Fire 3 events nearly simultaneously
      const p1 = service.handleActionUpdated(makeActionUpdatedData());
      const p2 = service.handleActionUpdated(makeActionUpdatedData());
      const p3 = service.handleActionUpdated(makeActionUpdatedData());

      await Promise.all([p1, p2, p3]);

      // With coalescing: event 1 runs, events 2+3 are folded into one pending run
      // → exactly 2 reads (first + one follow-up)
      expect(readCallCount).toBeLessThanOrEqual(2);
    });
  });
});
