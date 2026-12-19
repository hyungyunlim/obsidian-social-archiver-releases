import { describe, it, expect, beforeEach } from 'vitest';
import { TagChipBar } from '@/components/timeline/filters/TagChipBar';
import { FilterSortManager } from '@/components/timeline/filters/FilterSortManager';
import type { TagWithCount } from '@/types/tag';
import type { PostData } from '@/types/post';

function tag(name: string, sortOrder: number): TagWithCount {
  return {
    id: name,
    name,
    color: null,
    sortOrder,
    createdAt: '',
    updatedAt: '',
    archiveCount: 1,
  } as TagWithCount;
}

function post(filePath: string, tags: string[]): PostData {
  return {
    platform: 'x',
    filePath,
    tags,
    metadata: { timestamp: new Date() },
  } as unknown as PostData;
}

const posts = [post('cat.md', ['cats']), post('dog.md', ['dogs']), post('bird.md', ['birds']), post('none.md', [])];

describe('TagChipBar multi-select', () => {
  let filter: FilterSortManager;
  let parent: HTMLElement;
  let bar: TagChipBar;

  const chip = (label: string): HTMLElement => {
    const found = Array.from(parent.querySelectorAll<HTMLElement>('.tcb-chip'))
      .find((el) => el.querySelector('span')?.textContent === label);
    if (!found) throw new Error(`no chip "${label}"`);
    return found;
  };
  const selectedLabels = (): string[] =>
    Array.from(parent.querySelectorAll<HTMLElement>('.tcb-chip'))
      .filter((el) => el.style.getPropertyValue('--tcb-font-weight') === '600')
      .map((el) => el.querySelector('span')?.textContent ?? '');
  const shown = (): string[] => filter.applyFiltersAndSort(posts).map((p) => p.filePath).sort();

  beforeEach(() => {
    filter = new FilterSortManager({ activeTab: 'all' });
    parent = createDiv();
    bar = new TagChipBar(
      () => filter.getFilterState(),
      (selectedTags, untaggedOnly) => filter.updateFilter({ selectedTags, untaggedOnly }),
    );
    bar.render(parent, [tag('cats', 0), tag('dogs', 1), tag('birds', 2)], 1);
  });

  it('adds and removes tags one click at a time, showing posts with any of them', () => {
    chip('cats').click();
    chip('dogs').click();
    expect(selectedLabels()).toEqual(['cats', 'dogs']);
    expect(shown()).toEqual(['cat.md', 'dog.md']);

    chip('cats').click();
    expect(selectedLabels()).toEqual(['dogs']);
    expect(shown()).toEqual(['dog.md']);
  });

  it('keeps Untagged and tags apart, and All clears everything', () => {
    chip('cats').click();
    chip('Untagged').click();
    expect(selectedLabels()).toEqual(['Untagged']);
    expect(shown()).toEqual(['none.md']);

    chip('birds').click();
    expect(selectedLabels()).toEqual(['birds']);
    expect(filter.getFilterState().untaggedOnly).toBe(false);

    chip('dogs').click();
    chip('All').click();
    expect(selectedLabels()).toEqual(['All']);
    expect(shown()).toEqual(['bird.md', 'cat.md', 'dog.md', 'none.md']);
  });

  it('shows a reset made elsewhere instead of a stale selection', () => {
    chip('cats').click();
    chip('dogs').click();
    filter.resetFilters({ activeTab: 'all' });
    bar.update([tag('cats', 0), tag('dogs', 1), tag('birds', 2)], 1);
    expect(selectedLabels()).toEqual(['All']);
  });
});
