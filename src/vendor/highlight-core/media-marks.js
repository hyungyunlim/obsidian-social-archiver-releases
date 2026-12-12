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
export const MEDIA_MARKS_MAX = 200;
export const MEDIA_MARK_NOTE_MAX = 5000;
/** `83.4` → `1:23`, `3723` → `1:02:03`. Negative or non-finite → `0:00`. */
export function formatMarkTime(seconds) {
    const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
/** `1:23` for a moment, `1:23–1:45` for a range (en dash). */
export function formatMarkRange(mark) {
    const start = formatMarkTime(mark.start);
    return mark.end === undefined ? start : `${start}–${formatMarkTime(mark.end)}`;
}
/** Same media item if both durations are known and within 1 s or 2 %. */
function sameDuration(markDuration, mediaDuration) {
    if (!markDuration || !mediaDuration)
        return true;
    return Math.abs(markDuration - mediaDuration) <= Math.max(1, mediaDuration * 0.02);
}
/**
 * The marks of one media item, by start time. Pass the item's current
 * duration when known: marks made on a different file at that index are left
 * out (they stay stored; nothing deletes them).
 */
export function marksForMedia(marks, mediaIndex, mediaDuration) {
    return (marks ?? [])
        .filter((mark) => mark.mediaIndex === mediaIndex && sameDuration(mark.mediaDuration, mediaDuration))
        .sort((a, b) => a.start - b.start || (a.end ?? a.start) - (b.end ?? b.start));
}
/** The play range of one media item, or null when it has none. */
export function trimRangeFor(marks, mediaIndex, mediaDuration) {
    const trim = marksForMedia(marks, mediaIndex, mediaDuration).find((mark) => mark.trim && mark.end !== undefined && mark.end > mark.start);
    return trim ? { start: trim.start, end: trim.end } : null;
}
/**
 * Add or replace (by id) one mark and return the new list. Turning `trim` on
 * clears it on the other marks of the same media item, so there is one play
 * range at most. The input list is not changed.
 */
export function upsertMediaMark(marks, mark) {
    const rest = (marks ?? []).filter((m) => m.id !== mark.id);
    const cleared = mark.trim
        ? rest.map((m) => {
            if (!m.trim || m.mediaIndex !== mark.mediaIndex)
                return m;
            const { trim: _trim, ...untrimmed } = m;
            return { ...untrimmed, updatedAt: mark.updatedAt };
        })
        : rest;
    return [...cleared, mark];
}
/** Remove one mark by id and return the new list. */
export function removeMediaMark(marks, id) {
    return (marks ?? []).filter((m) => m.id !== id);
}
//# sourceMappingURL=media-marks.js.map