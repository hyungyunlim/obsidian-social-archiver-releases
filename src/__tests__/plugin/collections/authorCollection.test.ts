/** The author page's collection menu: make one at once, link the author to it, then go to it. */
import { Menu, type App } from 'obsidian';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authorCollectionPayloads, authorProfileRows } from '@/plugin/collections/authorCollectionLink';
import { CollectionUiActions, type CollectionUiDeps } from '@/plugin/collections/CollectionUiActions';
import type { UserAuthorProfile } from '@/types/author-profile';

const row = (overrides: Partial<UserAuthorProfile>): UserAuthorProfile => ({
  authorKey: 'x:url:https://x.com/ann',
  platform: 'x',
  authorName: 'Ann',
  authorUrl: 'https://x.com/ann',
  authorHandle: 'ann',
  aliases: [],
  updatedAt: 'u',
  ...overrides,
});
const ann = { platform: 'x' as const, authorName: 'Ann', authorUrl: 'https://x.com/ann', handle: '@ann' };

describe('authorProfileRows', () => {
  it('finds the account and those linked to it, not a namesake', () => {
    const own = row({ creatorGroupId: 'g1' });
    const linked = row({ authorKey: 'threads:1', platform: 'threads', authorName: 'Ann T', authorUrl: null, creatorGroupId: 'g1' });
    const namesake = row({ authorKey: 'x:2', authorUrl: 'https://x.com/ann2', authorHandle: 'ann2' });
    expect(authorProfileRows([own, linked, namesake], ann)).toEqual([own, linked]);
  });

  it('goes by the name when either side has no handle', () => {
    const own = row({ authorUrl: null, authorHandle: null });
    expect(authorProfileRows([own], ann)).toEqual([own]);
  });
});

describe('authorCollectionPayloads', () => {
  it('sends stored overrides again and never touches the account group', () => {
    const [payload] = authorCollectionPayloads([row({ displayNameOverride: 'Annie', creatorGroupId: 'g1' })], ann, 'c1');
    expect(payload).toMatchObject({ displayNameOverride: 'Annie', autoCollectionId: 'c1' });
    expect(payload).not.toHaveProperty('creatorGroupId');
  });

  it('starts a row under the key the server uses when there is none', () => {
    expect(authorCollectionPayloads([], ann, 'c1')).toEqual([
      expect.objectContaining({ authorKey: 'x:url:https://x.com/ann', autoCollectionId: 'c1' }),
    ]);
  });
});

describe('openAuthorMenu', () => {
  let collections: Array<{ id: string; name: string }>;
  let stored: UserAuthorProfile[];
  let ui: CollectionUiActions;
  const applyMembership = vi.fn();
  const save = vi.fn(async () => undefined);
  const openCollection = vi.fn();

  const open = async () => {
    await ui.refreshAuthorProfiles();
    ui.openAuthorMenu(ann, 'Ann', () => [{ sourceArchiveId: 'a1' }, { sourceArchiveId: 'a2' }], { x: 0, y: 0 });
    return (Menu as unknown as { last: { items: Array<{ title: string; click: () => void }> } }).last.items;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    collections = [];
    stored = [row({})];
    ui = new CollectionUiActions({
      app: {} as App,
      isSignedIn: () => true,
      openCollection,
      authorProfiles: { load: async () => stored, save },
      store: { getCollections: () => collections },
      service: {
        create: (name: string) => {
          const collection = { id: 'local', name };
          collections = [{ id: 'server', name }];
          return { ok: true, collection, existed: false };
        },
        applyMembership,
        serverIdsFor: async () => ['server'],
      },
    } as unknown as CollectionUiDeps);
  });

  it('files the posts, links the author, then opens or ends the link', async () => {
    let items = await open();
    expect(items).toHaveLength(3);
    items[0]!.click();
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith([expect.objectContaining({ autoCollectionId: 'server' })]));
    expect(applyMembership).toHaveBeenCalledWith(['a1', 'a2'], [{ collectionId: 'local', include: true }]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    items = await open();
    expect(items).toHaveLength(2);
    items[0]!.click();
    expect(openCollection).toHaveBeenCalledWith('server');
    items[1]!.click();
    await vi.waitFor(() => expect(save).toHaveBeenLastCalledWith([expect.objectContaining({ autoCollectionId: null })]));
  });

  it('files only the posts of today when asked', async () => {
    (await open())[1]!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(applyMembership).toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('treats a deleted collection as no link', async () => {
    stored = [row({ autoCollectionId: 'gone' })];
    expect(await open()).toHaveLength(3);
  });
});
