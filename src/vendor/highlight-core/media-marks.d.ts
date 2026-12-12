/**
 * media-marks.ts — time-range marks on an archive's video/audio.
 *
 * One record covers three uses:
 *   - bookmark: `start` only (a moment) or `start`..`end` (a section), no note
 *   - feedback: the same with a `note`
 *   - trim:     `trim: true` on a range = play only that range. The media file
 *               is never changed; clients without trim support play it whole.
 *
 * Stored per archive as one JSON list (server table `user_archive_media_marks`,
 * API field `mediaMarks`, the whole list replaced on every write). Mobile and
 * desktop edit; the plugin and share-web only read.
 *
 * Times are seconds (float). `mediaIndex` is the index into `archive.media`;
 * `mediaDuration` is that item's duration when the mark was made, so a client
 * can drop marks whose media list changed underneath them (see
 * {@link marksForMedia}).
 */
/** Same palette as text highlights (server enum). */
export type MediaMarkColor = 'yellow' | 'green' | 'blue' | 'pink' | 'orange';
export interface MediaMark {
    /** Client-generated id (UUID), at most 50 chars. */
    id: string;
    /** Index into `archive.media`. */
    mediaIndex: number;
    /** Duration in seconds of that media item when the mark was made. */
    mediaDuration?: number;
    /** Seconds from the start, >= 0. */
    start: number;
    /** Seconds, > start. Absent = a single moment. */
    end?: number;
    /** Feedback text, at most {@link MEDIA_MARK_NOTE_MAX} chars. */
    note?: string;
    color?: MediaMarkColor;
    /** Play only this range. Needs `end`; at most one per `mediaIndex`. */
    trim?: boolean;
    /** ISO 8601. */
    createdAt: string;
    /** ISO 8601. */
    updatedAt: string;
}
export declare const MEDIA_MARKS_MAX = 200;
export declare const MEDIA_MARK_NOTE_MAX = 5000;
/** `83.4` → `1:23`, `3723` → `1:02:03`. Negative or non-finite → `0:00`. */
export declare function formatMarkTime(seconds: number): string;
/** `1:23` for a moment, `1:23–1:45` for a range (en dash). */
export declare function formatMarkRange(mark: Pick<MediaMark, 'start' | 'end'>): string;
/**
 * The marks of one media item, by start time. Pass the item's current
 * duration when known: marks made on a different file at that index are left
 * out (they stay stored; nothing deletes them).
 */
export declare function marksForMedia(marks: readonly MediaMark[] | null | undefined, mediaIndex: number, mediaDuration?: number): MediaMark[];
/** The play range of one media item, or null when it has none. */
export declare function trimRangeFor(marks: readonly MediaMark[] | null | undefined, mediaIndex: number, mediaDuration?: number): {
    start: number;
    end: number;
} | null;
/**
 * Add or replace (by id) one mark and return the new list. Turning `trim` on
 * clears it on the other marks of the same media item, so there is one play
 * range at most. The input list is not changed.
 */
export declare function upsertMediaMark(marks: readonly MediaMark[] | null | undefined, mark: MediaMark): MediaMark[];
/** Remove one mark by id and return the new list. */
export declare function removeMediaMark(marks: readonly MediaMark[] | null | undefined, id: string): MediaMark[];
//# sourceMappingURL=media-marks.d.ts.map