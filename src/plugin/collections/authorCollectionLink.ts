/**
 * An author can be linked to a collection (`autoCollectionId` on their stored
 * profile rows): the server then files every new archive of theirs into it.
 * Pure helpers; CollectionUiActions reads and writes the rows.
 */
import { normalizeAuthorName, normalizeAuthorUrl } from '../../services/AuthorDeduplicator';
import type { AuthorProfileUpsertInput, UserAuthorProfile } from '../../types/author-profile';
import type { Platform } from '../../types/post';

/** The author on the page. */
export interface CollectableAuthor {
  platform: Platform;
  authorName: string;
  authorUrl?: string | null;
  handle?: string | null;
}

const bareHandle = (handle?: string | null): string => (handle ?? '').trim().replace(/^@+/, '').toLowerCase();

/** Every stored row of this account, and of the accounts linked to it. */
export function authorProfileRows(profiles: readonly UserAuthorProfile[], author: CollectableAuthor): UserAuthorProfile[] {
  const url = author.authorUrl ? normalizeAuthorUrl(author.authorUrl, author.platform).url : '';
  const handle = bareHandle(author.handle);
  const own = profiles.filter((row) => {
    if (row.platform !== author.platform) return false;
    if (url && row.authorUrl && normalizeAuthorUrl(row.authorUrl, row.platform).url === url) return true;
    const rowHandle = bareHandle(row.authorHandle);
    if (handle && rowHandle) return handle === rowHandle;
    return normalizeAuthorName(row.authorName) === normalizeAuthorName(author.authorName);
  });
  const groupId = own.find((row) => row.creatorGroupId)?.creatorGroupId;
  return groupId ? profiles.filter((row) => row.creatorGroupId === groupId || own.includes(row)) : own;
}

/**
 * The upserts that link the author to `collectionId`, or end it with null. The
 * server overwrites every override it receives, so stored ones are sent again.
 */
export function authorCollectionPayloads(
  rows: readonly UserAuthorProfile[],
  author: CollectableAuthor,
  collectionId: string | null,
): AuthorProfileUpsertInput[] {
  if (rows.length === 0) {
    const url = author.authorUrl ? normalizeAuthorUrl(author.authorUrl, author.platform).url : '';
    return [{
      authorKey: `${author.platform}:${url ? `url:${url}` : `name:${normalizeAuthorName(author.authorName)}`}`,
      platform: author.platform,
      authorName: author.authorName,
      authorUrl: author.authorUrl || null,
      authorHandle: author.handle || null,
      autoCollectionId: collectionId,
    }];
  }
  return rows.map((row) => ({
    authorKey: row.authorKey,
    platform: row.platform,
    authorName: row.authorName,
    authorUrl: row.authorUrl ?? null,
    authorHandle: row.authorHandle ?? null,
    displayNameOverride: row.displayNameOverride ?? null,
    bioOverride: row.bioOverride ?? null,
    aliases: row.aliases,
    autoCollectionId: collectionId,
  }));
}
