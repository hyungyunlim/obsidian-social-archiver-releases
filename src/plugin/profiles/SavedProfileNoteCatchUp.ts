/**
 * SavedProfileNoteCatchUp - writes the profile notes a plugin missed while
 * offline when the user saved an account (PRD accounts-authors §4.5).
 *
 * UI word "Account" = code word "profile" / `authorKey`. UI word "Author" =
 * the author note a profile note links to.
 *
 * Runs after AuthorProfileSyncService applies the full profile list, so author
 * notes exist first. Saved accounts only; an existing note is never rewritten,
 * at most given its missing author link. Quiet: one debug line, no Notice.
 *
 * Each save is handled once: the record (`authorKey → savedAt`, persisted in
 * settings) stops the catch-up from bringing back a note the user deleted or
 * moved. A re-save has a newer `savedAt` and writes again.
 */

import type { TFile } from 'obsidian';
import { API_ENDPOINT } from '../../types/settings';
import type { UserAuthorProfile } from '../../types/author-profile';
import type { WsProfileMetadata, WsProfileMetadataMessage } from '../realtime/RealtimeEventBridge';
import type { ProfileNoteWriter } from './ProfileNoteWriter';

/** authorKey → the `savedAt` whose note the catch-up already wrote or found. */
export interface SavedProfileNoteRecord {
  load(): Readonly<Record<string, string>> | undefined;
  save(record: Record<string, string>): Promise<void>;
}

export class SavedProfileNoteCatchUp {
  constructor(
    private readonly writer: Pick<ProfileNoteWriter, 'write' | 'linkAuthorNote'>,
    private readonly record: SavedProfileNoteRecord,
  ) {}

  /**
   * @param authorNotes author notes by authorKey from the apply pass, which may
   *        not be in MetadataCache yet
   */
  async run(profiles: UserAuthorProfile[], authorNotes?: ReadonlyMap<string, TFile>): Promise<void> {
    const handled = this.record.load() ?? {};
    // Rebuilt from the saved accounts only, so unsaved ones drop out of the record.
    const next: Record<string, string> = {};
    let written = 0;
    let linked = 0;
    const failures: Array<{ authorKey: string; error: string }> = [];

    for (const profile of profiles) {
      const message = toProfileMetadataMessage(profile);
      if (!message || !profile.savedAt) continue;
      const { authorKey, savedAt } = profile;
      try {
        const authorNote = authorNotes?.get(authorKey);
        const isNewSave = handled[authorKey] !== savedAt;
        if (isNewSave && await this.writer.write(message, { overwrite: false, authorNote })) written++;
        else if (await this.writer.linkAuthorNote(message, authorNote)) linked++;
        next[authorKey] = savedAt;
      } catch (error) {
        // Left as it was, so the next run retries this save.
        const previous = handled[authorKey];
        if (previous !== undefined) next[authorKey] = previous;
        failures.push({ authorKey, error: error instanceof Error ? error.message : String(error) });
      }
    }

    if (!sameRecord(handled, next)) {
      try {
        await this.record.save(next);
      } catch (error) {
        console.warn('[SavedProfileNoteCatchUp] Failed to persist the record:', error instanceof Error ? error.message : String(error));
      }
    }
    if (written > 0 || linked > 0) {
      console.debug(`[SavedProfileNoteCatchUp] wrote ${written}, linked ${linked} profile note(s)`);
    }
    if (failures.length > 0) {
      console.warn(`[SavedProfileNoteCatchUp] ${failures.length} profile note(s) failed`, failures.slice(0, 5));
    }
  }
}

function sameRecord(a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean {
  const keys = Object.keys(b);
  return Object.keys(a).length === keys.length && keys.every((key) => a[key] === b[key]);
}

/**
 * The event a save would have sent: mirrors workers
 * `AuthorProfileEvents.broadcastProfileMetadata`, so the catch-up writes the
 * same note. Null for an account that is not saved or has no handle or URL.
 */
export function toProfileMetadataMessage(profile: UserAuthorProfile): WsProfileMetadataMessage | null {
  if (!profile.savedAt || !profile.authorHandle || !profile.authorUrl) return null;

  const snapshot = profile.profileSnapshot;
  const r2Key = snapshot?.avatarR2Key ?? profile.fetchedAvatarR2Key;
  const metadata = Object.fromEntries(Object.entries({
    displayName: snapshot?.displayName ?? profile.displayNameOverride ?? profile.authorName,
    avatarUrl: r2Key ? `${API_ENDPOINT}/media/${r2Key}` : snapshot?.avatarUrl ?? profile.fetchedAvatarUrl,
    bio: snapshot?.bio,
    followers: snapshot?.followers,
    following: snapshot?.following,
    postsCount: snapshot?.postsCount,
    verified: snapshot?.verified,
  }).filter(([, value]) => value !== null && value !== undefined)) as WsProfileMetadata;

  return {
    platform: profile.platform,
    profileUrl: profile.authorUrl,
    handle: profile.authorHandle,
    authorKey: profile.authorKey,
    metadata,
  };
}
