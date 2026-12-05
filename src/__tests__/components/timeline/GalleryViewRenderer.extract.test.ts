/**
 * The timeline gallery shows the media of the posts the timeline and mosaic
 * show, resolved like post cards (#58: it re-read notes with its own regex and
 * dropped media the post views displayed).
 */
import { describe, expect, it, vi } from 'vitest';
import { TFile } from 'obsidian';
import type { App, Vault } from 'obsidian';
import { GalleryViewRenderer } from '../../../components/timeline/renderers/GalleryViewRenderer';
import type { PostData } from '../../../types/post';

vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  prepareSimpleSearch: (query: string) => (text: string) =>
    text.includes(query.toLowerCase()) ? { score: 0, matches: [] } : null,
}));

const NOTE = 'My Archive/Instagram/2026-12-01 - Plant - Fern.md';

function setup(files: string[], linkTargets: Record<string, string> = {}) {
  const byPath = new Map(files.map((p) => [p, new TFile(p)]));
  const vault = {
    getAbstractFileByPath: (p: string) => byPath.get(p) ?? null,
    getResourcePath: (f: TFile) => `app://local/${f.path}`,
  } as unknown as Vault;
  const app = {
    metadataCache: {
      getFirstLinkpathDest: (link: string) => {
        const target = linkTargets[link];
        return target ? byPath.get(target) ?? null : null;
      },
    },
  } as unknown as App;
  return new GalleryViewRenderer(app, vault);
}

function post(overrides: Partial<PostData>): PostData {
  return {
    platform: 'instagram',
    id: 'p1',
    url: 'https://www.instagram.com/p/abc/',
    filePath: NOTE,
    author: { name: 'Plant Studio', url: '' },
    content: { text: 'Fern corner' },
    media: [],
    metadata: { timestamp: new Date('2026-12-01') },
    ...overrides,
  } as PostData;
}

describe('GalleryViewRenderer.extractMediaItems', () => {
  it('resolves local, encoded, suffix-only and remote media like the post cards', () => {
    const renderer = setup(
      [NOTE, 'Media Files/ig/a 1.jpg', 'attachments/social-archives/clips/k/2.mp4', 'deep/attachments/x/3.jpg'],
      { 'attachments/x/3.jpg': 'deep/attachments/x/3.jpg' }
    );

    const items = renderer.extractMediaItems([
      post({
        media: [
          { type: 'image', url: 'Media%20Files/ig/a%201.jpg' },
          { type: 'video', url: 'attachments/social-archives/clips/k/2.mp4' },
          { type: 'image', url: 'attachments/x/3.jpg' },
          { type: 'image', url: 'https://scontent.cdninstagram.com/v/4.jpg' },
        ],
      }),
    ]);

    expect(items.map((i) => [i.type, i.mediaPath])).toEqual([
      ['image', 'Media Files/ig/a 1.jpg'],
      ['video', 'attachments/social-archives/clips/k/2.mp4'],
      ['image', 'deep/attachments/x/3.jpg'],
      ['image', 'https://scontent.cdninstagram.com/v/4.jpg'],
    ]);
    expect(items[0]?.src).toBe('app://local/Media Files/ig/a 1.jpg');
    expect(items[3]?.src).not.toBe('https://scontent.cdninstagram.com/v/4.jpg'); // proxied CDN
    expect(items[0]?.title).toBe('Plant - Fern');
    expect(items[0]?.author).toBe('Plant Studio');
  });

  it('keeps quoted media with its own author and platform, skips audio, missing files and repeats', () => {
    const renderer = setup([NOTE, 'm/q.jpg', 'm/own.jpg']);

    const items = renderer.extractMediaItems([
      post({
        media: [
          { type: 'image', url: 'm/own.jpg' },
          { type: 'audio', url: 'm/own.jpg' },
          { type: 'image', url: 'm/gone.jpg' },
        ],
        quotedPost: post({
          platform: 'x',
          author: { name: 'Quoted', url: '' },
          media: [{ type: 'image', url: 'm/q.jpg' }, { type: 'image', url: 'm/own.jpg' }],
        }),
      }),
    ]);

    expect(items.map((i) => [i.mediaPath, i.author, i.platform])).toEqual([
      ['m/own.jpg', 'Plant Studio', 'instagram'],
      ['m/q.jpg', 'Quoted', 'x'],
    ]);
  });

  it('applies the platform filter and the search query; skips posts without a note', () => {
    const renderer = setup([NOTE, 'm/a.jpg']);
    const posts = [
      post({ media: [{ type: 'image', url: 'm/a.jpg' }] }),
      post({ filePath: 'missing.md', media: [{ type: 'image', url: 'https://example.com/b.jpg' }] }),
    ];

    expect(renderer.extractMediaItems(posts)).toHaveLength(1);
    expect(renderer.extractMediaItems(posts, new Set(['x']))).toHaveLength(0);
    expect(renderer.extractMediaItems(posts, undefined, 'fern')).toHaveLength(1);
    expect(renderer.extractMediaItems(posts, undefined, 'cactus')).toHaveLength(0);
  });
});
