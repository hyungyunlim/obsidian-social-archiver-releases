/**
 * AnnotationRenderer
 *
 * Single Responsibility: Convert UserNote[] and TextHighlight[] arrays into
 * a markdown string wrapped in HTML comment markers for the managed
 * "Mobile Annotations" block at the bottom of archived notes.
 *
 * This is a pure utility — no Obsidian API dependency, no network calls.
 * Vault-specific link resolution (mention token → wikilink) is delegated to
 * injected {@link MentionResolvers}; the renderer itself imports no Obsidian
 * API, so the resolvers carry the only vault coupling (wired in main.ts).
 */

import type { MediaMark, UserNote, TextHighlight } from '@/types/annotations';
import { convertInternalMentions, type MentionResolvers } from '@/utils/note-mentions';
import { formatMarkRange, marksForMedia } from '../vendor/highlight-core';

// ─── Constants ───────────────────────────────────────────

const ANNOTATIONS_START_MARKER = '<!-- social-archiver:annotations:start -->';
const ANNOTATIONS_END_MARKER = '<!-- social-archiver:annotations:end -->';

/**
 * Pass-through resolvers — used when the renderer is constructed without vault
 * resolvers (e.g. unit tests). With these, internal mention tokens degrade to
 * their plain anchor text rather than becoming wikilinks. Conversion stays a
 * deterministic, no-Obsidian-import pre-pass either way.
 */
const NO_OP_RESOLVERS: MentionResolvers = {
  resolveArchiveLink: (): string | null => null,
  resolveAuthorLink: (): string | null => null,
};

// ─── Helpers ─────────────────────────────────────────────

/**
 * Format an ISO 8601 timestamp as local time `YYYY-MM-DD HH:mm`.
 *
 * Uses `Date` directly without any library dependency. The formatting
 * intentionally matches the project's existing date patterns (e.g.,
 * `archived` / `lastModified` in YamlFrontmatter).
 */
function formatLocalTimestamp(isoString: string): string {
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return isoString; // Gracefully degrade for invalid input

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${minutes}`;
}

/**
 * Escape user-supplied text so it is safe inside an Obsidian callout block.
 *
 * Rules:
 * - Each line must be prefixed with `> ` to remain inside the blockquote.
 * - A leading `>` in raw content would create an unwanted nested blockquote;
 *   escape it with a zero-width space (U+200B) so the visual is preserved
 *   without breaking the callout structure.
 * - A line that is exactly `---` would be parsed as a horizontal rule;
 *   prefix it with a backslash to prevent that.
 *
 * The function does NOT strip or sanitise content further — the goal is
 * readability preservation.
 */
function escapeCalloutContent(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      // Escape leading `>` to avoid nested blockquote mis-parse
      let escaped = line.startsWith('>') ? `\u200B${line}` : line;
      // Escape bare horizontal rule on its own line
      if (/^-{3,}$/.test(escaped.trim())) {
        escaped = `\\${escaped}`;
      }
      return `> ${escaped}`;
    })
    .join('\n');
}

export interface PlaceNoteBinding {
  readonly locationId: string;
  readonly locationName: string;
}

function placeNoteMarker(noteId: string, locationId: string): string {
  return `<!-- social-archiver:place-note note-id="${encodeURIComponent(noteId)}" location-id="${encodeURIComponent(locationId)}" -->`;
}

function safePlaceLabel(value: string): string {
  return value.trim().replace(/\s+/gu, ' ').replace(/[[\]`*_]/gu, '\\$&');
}

/** The archive's media list, as far as mark rendering needs it. */
export type MarkMediaList = ReadonlyArray<{ readonly type: string; readonly duration?: number }>;

const isTimedMedia = (type: string | undefined): boolean => type === 'video' || type === 'audio';

/** `Video 2` = the archive's second video; `Media 3` when index 2 is not a video/audio item. */
function mediaMarkLabel(media: MarkMediaList, index: number): string {
  const type = media[index]?.type;
  if (!isTimedMedia(type)) return `Media ${index + 1}`;
  const nth = media.slice(0, index + 1).filter((item) => item.type === type).length;
  return `${type === 'audio' ? 'Audio' : 'Video'} ${nth}`;
}

/**
 * One list line per mark, by media then start: `- 1:23–1:45 · pink (play range) — note`
 * (`AnnotationBlockParser` reads it back for the timeline card).
 * Continuation lines of a multi-line note are indented so they stay inside the
 * list item. Marks made on a different file at that index (duration mismatch)
 * are left out, like every other client does via `marksForMedia`.
 */
function renderMediaMarkLines(
  marks: readonly MediaMark[],
  media: MarkMediaList,
  convertNote: (text: string) => string,
): string[] {
  const indices = [...new Set(marks.map((mark) => mark.mediaIndex))].sort((a, b) => a - b);
  const labelled = indices.length > 1 || media.filter((item) => isTimedMedia(item.type)).length > 1;
  return indices.flatMap((index) => {
    const prefix = labelled ? `${mediaMarkLabel(media, index)} · ` : '';
    return marksForMedia(marks, index, media[index]?.duration).map((mark) => {
      const color = mark.color ? ` · ${mark.color}` : '';
      const playRange = mark.trim && mark.end !== undefined ? ' (play range)' : '';
      const note = mark.note?.trim() ? ` — ${indentListContinuation(convertNote(mark.note.trim()))}` : '';
      return `- ${prefix}${formatMarkRange(mark)}${color}${playRange}${note}`;
    });
  });
}

/** Indent every line after the first so a multi-line note stays in its list item. */
function indentListContinuation(text: string): string {
  return text
    .split('\n')
    .map((line, i) => {
      if (i === 0) return line;
      // A bare `---` would turn the line above into a setext heading.
      return /^-{3,}$/.test(line.trim()) ? `  \\${line.trim()}` : `  ${line}`;
    })
    .join('\n');
}

// ─── Renderer ────────────────────────────────────────────

export class AnnotationRenderer {
  /**
   * Vault-aware resolvers used to rewrite `socialarchiver://` mention tokens
   * into Obsidian `[[wikilinks]]`. Injected so the renderer itself stays a pure
   * utility with NO Obsidian import — the resolvers (wired in main.ts) own all
   * vault/file lookups. Defaults to {@link NO_OP_RESOLVERS} so existing callers
   * and unit tests keep working (tokens degrade to plain text).
   */
  private readonly resolvers: MentionResolvers;

  constructor(resolvers: MentionResolvers = NO_OP_RESOLVERS) {
    this.resolvers = resolvers;
  }

  /**
   * Render notes and highlights into the managed annotation block string.
   *
   * Returns an empty string when there are no notes, highlights or media marks — the caller
   * (AnnotationSectionManager) will remove the managed block in that case.
   *
   * Mention tokens (`socialarchiver://archive/...`, `socialarchiver://author?...`)
   * embedded in note/highlight text are converted to wikilinks (or plain text
   * when unresolved) BEFORE callout escaping — see {@link convertInternalMentions}.
   * The conversion is confined to the rendered body block; the round-trip
   * `fm.comment` value (written by AnnotationSyncService) is NEVER converted.
   */
  render(params: {
    notes: UserNote[];
    highlights: TextHighlight[];
    /** Video/audio marks; `media` is the archive's media list they index into. */
    mediaMarks?: readonly MediaMark[];
    media?: MarkMediaList;
    sourcePath?: string;
    placeNoteBindings?: ReadonlyMap<string, PlaceNoteBinding>;
  }): string {
    const { notes, highlights } = params;
    const sourcePath = params.sourcePath ?? '';
    const markLines = renderMediaMarkLines(
      params.mediaMarks ?? [],
      params.media ?? [],
      (text) => convertInternalMentions(text, this.resolvers, sourcePath),
    );

    if (notes.length === 0 && highlights.length === 0 && markLines.length === 0) {
      return '';
    }

    const sections: string[] = [];

    // ── Highlights ──
    if (highlights.length > 0) {
      const sortedHighlights = [...highlights].sort((a, b) => {
        if (a.startOffset !== b.startOffset) return a.startOffset - b.startOffset;
        return a.createdAt.localeCompare(b.createdAt);
      });

      const highlightLines: string[] = [`### Highlights (${sortedHighlights.length})`, ''];

      sortedHighlights.forEach((h, idx) => {
        const number = idx + 1;
        const calloutLines: string[] = [
          `> [!quote]+ Highlight ${number} · ${h.color}`,
          escapeCalloutContent(convertInternalMentions(h.text, this.resolvers, sourcePath)),
        ];

        if (h.note && h.note.trim().length > 0) {
          calloutLines.push(`>`);
          // Escape every line, not just the first, so a multi-line note
          // stays inside the callout.
          calloutLines.push(escapeCalloutContent(`Note: ${convertInternalMentions(h.note.trim(), this.resolvers, sourcePath)}`));
        }

        calloutLines.push(`> Updated: ${formatLocalTimestamp(h.updatedAt)}`);

        highlightLines.push(calloutLines.join('\n'));
        highlightLines.push('');
      });

      // Remove trailing blank line added by last highlight
      if (highlightLines[highlightLines.length - 1] === '') {
        highlightLines.pop();
      }

      sections.push(highlightLines.join('\n'));
    }

    // ── Notes ──
    if (notes.length > 0) {
      const sortedNotes = [...notes].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

      const noteLines: string[] = [`### Notes (${sortedNotes.length})`, ''];

      sortedNotes.forEach((n) => {
        const timestamp = formatLocalTimestamp(n.createdAt);
        const placeBinding = params.placeNoteBindings?.get(n.id);
        const calloutLines: string[] = [
          ...(placeBinding
            ? [placeNoteMarker(n.id, placeBinding.locationId)]
            : []),
          `> [!note]+ ${placeBinding
            ? `Place note · ${safePlaceLabel(placeBinding.locationName)} · ${timestamp}`
            : timestamp}`,
          escapeCalloutContent(convertInternalMentions(n.content, this.resolvers, sourcePath)),
        ];
        noteLines.push(calloutLines.join('\n'));
        noteLines.push('');
      });

      // Remove trailing blank line
      if (noteLines[noteLines.length - 1] === '') {
        noteLines.pop();
      }

      sections.push(noteLines.join('\n'));
    }

    // ── Media marks ──
    if (markLines.length > 0) {
      sections.push([`### Media marks (${markLines.length})`, '', ...markLines].join('\n'));
    }

    // ── Assemble ──
    const body = [
      ANNOTATIONS_START_MARKER,
      '',
      '---',
      '',
      '## Mobile Annotations',
      '',
      sections.join('\n\n'),
      '',
      ANNOTATIONS_END_MARKER,
    ].join('\n');

    return body;
  }
}
