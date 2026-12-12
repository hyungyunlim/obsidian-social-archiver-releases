/**
 * CardMarksRenderer
 *
 * Single Responsibility: a timeline card's video marks (desktop/mobile card
 * parity). A badge on the card's media shows the count and opens a read-only
 * list at the card's bottom: one row per mark (its color in its shape, the
 * time, "Repeat" on the play range, the note). A row brings that video to the
 * front of the carousel and plays it from the mark. Marks are made and edited
 * in the mobile and desktop apps; the card never applies the play range.
 */

import { setIcon } from 'obsidian';
import type { CardMediaMark } from '../../../types/annotations';
import type { Media, PostData } from '../../../types/post';
import { formatMarkRange } from '../../../vendor/highlight-core';
import { showGalleryItem } from './MediaGalleryRenderer';

/**
 * The index in the note's media list a mark belongs to: `Video 2` = the second
 * video, `Media 3` = the third item, no name = the post's one video (or audio).
 * -1 when the note has no such item.
 */
export function cardMarkMediaIndex(mark: CardMediaMark, media: readonly Pick<Media, 'type'>[]): number {
  if (mark.media?.kind === 'media') return mark.media.n <= media.length ? mark.media.n - 1 : -1;
  const kind = mark.media?.kind ?? (media.some((item) => item.type === 'video') ? 'video' : 'audio');
  const nth = mark.media?.n ?? 1;
  let seen = 0;
  for (let i = 0; i < media.length; i++) {
    if (media[i]?.type === kind && ++seen === nth) return i;
  }
  return -1;
}

function mediaLabel(media: NonNullable<CardMediaMark['media']>): string {
  return `${media.kind[0]?.toUpperCase() ?? ''}${media.kind.slice(1)} ${media.n}`;
}

/** Play the card's video (or audio) from the mark, switching the carousel to it first. */
function playMark(contentArea: HTMLElement, post: PostData, mark: CardMediaMark): void {
  const index = cardMarkMediaIndex(mark, post.media);
  const item = (index >= 0 ? showGalleryItem(contentArea, index) : null)
    ?? contentArea.querySelector<HTMLElement>('.local-video-container');
  const player = (item?.matches('video, audio') ? item : item?.querySelector('video, audio')) as HTMLMediaElement | null | undefined;
  if (!player) return;
  player.currentTime = mark.start;
  void player.play().catch(() => undefined);
  player.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/**
 * Add the marks badge to the card's media and the (closed) marks list at the
 * end of `contentArea`. Nothing when the post has no marks or the card shows
 * none of its media (embedded archive, inline article images).
 */
export function renderCardMarks(contentArea: HTMLElement, post: PostData): void {
  const marks = post.mediaMarks ?? [];
  if (marks.length === 0) return;
  const host = contentArea.querySelector<HTMLElement>(':scope > .mgr-carousel')
    ?? contentArea.querySelector<HTMLElement>('.local-video-container');
  if (!host) return;

  const list = contentArea.createEl('ul', { cls: 'pcr-card-marks', attr: { 'aria-label': 'Marks' } });
  const badge = host.createEl('button', {
    cls: 'pcr-marks-badge',
    attr: { type: 'button', 'aria-label': `Marks (${marks.length})`, 'aria-expanded': 'false', title: 'Marks' },
  });
  host.addClass('pcr-marks-host');
  setIcon(badge.createSpan({ cls: 'pcr-marks-badge-icon' }), 'bookmark-plus');
  badge.createSpan({ text: marks.length > 99 ? '99+' : String(marks.length) });
  badge.addEventListener('click', (event) => {
    event.stopPropagation();
    const open = list.classList.toggle('is-open');
    badge.classList.toggle('is-open', open);
    badge.setAttribute('aria-expanded', String(open));
  });

  const severalMedia = new Set(marks.map((mark) => (mark.media ? mediaLabel(mark.media) : ''))).size > 1;
  for (const mark of marks) {
    const range = formatMarkRange(mark);
    const row = list.createEl('li').createEl('button', {
      cls: mark.end === undefined ? 'pcr-card-mark' : 'pcr-card-mark is-range',
      attr: { type: 'button', 'aria-label': `Play from ${range}`, 'data-color': mark.color ?? 'none' },
    });
    row.createSpan({ cls: 'pcr-card-mark-glyph', attr: { 'aria-hidden': 'true' } });
    row.createSpan({
      cls: 'pcr-card-mark-time',
      text: severalMedia && mark.media ? `${mediaLabel(mark.media)} · ${range}` : range,
    });
    if (mark.trim) row.createSpan({ cls: 'pcr-card-mark-repeat', text: 'Repeat' });
    if (mark.note) row.createSpan({ cls: 'pcr-card-mark-note', text: mark.note });
    row.addEventListener('click', (event) => {
      event.stopPropagation();
      playMark(contentArea, post, mark);
    });
  }
}
