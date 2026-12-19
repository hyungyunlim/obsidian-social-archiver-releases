import type { TagWithCount } from '@/types/tag';

/** The tag part of a filter state: tag names (any match), or posts without a tag. */
export interface TagSelection {
  selectedTags: ReadonlySet<string>;
  untaggedOnly: boolean;
}

/**
 * TagChipBar - Horizontal scrollable tag chip bar for filtering
 *
 * Single Responsibility: Render tag chips and handle tag selection
 *
 * Several tags can be selected at once (a post matches when it has any of
 * them). "Untagged" and the tags exclude each other; "All" clears both.
 * The selection is read from the owner's filter state on every render, so a
 * reset elsewhere never leaves a stale chip highlighted.
 */
export class TagChipBar {
  private containerEl: HTMLElement | null = null;
  private currentTags: TagWithCount[] = [];
  private untaggedCount = 0;

  constructor(
    private readonly getSelection: () => TagSelection,
    private readonly onChange: (selectedTags: Set<string>, untaggedOnly: boolean) => void,
  ) {}

  /**
   * Render the tag chip bar into a parent element
   * Returns null if no tags exist
   */
  render(parent: HTMLElement, tags: TagWithCount[], untaggedCount = 0): HTMLElement | null {
    // Remove existing bar
    this.destroy();

    if (tags.length === 0) return null;

    this.currentTags = tags;
    this.untaggedCount = untaggedCount;

    this.containerEl = parent.createDiv({ cls: 'tag-chip-bar tcb-container' });

    this.renderChips();

    return this.containerEl;
  }

  /** Update tags and re-render chips in place (keeps container position) */
  update(tags: TagWithCount[], untaggedCount = 0): void {
    this.currentTags = tags;
    this.untaggedCount = untaggedCount;
    this.renderChips();
  }

  /** Destroy the component */
  destroy(): void {
    if (this.containerEl) {
      this.containerEl.remove();
      this.containerEl = null;
    }
  }

  /**
   * Re-render chips inside the existing container.
   * Updates visual selection state without recreating the container div.
   */
  private renderChips(): void {
    if (!this.containerEl) return;

    // Clear existing chips but keep the container in place
    this.containerEl.empty();

    const { selectedTags, untaggedOnly } = this.getSelection();

    // "All" chip
    this.renderChip(this.containerEl, {
      label: 'All',
      count: null,
      color: null,
      isSelected: selectedTags.size === 0 && !untaggedOnly,
      onClick: () => this.select(new Set(), false),
    });

    // "Untagged" chip (posts without any tag) — shown when such posts exist,
    // or while selected so the active filter can still be toggled off
    if (this.untaggedCount > 0 || untaggedOnly) {
      this.renderChip(this.containerEl, {
        label: 'Untagged',
        count: this.untaggedCount,
        color: null,
        isSelected: untaggedOnly,
        onClick: () => this.select(new Set(), !untaggedOnly),
      });
    }

    // Tag chips (sorted by sortOrder); a click adds or removes that one tag
    const sorted = [...this.currentTags].sort((a, b) => a.sortOrder - b.sortOrder);
    for (const tag of sorted) {
      const isSelected = selectedTags.has(tag.name);
      this.renderChip(this.containerEl, {
        label: tag.name,
        count: tag.archiveCount,
        color: tag.color,
        isSelected,
        onClick: () => {
          const next = new Set(selectedTags);
          if (isSelected) {
            next.delete(tag.name);
          } else {
            next.add(tag.name);
          }
          this.select(next, false);
        },
      });
    }
  }

  private select(selectedTags: Set<string>, untaggedOnly: boolean): void {
    this.onChange(selectedTags, untaggedOnly);
    this.renderChips();
  }

  private renderChip(
    parent: HTMLElement,
    options: {
      label: string;
      count: number | null;
      color: string | null;
      isSelected: boolean;
      onClick: () => void;
    }
  ): void {
    const chip = parent.createDiv({ cls: 'tag-chip tcb-chip' });

    const bgColor = options.isSelected && options.color
      ? options.color + '20' // 12% opacity
      : options.isSelected
        ? 'var(--interactive-accent)'
        : 'var(--background-secondary)';

    const textColor = options.isSelected && options.color
      ? options.color
      : options.isSelected
        ? 'var(--text-on-accent)'
        : 'var(--text-muted)';

    const borderColor = options.isSelected && options.color
      ? options.color + '40'
      : 'transparent';

    const hoverBg = options.isSelected ? bgColor : 'var(--background-modifier-hover)';

    chip.setCssProps({
      '--tcb-bg': bgColor,
      '--tcb-border': borderColor,
      '--tcb-color': textColor,
      '--tcb-font-weight': options.isSelected ? '600' : '500',
      '--tcb-hover-bg': hoverBg,
    });

    // Color dot (for tags with color, when not selected)
    if (options.color && !options.isSelected) {
      const dot = chip.createDiv({ cls: 'tcb-dot' });
      dot.setCssProps({ '--tcb-dot-bg': options.color });
    }

    // Label
    chip.createSpan({ text: options.label });

    // Count badge
    if (options.count !== null && options.count > 0) {
      chip.createSpan({ text: String(options.count), cls: 'tcb-count' });
    }

    // Click handler
    chip.addEventListener('click', () => {
      options.onClick();
    });
  }
}
