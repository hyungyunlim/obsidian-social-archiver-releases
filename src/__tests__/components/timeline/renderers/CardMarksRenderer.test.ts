import { cardMarkMediaIndex, renderCardMarks } from '@/components/timeline/renderers/CardMarksRenderer';
import { MediaGalleryRenderer } from '@/components/timeline/renderers/MediaGalleryRenderer';
import type { CardMediaMark } from '@/types/annotations';
import type { Media, PostData } from '@/types/post';

vi.mock('obsidian', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('obsidian');
  return {
    ...actual,
    setIcon(element: HTMLElement, icon: string): void {
      element.dataset.icon = icon;
    },
  };
});

// Obsidian's `el.setText()`, which the carousel counter calls; test/setup.ts has no polyfill for it.
if (!('setText' in HTMLElement.prototype)) {
  Object.defineProperty(HTMLElement.prototype, 'setText', {
    configurable: true,
    writable: true,
    value(this: HTMLElement, text: string) {
      this.textContent = text;
    },
  });
}

const media: Media[] = [
  { type: 'image', url: 'attachments/a.jpg' },
  { type: 'video', url: 'attachments/b.mp4' },
  { type: 'video', url: 'attachments/c.mp4' },
];

function post(mediaMarks: CardMediaMark[]): PostData {
  return {
    platform: 'instagram',
    id: 'p1',
    url: 'https://www.instagram.com/p/x/',
    author: { name: 'a', url: 'https://www.instagram.com/a/' },
    content: { text: '' },
    media,
    metadata: { timestamp: '2026-12-12T00:00:00.000Z' },
    mediaMarks,
  };
}

describe('cardMarkMediaIndex', () => {
  it('finds the nth video or audio, a Media N item, or the one video', () => {
    expect(cardMarkMediaIndex({ media: { kind: 'video', n: 2 }, start: 0, trim: false }, media)).toBe(2);
    expect(cardMarkMediaIndex({ media: { kind: 'media', n: 1 }, start: 0, trim: false }, media)).toBe(0);
    expect(cardMarkMediaIndex({ start: 0, trim: false }, media)).toBe(1);
    expect(cardMarkMediaIndex({ start: 0, trim: false }, [{ type: 'audio', url: 'x.m4a' }])).toBe(0);
    expect(cardMarkMediaIndex({ media: { kind: 'video', n: 3 }, start: 0, trim: false }, media)).toBe(-1);
    expect(cardMarkMediaIndex({ media: { kind: 'media', n: 4 }, start: 0, trim: false }, media)).toBe(-1);
  });
});

describe('renderCardMarks', () => {
  const originalRaf = window.requestAnimationFrame;

  beforeEach(() => {
    window.requestAnimationFrame = (callback: FrameRequestCallback): number => {
      callback(0);
      return 1;
    };
  });

  afterEach(() => {
    window.requestAnimationFrame = originalRaf;
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  function renderCard(marks: CardMediaMark[]): HTMLElement {
    const contentArea = document.body.createDiv();
    const p = post(marks);
    new MediaGalleryRenderer((path) => path).render(contentArea, p.media, p);
    renderCardMarks(contentArea, p);
    return contentArea;
  }

  it('renders nothing without marks', () => {
    const contentArea = renderCard([]);
    expect(contentArea.querySelector('.pcr-marks-badge')).toBeNull();
    expect(contentArea.querySelector('.pcr-card-marks')).toBeNull();
  });

  it('puts a count badge on the media that opens the list of marks', () => {
    const contentArea = renderCard([
      { media: { kind: 'video', n: 1 }, start: 5, color: 'green', trim: false },
      { media: { kind: 'video', n: 2 }, start: 83, end: 105, color: 'pink', trim: true, note: 'too slow' },
    ]);

    const badge = contentArea.querySelector<HTMLButtonElement>('.mgr-carousel > .pcr-marks-badge')!;
    expect(badge.textContent).toBe('2');
    const list = contentArea.querySelector('.pcr-card-marks')!;
    expect(list.classList.contains('is-open')).toBe(false);

    badge.click();
    expect(list.classList.contains('is-open')).toBe(true);
    expect(badge.getAttribute('aria-expanded')).toBe('true');

    const rows = [...list.querySelectorAll('.pcr-card-mark')];
    expect(rows.map((row) => row.querySelector('.pcr-card-mark-time')?.textContent)).toEqual([
      'Video 1 · 0:05',
      'Video 2 · 1:23–1:45',
    ]);
    expect(rows[1]?.classList.contains('is-range')).toBe(true);
    expect(rows[1]?.getAttribute('data-color')).toBe('pink');
    expect(rows[1]?.querySelector('.pcr-card-mark-repeat')?.textContent).toBe('Repeat');
    expect(rows[1]?.querySelector('.pcr-card-mark-note')?.textContent).toBe('too slow');
  });

  it('a row brings its video to the front and plays it from the mark', () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    Element.prototype.scrollIntoView = vi.fn();
    const contentArea = renderCard([{ media: { kind: 'video', n: 2 }, start: 83, end: 105, trim: false }]);

    contentArea.querySelector<HTMLButtonElement>('.pcr-card-mark')!.click();

    const video = contentArea.querySelector<HTMLVideoElement>('video[src="attachments/c.mp4"]')!;
    expect(video.classList.contains('sa-hidden')).toBe(false);
    expect(video.currentTime).toBe(83);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('leaves out the video name when every mark is on one video', () => {
    const contentArea = renderCard([{ start: 61, trim: false }]);
    expect(contentArea.querySelector('.pcr-card-mark-time')?.textContent).toBe('1:01');
  });
});
