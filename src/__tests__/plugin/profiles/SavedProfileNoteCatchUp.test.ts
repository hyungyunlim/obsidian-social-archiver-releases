import { afterEach, describe, expect, it, vi } from 'vitest';
import { TFile, type App } from 'obsidian';
import { ProfileNoteWriter } from '@/plugin/profiles/ProfileNoteWriter';
import { SavedProfileNoteCatchUp, toProfileMetadataMessage } from '@/plugin/profiles/SavedProfileNoteCatchUp';
import type { AuthorProfileSnapshot, UserAuthorProfile } from '@/types/author-profile';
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
const KEY = 'instagram:url:https://instagram.com/natgeo';
const NOTE = 'Social Archives/Profiles/Profile - @natgeo.md';

function memoryVault(seed: Record<string, string> = {}) {
  const files = new Map(Object.entries(seed));
  const frontmatterOf = (path: string): Record<string, unknown> | undefined => {
    const block = FRONTMATTER.exec(files.get(path) ?? '')?.[1];
    return block === undefined ? undefined : (JSON.parse(block) as Record<string, unknown>);
  };
  const app = {
    vault: {
      getFileByPath: (path: string) => (files.has(path) ? new TFile(path) : null),
      getFolderByPath: () => ({}),
      createFolder: vi.fn(),
      create: vi.fn(async (path: string, content: string) => {
        files.set(path, content);
        return new TFile(path);
      }),
      process: vi.fn(),
      cachedRead: vi.fn(async (file: TFile) => files.get(file.path) ?? ''),
    },
    metadataCache: { getFileCache: (file: TFile) => ({ frontmatter: frontmatterOf(file.path) }) },
    fileManager: {
      processFrontMatter: vi.fn(async (file: TFile, fn: (fm: Record<string, unknown>) => void) => {
        const fm = { ...frontmatterOf(file.path) };
        fn(fm);
        const body = (files.get(file.path) ?? '').replace(FRONTMATTER, '');
        files.set(file.path, `---\n${JSON.stringify(fm)}\n---\n${body}`);
      }),
    },
  } as unknown as App;
  return { app, files, frontmatterOf };
}

/** The persisted record (`settings.savedProfileNotes` in the plugin). */
function memoryRecord(initial?: Record<string, string>) {
  const store = {
    data: initial,
    load: () => store.data,
    save: vi.fn(async (record: Record<string, string>) => { store.data = record; }),
  };
  return store;
}

function catchUpFor(
  app: App,
  settings: Partial<SocialArchiverSettings> = {},
  findAuthorNote: (key: string) => TFile | null = () => null,
  record = memoryRecord(),
) {
  const writer = new ProfileNoteWriter({
    app,
    settings: () => ({
      archivePath: 'Social Archives',
      downloadAuthorAvatars: false,
      enableAuthorNotes: true,
      enableAuthorNoteLinks: true,
      authorNoteLinkAliasFormat: '{author}',
      ...settings,
    } as SocialArchiverSettings),
    authorAvatarService: () => undefined,
    findAuthorNote,
  });
  return new SavedProfileNoteCatchUp(writer, record);
}

function snapshot(overrides: Partial<AuthorProfileSnapshot> = {}): AuthorProfileSnapshot {
  return {
    displayName: 'National Geographic',
    bio: 'Taking our understanding of the world further.',
    avatarUrl: 'https://scontent.cdninstagram.com/natgeo.jpg',
    avatarR2Key: 'avatars/u1/natgeo.jpg',
    followers: 280000000,
    following: null,
    postsCount: null,
    verified: true,
    capturedAt: '2026-12-07T09:00:00.000Z',
    ...overrides,
  };
}

function savedProfile(overrides: Partial<UserAuthorProfile> = {}): UserAuthorProfile {
  return {
    authorKey: KEY,
    platform: 'instagram',
    authorName: 'natgeo',
    authorUrl: 'https://www.instagram.com/natgeo/',
    authorHandle: 'natgeo',
    aliases: [],
    updatedAt: '2026-12-07T09:00:00.000Z',
    savedAt: '2026-12-07T09:00:00.000Z',
    profileSnapshot: snapshot(),
    ...overrides,
  };
}

const existingNote = `---\n${JSON.stringify({ type: 'profile', platform: 'instagram', handle: 'natgeo', bio: 'edited by me' })}\n---\n\nMy notes\n`;

describe('toProfileMetadataMessage', () => {
  it('builds the event a save sends: preserved avatar, snapshot fields, no nulls', () => {
    expect(toProfileMetadataMessage(savedProfile())).toEqual({
      platform: 'instagram',
      profileUrl: 'https://www.instagram.com/natgeo/',
      handle: 'natgeo',
      authorKey: KEY,
      metadata: {
        displayName: 'National Geographic',
        avatarUrl: 'https://social-archiver-api.social-archive.org/media/avatars/u1/natgeo.jpg',
        bio: 'Taking our understanding of the world further.',
        followers: 280000000,
        verified: true,
      },
    });
  });

  it('falls back to the snapshot avatar, then the fetched one, and to the override or name', () => {
    const noR2 = toProfileMetadataMessage(savedProfile({ profileSnapshot: snapshot({ avatarR2Key: null }) }));
    expect(noR2?.metadata.avatarUrl).toBe('https://scontent.cdninstagram.com/natgeo.jpg');

    const noSnapshot = toProfileMetadataMessage(savedProfile({
      profileSnapshot: null,
      fetchedAvatarUrl: 'https://pbs.example/natgeo.jpg',
      displayNameOverride: 'NatGeo',
    }));
    expect(noSnapshot?.metadata).toEqual({ displayName: 'NatGeo', avatarUrl: 'https://pbs.example/natgeo.jpg' });
  });

  it('is null for an account that is not saved or has no handle or URL', () => {
    expect(toProfileMetadataMessage(savedProfile({ savedAt: null }))).toBeNull();
    expect(toProfileMetadataMessage(savedProfile({ savedAt: undefined }))).toBeNull();
    expect(toProfileMetadataMessage(savedProfile({ authorHandle: null }))).toBeNull();
    expect(toProfileMetadataMessage(savedProfile({ authorUrl: null }))).toBeNull();
  });
});

describe('SavedProfileNoteCatchUp.run', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes the missing note of a saved account, and nothing on a second run', async () => {
    const { app, files, frontmatterOf } = memoryVault();
    const catchUp = catchUpFor(app);
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined);

    await catchUp.run([savedProfile()]);
    await catchUp.run([savedProfile()]);

    expect([...files.keys()]).toEqual([NOTE]);
    expect(frontmatterOf(NOTE)).toMatchObject({ type: 'profile', handle: 'natgeo', displayName: 'National Geographic', authorKey: KEY });
    expect(app.vault.create).toHaveBeenCalledTimes(1);
    expect(app.fileManager.processFrontMatter).not.toHaveBeenCalled();
    expect(debug).toHaveBeenCalledTimes(1);
  });

  it('never overwrites an existing note', async () => {
    const { app, files } = memoryVault({ [NOTE]: existingNote });

    await catchUpFor(app).run([savedProfile()]);

    expect(files.get(NOTE)).toBe(existingNote);
    expect(app.vault.process).not.toHaveBeenCalled();
    expect(app.vault.create).not.toHaveBeenCalled();
  });

  it('skips accounts that are not saved', async () => {
    const { app, files } = memoryVault();

    await catchUpFor(app).run([savedProfile({ savedAt: null }), savedProfile({ savedAt: undefined, authorKey: 'x:url:https://x.com/a' })]);

    expect(files.size).toBe(0);
  });

  it('links new and existing notes to the author note from the apply pass, which the index may not know yet', async () => {
    const authorNote = new TFile('Social Authors/instagram-natgeo.md');
    const other = savedProfile({ authorKey: 'x:url:https://x.com/natgeo', platform: 'x', authorUrl: 'https://x.com/natgeo' });
    const { app, files, frontmatterOf } = memoryVault({ [NOTE]: existingNote });

    await catchUpFor(app).run([savedProfile(), other], new Map([
      [KEY, authorNote],
      ['x:url:https://x.com/natgeo', new TFile('Social Authors/x-natgeo.md')],
    ]));

    // Existing Instagram note: link added, the user's edits and body kept.
    expect(frontmatterOf(NOTE)).toEqual({
      type: 'profile',
      platform: 'instagram',
      handle: 'natgeo',
      bio: 'edited by me',
      authorKey: KEY,
      authorNote: '[[Social Authors/instagram-natgeo|National Geographic]]',
    });
    expect(files.get(NOTE)).toContain('\nMy notes\n');
    // The X account with the same handle gets its own note, linked.
    expect(frontmatterOf('Social Archives/Profiles/Profile - @natgeo (X).md')?.authorNote)
      .toBe('[[Social Authors/x-natgeo|National Geographic]]');
  });

  it('adds no link while author notes are off', async () => {
    const authorNotes = new Map([[KEY, new TFile('Social Authors/instagram-natgeo.md')]]);
    const findAuthorNote = vi.fn(() => new TFile('Social Authors/instagram-natgeo.md'));

    const fresh = memoryVault();
    await catchUpFor(fresh.app, { enableAuthorNotes: false }, findAuthorNote).run([savedProfile()], authorNotes);
    expect(fresh.frontmatterOf(NOTE)?.authorNote).toBeUndefined();

    const existing = memoryVault({ [NOTE]: existingNote });
    await catchUpFor(existing.app, { enableAuthorNotes: false }, findAuthorNote).run([savedProfile()], authorNotes);
    expect(existing.files.get(NOTE)).toBe(existingNote);
    expect(existing.app.fileManager.processFrontMatter).not.toHaveBeenCalled();
    expect(findAuthorNote).not.toHaveBeenCalled();
  });

  it('keeps going past a failing account and warns once', async () => {
    const { app, files } = memoryVault();
    vi.mocked(app.vault.create).mockRejectedValueOnce(new Error('disk full'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await catchUpFor(app).run([
      savedProfile(),
      savedProfile({ authorKey: 'x:url:https://x.com/b', platform: 'x', authorHandle: 'b', authorUrl: 'https://x.com/b' }),
    ]);

    expect([...files.keys()]).toEqual(['Social Archives/Profiles/Profile - @b.md']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[1]).toEqual([{ authorKey: KEY, error: 'disk full' }]);
  });
});

describe('SavedProfileNoteCatchUp record', () => {
  const SAVED_AT = '2026-12-07T09:00:00.000Z';

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not bring back a note the user deleted', async () => {
    const { app, files } = memoryVault();
    const record = memoryRecord();
    const catchUp = catchUpFor(app, {}, () => null, record);

    await catchUp.run([savedProfile()]);
    expect(record.data).toEqual({ [KEY]: SAVED_AT });
    files.delete(NOTE);
    await catchUp.run([savedProfile()]);

    expect(files.size).toBe(0);
    expect(app.vault.create).toHaveBeenCalledTimes(1);
    // Nothing changed, so nothing was persisted again.
    expect(record.save).toHaveBeenCalledTimes(1);
  });

  it('does not write a second note at the expected path after the user moved or renamed it', async () => {
    const { app, files } = memoryVault();
    const catchUp = catchUpFor(app);

    await catchUp.run([savedProfile()]);
    files.set('People/NatGeo.md', files.get(NOTE) ?? '');
    files.delete(NOTE);
    await catchUp.run([savedProfile()]);

    expect([...files.keys()]).toEqual(['People/NatGeo.md']);
  });

  it('writes again after a re-save (newer savedAt)', async () => {
    const { app, files } = memoryVault();
    const record = memoryRecord({ [KEY]: SAVED_AT });

    await catchUpFor(app, {}, () => null, record).run([savedProfile({ savedAt: '2026-12-08T09:00:00.000Z' })]);

    expect([...files.keys()]).toEqual([NOTE]);
    expect(record.data).toEqual({ [KEY]: '2026-12-08T09:00:00.000Z' });
  });

  it('first run after upgrade (no record): writes missing notes, keeps existing ones, records both', async () => {
    const xKey = 'x:url:https://x.com/b';
    const { app, files } = memoryVault({ [NOTE]: existingNote });
    const record = memoryRecord(undefined);

    await catchUpFor(app, {}, () => null, record).run([
      savedProfile(),
      savedProfile({ authorKey: xKey, platform: 'x', authorHandle: 'b', authorUrl: 'https://x.com/b' }),
    ]);

    expect(files.get(NOTE)).toBe(existingNote);
    expect([...files.keys()]).toEqual([NOTE, 'Social Archives/Profiles/Profile - @b.md']);
    expect(app.vault.create).toHaveBeenCalledTimes(1);
    expect(record.data).toEqual({ [KEY]: SAVED_AT, [xKey]: SAVED_AT });
  });

  it('drops accounts that are no longer saved from the record', async () => {
    const { app } = memoryVault({ [NOTE]: existingNote });
    const record = memoryRecord({ [KEY]: SAVED_AT, 'x:url:https://x.com/gone': SAVED_AT, 'x:url:https://x.com/unsaved': SAVED_AT });

    await catchUpFor(app, {}, () => null, record).run([
      savedProfile(),
      savedProfile({ authorKey: 'x:url:https://x.com/unsaved', savedAt: null }),
    ]);

    expect(record.data).toEqual({ [KEY]: SAVED_AT });
  });

  it('leaves a failed save out of the record, so the next run retries it', async () => {
    const { app, files } = memoryVault();
    vi.mocked(app.vault.create).mockRejectedValueOnce(new Error('disk full'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const record = memoryRecord();
    const catchUp = catchUpFor(app, {}, () => null, record);

    await catchUp.run([savedProfile()]);
    expect(record.data).toBeUndefined();
    await catchUp.run([savedProfile()]);

    expect([...files.keys()]).toEqual([NOTE]);
    expect(record.data).toEqual({ [KEY]: SAVED_AT });
  });

  it('still links a recorded account\'s note when author-note links are turned on later', async () => {
    const { app, frontmatterOf } = memoryVault({ [NOTE]: existingNote });
    const record = memoryRecord({ [KEY]: SAVED_AT });

    await catchUpFor(app, {}, () => new TFile('Social Authors/instagram-natgeo.md'), record).run([savedProfile()]);

    expect(app.vault.create).not.toHaveBeenCalled();
    expect(frontmatterOf(NOTE)?.authorNote).toBe('[[Social Authors/instagram-natgeo|National Geographic]]');
  });
});
