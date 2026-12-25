import type { Platform } from './post';

export interface UserAuthorProfile {
  authorKey: string;
  platform: Platform;
  authorName: string;
  authorUrl?: string | null;
  authorHandle?: string | null;
  displayNameOverride?: string | null;
  bioOverride?: string | null;
  fetchedBio?: string | null;
  fetchedBioUpdatedAt?: string | null;
  fetchedBioSource?: string | null;
  fetchedAvatarUrl?: string | null;
  fetchedAvatarR2Key?: string | null;
  fetchedAvatarUpdatedAt?: string | null;
  avatarPreservationStatus?: string | null;
  /** Same non-null value on N profiles = same cross-platform creator. */
  creatorGroupId?: string | null;
  starredAt?: string | null;
  /** The collection the server files this author's new archives into. It may be deleted since. */
  autoCollectionId?: string | null;
  /** Set only when the user saved this account ("Save profile"). Null = not saved. */
  savedAt?: string | null;
  /** Newest snapshot. `savedAt && !profileSnapshot` = the snapshot could not be taken. */
  profileSnapshot?: AuthorProfileSnapshot | null;
  aliases: string[];
  updatedAt: string;
}

/** What a saved profile looked like (server `profile_snapshot_json`). Null = the source does not give it. */
export interface AuthorProfileSnapshot {
  displayName: string | null;
  bio: string | null;
  avatarUrl: string | null;
  avatarR2Key: string | null;
  followers: number | null;
  following: number | null;
  postsCount: number | null;
  verified: boolean | null;
  capturedAt: string;
}

export interface AuthorProfileUpsertInput {
  authorKey: string;
  platform: Platform;
  authorName: string;
  authorUrl?: string | null;
  authorHandle?: string | null;
  displayNameOverride?: string | null;
  bioOverride?: string | null;
  aliases?: string[];
  /**
   * Creator group link. Absent = keep the server value, explicit null =
   * clear (unlink), string = set — the server upsert is presence-gated.
   */
  creatorGroupId?: string | null;
  /** Same gate: absent = keep, null = stop filing new archives, id = file them there. */
  autoCollectionId?: string | null;
}

export interface AuthorProfileSystemUpsertInput {
  authorKey: string;
  platform: Platform;
  authorName: string;
  authorUrl?: string | null;
  authorHandle?: string | null;
  fetchedBio?: string | null;
  fetchedBioSource?: string | null;
  fetchedBioUpdatedAt?: string | null;
  fetchedAvatarUrl?: string | null;
  fetchedAvatarUpdatedAt?: string | null;
}
