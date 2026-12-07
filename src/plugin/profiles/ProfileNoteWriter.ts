/**
 * ProfileNoteWriter - writes `type: profile` notes into `{archivePath}/Profiles/`.
 *
 * UI word "Account" = code word "profile" / `authorKey` (one platform profile).
 * UI word "Author" = the author note (`type: social-archiver-author`) a profile
 * note links to through `authorNote`, as post notes do.
 *
 * Callers: the `ws:profile_metadata` event (overwrite, as released plugins do)
 * and SavedProfileNoteCatchUp (write only when missing).
 *
 * Path (accounts-authors S2, owner decision 5): `Profile - @handle.md` when free
 * or holding this platform's profile note, otherwise
 * `Profile - @handle (Platform).md`. Released plugins keep overwriting the bare
 * name whatever its platform.
 */

import { getFrontMatterInfo, parseYaml, stringifyYaml } from 'obsidian';
import type { App, TFile } from 'obsidian';
import type { AuthorAvatarService } from '../../services/AuthorAvatarService';
import type { SocialArchiverSettings } from '../../types/settings';
import type { Platform } from '../../types/post';
import { DEFAULT_ARCHIVE_PATH } from '../../shared/constants';
import { getPlatformName } from '../../shared/platforms';
import { buildAuthorNoteWikilink, renderAuthorNoteLinkAlias } from '../../utils/author-note-links';
import { ensureFolderExists } from '../utils/ensureFolderExists';
import type { WsProfileMetadataMessage } from '../realtime/RealtimeEventBridge';

export interface ProfileNoteWriterDeps {
  app: App;
  settings: () => SocialArchiverSettings;
  authorAvatarService: () => AuthorAvatarService | undefined;
  /** The author note for an account key (AuthorNoteService.findNoteByKey). */
  findAuthorNote: (authorKey: string) => TFile | null;
}

export interface ProfileNoteWriteOptions {
  /** Replace an existing note (event path) instead of leaving it alone (catch-up). */
  overwrite: boolean;
  /** The author note when the caller already holds it: a fresh one may not be in MetadataCache yet. */
  authorNote?: TFile | null;
}

export class ProfileNoteWriter {
  constructor(private readonly deps: ProfileNoteWriterDeps) {}

  /** The written note, or null when it exists and `overwrite` is false. */
  async write(message: WsProfileMetadataMessage, options: ProfileNoteWriteOptions): Promise<TFile | null> {
    const { vault } = this.deps.app;
    const path = await this.resolvePath(message);
    const existing = vault.getFileByPath(path);
    if (existing && !options.overwrite) return null;

    const content = this.buildContent(message, {
      authorNote: this.authorNoteFor(message.authorKey, options.authorNote),
      localAvatarPath: await this.downloadAvatar(message),
    });

    if (existing) {
      await vault.process(existing, () => content);
      return existing;
    }

    await ensureFolderExists(this.deps.app, this.profilesFolder());
    try {
      return await vault.create(path, content);
    } catch (error) {
      // A concurrent catch-up created it first: the note exists, all a non-overwriting write wants.
      if (!options.overwrite && error instanceof Error && /already exists/i.test(error.message)) return null;
      throw error;
    }
  }

  /**
   * Adds `authorKey` and the author-note link to an existing profile note that
   * has no link yet. Frontmatter only; the body is never touched.
   * @returns true when the note was changed
   */
  async linkAuthorNote(message: WsProfileMetadataMessage, knownAuthorNote?: TFile | null): Promise<boolean> {
    const { authorKey } = message;
    const authorNote = this.authorNoteFor(authorKey, knownAuthorNote);
    if (!authorKey || !authorNote) return false;

    const file = this.deps.app.vault.getFileByPath(await this.resolvePath(message));
    if (!file) return false;
    const frontmatter = await this.readFrontmatter(file);
    if (!isProfileNoteOf(frontmatter, message.platform) || frontmatter?.authorNote) return false;

    const link = this.buildAuthorLink(message, authorNote);
    let changed = false;
    await this.deps.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      if (fm.authorNote) return;
      fm.authorKey ??= authorKey;
      fm.authorNote = link;
      changed = true;
    });
    return changed;
  }

  buildContent(
    message: WsProfileMetadataMessage,
    options: { authorNote?: TFile | null; localAvatarPath?: string | null } = {},
  ): string {
    const { metadata, handle, platform, profileUrl, authorKey } = message;
    const frontmatterObj: Record<string, unknown> = {
      type: 'profile',
      platform,
      handle,
      displayName: metadata.displayName || handle,
      profileUrl,
      crawledAt: new Date().toISOString(),
      tags: [`social/${platform}`, 'profile'],
    };
    if (metadata.bio) frontmatterObj.bio = metadata.bio.replace(/\n/g, ' ');
    if (metadata.followers !== undefined) frontmatterObj.followers = metadata.followers;
    if (metadata.following !== undefined) frontmatterObj.following = metadata.following;
    if (metadata.postsCount !== undefined) frontmatterObj.postsCount = metadata.postsCount;
    if (metadata.verified !== undefined) frontmatterObj.verified = metadata.verified;
    if (metadata.location) frontmatterObj.location = metadata.location;
    if (options.localAvatarPath) frontmatterObj.avatar = options.localAvatarPath;
    if (metadata.avatarUrl) frontmatterObj.avatarUrl = metadata.avatarUrl;
    if (authorKey) frontmatterObj.authorKey = authorKey;
    if (options.authorNote) frontmatterObj.authorNote = this.buildAuthorLink(message, options.authorNote);

    return `---\n${stringifyYaml(frontmatterObj)}---\n\n[Open Profile](${profileUrl})\n`;
  }

  async resolvePath(message: WsProfileMetadataMessage): Promise<string> {
    const folder = this.profilesFolder();
    const path = `${folder}/Profile - @${message.handle}.md`;
    const occupant = this.deps.app.vault.getFileByPath(path);
    if (!occupant || isProfileNoteOf(await this.readFrontmatter(occupant), message.platform)) return path;
    return `${folder}/Profile - @${message.handle} (${getPlatformName(message.platform as Platform)}).md`;
  }

  private profilesFolder(): string {
    return `${this.deps.settings().archivePath || DEFAULT_ARCHIVE_PATH}/Profiles`;
  }

  /** Same gate as a post note's `authorNote` link (ArchiveCompletionService.upsertAuthorNote). */
  private authorNoteFor(authorKey: string | undefined, known?: TFile | null): TFile | null {
    const settings = this.deps.settings();
    if (!authorKey || !settings.enableAuthorNotes || !settings.enableAuthorNoteLinks) return null;
    return known ?? this.deps.findAuthorNote(authorKey);
  }

  private buildAuthorLink(message: WsProfileMetadataMessage, authorNote: TFile): string {
    const alias = renderAuthorNoteLinkAlias(this.deps.settings().authorNoteLinkAliasFormat, {
      author: message.metadata.displayName || message.handle,
      handle: message.handle,
      platform: message.platform as Platform,
    });
    return buildAuthorNoteWikilink(authorNote.path, alias);
  }

  private async downloadAvatar(message: WsProfileMetadataMessage): Promise<string | null> {
    const settings = this.deps.settings();
    const avatarService = this.deps.authorAvatarService();
    if (!settings.downloadAuthorAvatars || !avatarService || !message.metadata.avatarUrl) return null;
    try {
      return await avatarService.downloadAndSaveAvatar(
        message.metadata.avatarUrl,
        message.platform as Platform,
        message.handle,
        settings.overwriteAuthorAvatar,
      );
    } catch {
      return null; // Continue without avatar
    }
  }

  private async readFrontmatter(file: TFile): Promise<Record<string, unknown> | null> {
    const cached = this.deps.app.metadataCache.getFileCache(file)?.frontmatter;
    if (cached) return cached;
    // MetadataCache can lag a fresh file or a vault still indexing at startup: read it rather than guess.
    const info = getFrontMatterInfo(await this.deps.app.vault.cachedRead(file));
    if (!info.exists) return null;
    try {
      const parsed: unknown = parseYaml(info.frontmatter);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
}

function isProfileNoteOf(frontmatter: Record<string, unknown> | null, platform: string): boolean {
  return frontmatter?.type === 'profile'
    && typeof frontmatter.platform === 'string'
    && frontmatter.platform.toLowerCase() === platform.toLowerCase();
}
