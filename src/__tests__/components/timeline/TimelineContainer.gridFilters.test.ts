/**
 * Gallery and mosaic apply the current filters (releases#61): a tag picked in
 * either grid used to do nothing until the user visited the timeline, because
 * the grids re-rendered a filteredPosts list nothing had recomputed. The
 * timeline's result count had the same gap: it kept the last full render's.
 */
import { describe, expect, it, vi } from 'vitest';
import { TimelineContainer } from '@/components/timeline/TimelineContainer';
import { FilterSortManager } from '@/components/timeline/filters/FilterSortManager';
import { GalleryViewRenderer } from '@/components/timeline/renderers/GalleryViewRenderer';
import type { PostData } from '@/types/post';

// Base classes the shared mock lacks; modules in TimelineContainer's import graph extend them.
vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Component: class {},
  ItemView: class {},
  AbstractInputSuggest: class {},
  BasesView: class {},
  PluginSettingTab: class {},
  setIcon: vi.fn(),
}));
// The import graph's only two Svelte files; neither renders on this path, and
// neither parses under vitest.
vi.mock('@/components/timeline/PostComposer.svelte', () => ({ default: {} }));
vi.mock('@/components/author-detail/AuthorProfileHeader.svelte', () => ({ default: {} }));

function makePost(filePath: string, overrides: Partial<PostData> = {}): PostData {
  return {
    platform: 'x',
    filePath,
    title: filePath,
    author: { name: 'Author', url: 'https://example.com' },
    content: { text: '' },
    media: [],
    metadata: { timestamp: new Date('2026-12-01') },
    ...overrides,
  } as unknown as PostData;
}

interface GridHarness {
  filteredPosts: PostData[];
  renderGalleryContent(): Promise<void>;
  renderMosaicContent: ReturnType<typeof vi.fn>;
}

/** A container with only what the grid render path reads; every list starts stale. */
function grid(viewMode: 'gallery' | 'mosaic', posts: PostData[], filter: FilterSortManager): GridHarness {
  const container = Object.create(TimelineContainer.prototype) as Record<string, unknown>;
  Object.assign(container, {
    viewMode,
    isSubscriptionViewActive: false,
    collectionMode: { isCollaborativeActive: () => false },
    filterSortManager: filter,
    posts,
    failedAttemptPosts: [],
    filteredPosts: [...posts],
    containerEl: createDiv(),
    app: {},
    vault: {},
    galleryGroupBy: 'none',
    renderMosaicContent: vi.fn(),
  });
  return container as unknown as GridHarness;
}

const cat = makePost('cat.md', { tags: ['cats'] });
const dog = makePost('dog.md', { tags: ['dogs'] });
const archivedCat = makePost('old-cat.md', { tags: ['old-cats'], archive: true });

describe('TimelineContainer grid filters (releases#61)', () => {
  it('mosaic renders only the posts of the tag just picked', async () => {
    const filter = new FilterSortManager({ activeTab: 'all' });
    const view = grid('mosaic', [cat, dog], filter);

    filter.updateFilter({ selectedTags: new Set(['cats']) });
    await view.renderGalleryContent();

    expect(view.renderMosaicContent).toHaveBeenCalledOnce();
    expect(view.filteredPosts.map((p) => p.filePath)).toEqual(['cat.md']);
  });

  it('gallery reads media only from the filtered posts, and nothing when none match', async () => {
    const extract = vi.spyOn(GalleryViewRenderer.prototype, 'extractMediaItems').mockReturnValue([]);
    const filter = new FilterSortManager({ activeTab: 'inbox' });
    const view = grid('gallery', [cat, dog, archivedCat], filter);

    filter.updateFilter({ selectedTags: new Set(['dogs']) });
    await view.renderGalleryContent();
    expect(extract).toHaveBeenLastCalledWith([dog]);

    // Every post with this tag is archived, so the inbox shows none; the gallery
    // used to fall back to the whole library here.
    filter.updateFilter({ selectedTags: new Set(['old-cats']) });
    await view.renderGalleryContent();
    expect(extract).toHaveBeenLastCalledWith([]);

    extract.mockRestore();
  });
});

describe('TimelineContainer result count', () => {
  it('follows a filter change made without a full render', async () => {
    const filter = new FilterSortManager({ activeTab: 'all' });
    const containerEl = document.body.createDiv();
    const view = Object.assign(Object.create(TimelineContainer.prototype) as Record<string, unknown>, {
      viewMode: 'timeline',
      isSubscriptionViewActive: false,
      collectionMode: { isCollaborativeActive: () => false, getActiveId: () => null },
      filterSortManager: filter,
      posts: [cat, dog],
      failedAttemptPosts: [],
      filteredPosts: [cat, dog],
      indexEntries: [],
      selectionMode: false,
      selectedPostPaths: new Set<string>(),
      containerEl,
      bulkSelectionContainer: containerEl.createDiv(),
      plugin: { settings: { enableLazyLoad: true } },
      renderPostsFeed: vi.fn(),
    }) as unknown as { updatePostsFeedIncremental(): Promise<void> };
    const count = (): string | null | undefined => containerEl.querySelector('.tc-selection-count-pill')?.textContent;

    filter.updateFilter({ selectedTags: new Set(['cats']) });
    await view.updatePostsFeedIncremental();
    expect(count()).toBe('1');

    filter.updateFilter({ selectedTags: new Set(['cats', 'dogs']) });
    await view.updatePostsFeedIncremental();
    expect(count()).toBe('2');

    containerEl.remove();
  });
});
