import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TFile, type App } from 'obsidian';
import { ProfileNoteWriter } from '@/plugin/profiles/ProfileNoteWriter';
import type { WsProfileMetadataMessage } from '@/plugin/realtime/RealtimeEventBridge';
import type { SocialArchiverSettings } from '@/types/settings';

// JSON is valid YAML: the in-memory vault below reads frontmatter back with JSON.parse.
vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<typeof import('obsidian')>()),
  stringifyYaml: (value: unknown): string => `${JSON.stringify(value)}\n`,
  parseYaml: (block: string): unknown => JSON.parse(block),
  getFrontMatterInfo: (content: string) => {
    const block = /^---\n([\s\S]*?)\n---\n/.exec(content)?.[1];
    return { exists: block !== undefined, frontmatter: block ?? '' };
  },
}));

const FRONTMATTER = /^---\n([\s\S]*?)\n---\n/;
const NOW = new Date('2026-12-07T10:00:00.000Z');

function memoryVault(seed: Record<string, string> = {}, cacheMisses: string[] = []) {
  const files = new Map(Object.entries(seed));
  const folders = new Set<string>();
  const frontmatterOf = (path: string): Record<string, unknown> | undefined => {
    const block = FRONTMATTER.exec(files.get(path) ?? '')?.[1];
    return block === undefined ? undefined : (JSON.parse(block) as Record<string, unknown>);
  };
  const vault = {
    getFileByPath: (path: string) => (files.has(path) ? new TFile(path) : null),
    getFolderByPath: (path: string) => (folders.has(path) ? { path } : null),
    createFolder: vi.fn(async (path: string) => { folders.add(path); }),
    create: vi.fn(async (path: string, content: string) => {
      if (files.has(path)) throw new Error('File already exists.');
      files.set(path, content);
      return new TFile(path);
    }),
    process: vi.fn(async (file: TFile, fn: (current: string) => string) => {
      files.set(file.path, fn(files.get(file.path) ?? ''));
    }),
    cachedRead: vi.fn(async (file: TFile) => files.get(file.path) ?? ''),
  };
  const app = {
    vault,
    metadataCache: {
      getFileCache: (file: TFile) => (cacheMisses.includes(file.path) ? null : { frontmatter: frontmatterOf(file.path) }),
    },
    fileManager: {
      processFrontMatter: vi.fn(async (file: TFile, fn: (fm: Record<string, unknown>) => void) => {
        const fm = { ...frontmatterOf(file.path) };
        fn(fm);
        const body = (files.get(file.path) ?? '').replace(FRONTMATTER, '');
        files.set(file.path, `---\n${JSON.stringify(fm)}\n---\n${body}`);
      }),
    },
  } as unknown as App;
  return { app, vault, files, frontmatterOf };
}

function makeSettings(overrides: Partial<SocialArchiverSettings> = {}): SocialArchiverSettings {
  return {
    archivePath: 'Social Archives',
    downloadAuthorAvatars: false,
    overwriteAuthorAvatar: false,
    enableAuthorNotes: true,
    enableAuthorNoteLinks: true,
    authorNoteLinkAliasFormat: '{author}',
    ...overrides,
  } as SocialArchiverSettings;
}

function makeWriter(app: App, options: { settings?: SocialArchiverSettings; authorNote?: TFile | null } = {}) {
  const findAuthorNote = vi.fn(() => options.authorNote ?? null);
  const writer = new ProfileNoteWriter({
    app,
    settings: () => options.settings ?? makeSettings(),
    authorAvatarService: () => undefined,
    findAuthorNote,
  });
  return { writer, findAuthorNote };
}

function message(overrides: Partial<WsProfileMetadataMessage> = {}): WsProfileMetadataMessage {
  return {
    platform: 'instagram',
    handle: 'natgeo',
    profileUrl: 'https://www.instagram.com/natgeo/',
    metadata: {
      displayName: 'National Geographic',
      bio: 'Taking our understanding\nof the world further.',
      followers: 280000000,
      verified: true,
      avatarUrl: 'https://social-archiver-api.social-archive.org/media/avatars/natgeo.jpg',
    },
    ...overrides,
  };
}

const NOTE = 'Social Archives/Profiles/Profile - @natgeo.md';
const profileNote = (platform: string): string => `---\n${JSON.stringify({ type: 'profile', platform, handle: 'natgeo' })}\n---\n\nMy own words\n`;

describe('ProfileNoteWriter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes the same note as the released event handler when there is no authorKey', async () => {
    const { app, files } = memoryVault();
    const { writer } = makeWriter(app);

    const file = await writer.write(message(), { overwrite: true });

    expect(file?.path).toBe(NOTE);
    // Key order and values of SubscriptionSyncService.createProfileNote before the move.
    const legacy = {
      type: 'profile',
      platform: 'instagram',
      handle: 'natgeo',
      displayName: 'National Geographic',
      profileUrl: 'https://www.instagram.com/natgeo/',
      crawledAt: NOW.toISOString(),
      tags: ['social/instagram', 'profile'],
      bio: 'Taking our understanding of the world further.',
      followers: 280000000,
      verified: true,
      avatarUrl: 'https://social-archiver-api.social-archive.org/media/avatars/natgeo.jpg',
    };
    expect(files.get(NOTE)).toBe(`---\n${JSON.stringify(legacy)}\n---\n\n[Open Profile](https://www.instagram.com/natgeo/)\n`);
  });

  it('keys the note on authorKey and links the author note when author notes and links are on', async () => {
    const { app, frontmatterOf } = memoryVault();
    const authorNote = new TFile('Social Authors/instagram-natgeo.md');
    const { writer, findAuthorNote } = makeWriter(app, { authorNote });

    await writer.write(message({ authorKey: 'instagram:url:https://instagram.com/natgeo' }), { overwrite: true });

    expect(findAuthorNote).toHaveBeenCalledWith('instagram:url:https://instagram.com/natgeo');
    expect(frontmatterOf(NOTE)).toMatchObject({
      authorKey: 'instagram:url:https://instagram.com/natgeo',
      authorNote: '[[Social Authors/instagram-natgeo|National Geographic]]',
    });
  });

  it.each([
    ['author notes are off', { enableAuthorNotes: false }],
    ['author-note links are off', { enableAuthorNoteLinks: false }],
  ])('does not link when %s', async (_label, settingsOverride) => {
    const { app, frontmatterOf } = memoryVault();
    const { writer, findAuthorNote } = makeWriter(app, {
      settings: makeSettings(settingsOverride),
      authorNote: new TFile('Social Authors/instagram-natgeo.md'),
    });

    await writer.write(message({ authorKey: 'instagram:url:https://instagram.com/natgeo' }), { overwrite: true });

    expect(findAuthorNote).not.toHaveBeenCalled();
    expect(frontmatterOf(NOTE)?.authorNote).toBeUndefined();
    expect(frontmatterOf(NOTE)?.authorKey).toBe('instagram:url:https://instagram.com/natgeo');
  });

  describe('path rule', () => {
    it('reuses Profile - @handle.md for the same platform: overwrites on the event path, leaves it otherwise', async () => {
      const { app, files } = memoryVault({ [NOTE]: profileNote('instagram') });
      const { writer } = makeWriter(app);

      expect(await writer.write(message(), { overwrite: false })).toBeNull();
      expect(files.get(NOTE)).toBe(profileNote('instagram'));

      expect((await writer.write(message(), { overwrite: true }))?.path).toBe(NOTE);
      expect(files.get(NOTE)).toContain('[Open Profile]');
      expect(files.size).toBe(1);
    });

    it('adds the platform to the name when Profile - @handle.md holds another platform', async () => {
      const { app, files } = memoryVault({ [NOTE]: profileNote('x') });
      const { writer } = makeWriter(app);

      const file = await writer.write(message(), { overwrite: true });

      expect(file?.path).toBe('Social Archives/Profiles/Profile - @natgeo (Instagram).md');
      expect(files.get(NOTE)).toBe(profileNote('x'));
    });

    it('never takes over a note that is not a profile note', async () => {
      const userNote = '---\n{"tags":["people"]}\n---\nMine\n';
      const { app, files } = memoryVault({ [NOTE]: userNote });
      const { writer } = makeWriter(app);

      const file = await writer.write(message(), { overwrite: true });

      expect(file?.path).toBe('Social Archives/Profiles/Profile - @natgeo (Instagram).md');
      expect(files.get(NOTE)).toBe(userNote);
    });

    it('reads the file when MetadataCache has not parsed it yet, instead of writing a duplicate', async () => {
      const { app, files, vault } = memoryVault({ [NOTE]: profileNote('instagram') }, [NOTE]);
      const { writer } = makeWriter(app);

      expect(await writer.write(message(), { overwrite: false })).toBeNull();

      expect(vault.cachedRead).toHaveBeenCalled();
      expect(files.size).toBe(1);
    });
  });

  describe('linkAuthorNote', () => {
    const keyed = message({ authorKey: 'instagram:url:https://instagram.com/natgeo' });

    it('adds authorKey and the link to an existing profile note, frontmatter only, once', async () => {
      const { app, files, frontmatterOf } = memoryVault({ [NOTE]: profileNote('instagram') });
      const { writer } = makeWriter(app, { authorNote: new TFile('Social Authors/instagram-natgeo.md') });

      expect(await writer.linkAuthorNote(keyed)).toBe(true);
      expect(frontmatterOf(NOTE)).toEqual({
        type: 'profile',
        platform: 'instagram',
        handle: 'natgeo',
        authorKey: 'instagram:url:https://instagram.com/natgeo',
        authorNote: '[[Social Authors/instagram-natgeo|National Geographic]]',
      });
      expect(files.get(NOTE)).toContain('\nMy own words\n');

      expect(await writer.linkAuthorNote(keyed)).toBe(false);
      expect(app.fileManager.processFrontMatter).toHaveBeenCalledTimes(1);
    });

    it('leaves the note alone without an author note, with links off, or for another platform', async () => {
      const seed = { [NOTE]: profileNote('instagram') };

      const noAuthor = memoryVault(seed);
      expect(await makeWriter(noAuthor.app).writer.linkAuthorNote(keyed)).toBe(false);

      const linksOff = memoryVault(seed);
      expect(await makeWriter(linksOff.app, {
        settings: makeSettings({ enableAuthorNotes: false }),
        authorNote: new TFile('Social Authors/instagram-natgeo.md'),
      }).writer.linkAuthorNote(keyed)).toBe(false);

      const otherPlatform = memoryVault({ [NOTE]: profileNote('x') });
      expect(await makeWriter(otherPlatform.app, {
        authorNote: new TFile('Social Authors/instagram-natgeo.md'),
      }).writer.linkAuthorNote(keyed)).toBe(false);

      for (const { app } of [noAuthor, linksOff, otherPlatform]) {
        expect(app.fileManager.processFrontMatter).not.toHaveBeenCalled();
      }
    });
  });
});
