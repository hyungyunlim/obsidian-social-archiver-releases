import { describe, it, expect } from 'vitest';
import {
  DEFAULT_SETTINGS,
  migrateSettings,
  createDefaultTimelineFilters,
  MEDIA_MARKS_LIVE_AT,
} from '@/types/settings';
import type { SocialArchiverSettings } from '@/types/settings';

describe('settings', () => {
  describe('DEFAULT_SETTINGS', () => {
    it('should have includeHashtagsAsObsidianTags set to true', () => {
      expect(DEFAULT_SETTINGS.includeHashtagsAsObsidianTags).toBe(true);
    });

    it('keeps author-note linking opt-in with a stable default alias', () => {
      expect(DEFAULT_SETTINGS.enableAuthorNoteLinks).toBe(false);
      expect(DEFAULT_SETTINGS.authorNoteLinkAliasFormat).toBe('{author}');
    });
  });

  describe('migrateSettings', () => {
    it('should initialize includeHashtagsAsObsidianTags to true when missing', () => {
      // Simulate a settings object from an older version that does not have the field
      const legacySettings: Partial<SocialArchiverSettings> = {
        archiveFolder: 'Social Archives',
        downloadMedia: 'images-and-videos',
        // includeHashtagsAsObsidianTags is intentionally absent
      };

      const migrated = migrateSettings(legacySettings);

      expect(migrated.includeHashtagsAsObsidianTags).toBe(true);
    });

    it('should preserve includeHashtagsAsObsidianTags when already set to true', () => {
      const settingsWithTrue: Partial<SocialArchiverSettings> = {
        includeHashtagsAsObsidianTags: true,
      };

      const migrated = migrateSettings(settingsWithTrue);

      expect(migrated.includeHashtagsAsObsidianTags).toBe(true);
    });

    it('should preserve includeHashtagsAsObsidianTags when set to false', () => {
      const settingsWithFalse: Partial<SocialArchiverSettings> = {
        includeHashtagsAsObsidianTags: false,
      };

      const migrated = migrateSettings(settingsWithFalse);

      expect(migrated.includeHashtagsAsObsidianTags).toBe(false);
    });

    it('should treat undefined as migration case and set to true', () => {
      const settingsWithUndefined = {
        includeHashtagsAsObsidianTags: undefined,
      } as Partial<SocialArchiverSettings>;

      const migrated = migrateSettings(settingsWithUndefined);

      expect(migrated.includeHashtagsAsObsidianTags).toBe(true);
    });

    it('migrates author links and archive tag history safely', () => {
      const migrated = migrateSettings({
        enableAuthorNoteLinks: undefined,
        authorNoteLinkAliasFormat: ' ',
        frontmatter: {
          ...DEFAULT_SETTINGS.frontmatter,
          archiveTagRuleHistory: [
            { tagRoot: 'Old', tagOrganization: 'flat' },
            { tagRoot: 'old', tagOrganization: 'flat' },
            { tagRoot: '', tagOrganization: 'flat' },
          ],
        },
      });

      expect(migrated.enableAuthorNoteLinks).toBe(false);
      expect(migrated.authorNoteLinkAliasFormat).toBe('{author}');
      expect(migrated.frontmatter.archiveTagRuleHistory).toEqual([
        { tagRoot: 'Old', tagOrganization: 'flat' },
      ]);
    });

    it('should derive activeTab "all" from legacy includeArchived true', () => {
      const legacy: Partial<SocialArchiverSettings> = {
        timelineFilters: {
          platforms: [],
          likedOnly: false,
          commentedOnly: false,
          sharedOnly: false,
          localOnlyOnly: false,
          includeArchived: true,
          searchQuery: '',
          dateRange: { start: null, end: null },
        } as SocialArchiverSettings['timelineFilters'],
      };

      const migrated = migrateSettings(legacy);

      expect(migrated.timelineFilters.activeTab).toBe('all');
      expect(migrated.timelineFilters.localOnlyOnly).toBe(false);
    });

    it('should derive activeTab "inbox" from legacy includeArchived false', () => {
      const legacy: Partial<SocialArchiverSettings> = {
        timelineFilters: {
          platforms: [],
          likedOnly: false,
          commentedOnly: false,
          sharedOnly: false,
          localOnlyOnly: false,
          includeArchived: false,
          searchQuery: '',
          dateRange: { start: null, end: null },
        } as SocialArchiverSettings['timelineFilters'],
      };

      const migrated = migrateSettings(legacy);

      expect(migrated.timelineFilters.activeTab).toBe('inbox');
      expect(migrated.timelineFilters.localOnlyOnly).toBe(false);
    });

    it('should preserve existing activeTab when already set', () => {
      const settings: Partial<SocialArchiverSettings> = {
        timelineFilters: {
          platforms: [],
          likedOnly: false,
          commentedOnly: false,
          sharedOnly: false,
          localOnlyOnly: true,
          includeArchived: true,
          searchQuery: '',
          dateRange: { start: null, end: null },
          activeTab: 'archive',
        },
      };

      const migrated = migrateSettings(settings);

      expect(migrated.timelineFilters.activeTab).toBe('archive');
      expect(migrated.timelineFilters.localOnlyOnly).toBe(true);
    });

    it('should seed defaultTimelineSortBy from existing timelineSortBy', () => {
      const migrated = migrateSettings({ timelineSortBy: 'archived' });

      expect(migrated.defaultTimelineSortBy).toBe('archived');
    });

    it('should normalize invalid defaultTimelineSortBy', () => {
      const migrated = migrateSettings({
        defaultTimelineSortBy: 'invalid',
      } as Partial<SocialArchiverSettings>);

      expect(migrated.defaultTimelineSortBy).toBe(DEFAULT_SETTINGS.defaultTimelineSortBy);
    });
  });

  describe('media marks cursor rewind (one time)', () => {
    const synced = (lastServerTime: string): Partial<SocialArchiverSettings> => ({
      archiveLibrarySync: {
        ...DEFAULT_SETTINGS.archiveLibrarySync,
        completedAt: '2026-12-01T00:00:00.000Z',
        lastServerTime,
      },
    });

    it('moves a cursor past the marks launch back to it, once', () => {
      const first = migrateSettings(synced('2026-12-12T09:00:00.000Z'));
      expect(first.archiveLibrarySync.lastServerTime).toBe(MEDIA_MARKS_LIVE_AT);
      expect(first.archiveLibrarySync.completedAt).toBe('2026-12-01T00:00:00.000Z');
      expect(first.mediaMarksCursorRewound).toBe(true);

      const later = migrateSettings({ ...first, archiveLibrarySync: { ...first.archiveLibrarySync, lastServerTime: '2026-12-13T00:00:00.000Z' } });
      expect(later.archiveLibrarySync.lastServerTime).toBe('2026-12-13T00:00:00.000Z');
    });

    it('leaves an older cursor and a vault that never synced alone', () => {
      expect(migrateSettings(synced('2026-12-01T00:00:00.000Z')).archiveLibrarySync.lastServerTime)
        .toBe('2026-12-01T00:00:00.000Z');
      const fresh = migrateSettings({});
      expect(fresh.archiveLibrarySync.lastServerTime).toBe('');
      expect(fresh.mediaMarksCursorRewound).toBe(true);
    });
  });

  describe('enableMobileAnnotationSync (Phase 3 default-on migration)', () => {
    it('DEFAULT_SETTINGS has enableMobileAnnotationSync = true', () => {
      expect(DEFAULT_SETTINGS.enableMobileAnnotationSync).toBe(true);
    });

    it('sets enableMobileAnnotationSync = true when the key is absent (legacy users)', () => {
      // Legacy settings with no annotation-sync key persisted
      const legacy = {
        archivePath: 'Social Archives',
      } as Partial<SocialArchiverSettings>;

      const migrated = migrateSettings(legacy);

      expect(migrated.enableMobileAnnotationSync).toBe(true);
    });

    it('preserves explicit opt-out (false) across migration', () => {
      const optedOut: Partial<SocialArchiverSettings> = {
        enableMobileAnnotationSync: false,
      };

      const migrated = migrateSettings(optedOut);

      expect(migrated.enableMobileAnnotationSync).toBe(false);
    });

    it('is idempotent: re-running migration preserves explicit false', () => {
      const once = migrateSettings({ enableMobileAnnotationSync: false });
      const twice = migrateSettings(once);

      expect(twice.enableMobileAnnotationSync).toBe(false);
    });

    it('is idempotent: re-running migration keeps explicit true', () => {
      const once = migrateSettings({ enableMobileAnnotationSync: true });
      const twice = migrateSettings(once);

      expect(twice.enableMobileAnnotationSync).toBe(true);
    });
  });

  describe('createDefaultTimelineFilters', () => {
    it('should include activeTab set to inbox', () => {
      const defaults = createDefaultTimelineFilters();

      expect(defaults.activeTab).toBe('inbox');
      expect(defaults.includeArchived).toBe(false);
      expect(defaults.localOnlyOnly).toBe(false);
    });
  });
});
