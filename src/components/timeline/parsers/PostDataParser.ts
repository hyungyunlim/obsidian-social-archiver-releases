import { TFile, type TAbstractFile, type Vault, type App } from 'obsidian';
import type { PostData, Comment, Media, MultiLangTranscript, TranscriptEntry, TranscriptTabSource } from '../../../types/post';
import type { YamlFrontmatter } from '../../../types/archive';
import { ArchiveLocationSchema, type ArchiveLocation } from '../../../types/archive-location';
import { LocationBodyBlock } from '../../../services/markdown/LocationBodyBlock';
import { ProductBodyBlock } from '../../../services/markdown/ProductBodyBlock';
import { isRssBasedPlatform } from '../../../constants/rssPlatforms';
import { detectMediaType, isImageUrl, isVideoUrl, isAudioUrl } from '../../../utils/mediaType';
import { PostIndexService, type PostIndexEntry } from '../../../services/PostIndexService';
import type { Platform } from '@shared/platforms/types';
import {
  parseSectionSegments,
  parseTranscriptSections,
  resolveNoteTranscriptLanguages,
  withSectionLanguages,
  type TranscriptSection,
} from '../../../services/markdown/TranscriptSectionManager';
import { TRANSCRIPT_HEADER_REGEX, knownTranscriptLanguage } from '../../../constants/languages';
import { parseAnnotationBlock } from '../../../services/markdown/AnnotationBlockParser';
import { parseLinkedArchivesBlock } from '../../../services/markdown/LinkedArchivesBlockParser';
import { firstArchivePerUrl, splitEmbeddedArchiveBlocks } from '../../../services/markdown/EmbeddedArchiveBlocks';
import { mergeTagListsCaseInsensitive } from '../../../utils/tags';
import { SentinelMediaRegionManager } from '../../../plugin/realtime/SentinelMediaRegionManager';
import { isLocalOnlyFrontmatter } from '../../../plugin/sync/localOnlyNoteGuard';
import { extractTrailingReaderChatSection } from '../../../utils/reader-chat-section';
import {
  IMPORT_MODE_FRONTMATTER_KEY,
  IMPORT_SOURCE_FRONTMATTER_KEY,
} from '../../../services/import/local/LocalArchiveScanner';
import { PLATFORM_DEFINITIONS, isWebLanePlatform } from '@/shared/platforms';
import { decodePathFromMarkdownLink } from '@/utils/url';
import { isComposedPostNote, readCoAuthors } from '@/utils/composedPostNote';
import { readComposedNote } from '@/plugin/sync/composed/composedNote';

/**
 * Vault folder node with children (Obsidian internal structure)
 */
interface VaultFolder extends TAbstractFile {
  children: TAbstractFile[];
}

/**
 * Extended frontmatter with all possible custom fields not in base YamlFrontmatter type.
 * YamlFrontmatter has [key: string]: unknown index signature, so all custom fields
 * are accessible via string indexing. This type alias documents them explicitly.
 */
type ExtendedFrontmatter = YamlFrontmatter;

const SERVER_ARCHIVE_ID_FRONTMATTER_KEY = 'social_archiver_server_archive_id';

function readFrontmatterStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function readArchiveLocations(value: unknown): readonly ArchiveLocation[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const locations = value
    .map((item) => ArchiveLocationSchema.safeParse(item))
    .filter((item) => item.success)
    .map((item) => item.data);
  return locations.length > 0 ? locations : undefined;
}

function readPostContentType(value: unknown): PostData['contentType'] {
  switch (value) {
    case 'post':
    case 'article':
    case 'timeline':
    case 'note':
    case 'meeting-note':
    case 'audio-note':
      return value;
    default:
      return undefined;
  }
}

// An embedded archive's visible `### Youtube - handle` header predates the
// hidden `<!-- Embedded: … -->` one and exists only for the platforms of that
// time, named by capitalized id.
const LEGACY_EMBED_PLATFORMS = 'Facebook|Instagram|X|Linkedin|Tiktok|Threads|Youtube|Reddit|Post|Pinterest|Substack|Tumblr|Mastodon|Bluesky';
const LEGACY_EMBED_HEADER = new RegExp(`^\\s*### (${LEGACY_EMBED_PLATFORMS})\\s*-\\s*(.+)`, 'i');
const EMBED_HEADERS = new RegExp(`^\\s*(?:### (?:${LEGACY_EMBED_PLATFORMS})\\s*-\\s*.+?\\n+|(?:<!--\\s*Embedded:[^\\n]*?-->\\s*)+)`, 'i');
// The hidden header, or the last of the copies earlier re-saves stacked above
// it: that one is the original, with the real platform name and handle.
const HIDDEN_EMBED_HEADER = /^\s*(?:<!--\s*Embedded:[^\n]*?-->\s*)*<!--\s*Embedded:[ \t]*(.+?) - ([^\n]*?)[ \t]*-->/;

// A Pinterest board's header name, and the first words an earlier parser cut
// multi-word platform names down to, which the notes it re-saved still carry.
const EMBED_PLATFORM_ALIASES: Record<string, Platform> = {
  'pinterest board': 'pinterest',
  google: 'googlemaps',
  kakao: 'kakaomap',
  webtoon: 'webtoons',
  user: 'post',
};

/**
 * The platform an embedded archive's header or metadata line names: its
 * display name ("Google Maps"), its id, or the capitalized id older notes use.
 */
function embedPlatformFromName(name: string | undefined): Platform | undefined {
  const key = name?.trim().toLowerCase();
  if (!key) return undefined;
  return EMBED_PLATFORM_ALIASES[key]
    ?? Object.values(PLATFORM_DEFINITIONS).find((def) => def.id === key || def.displayName.toLowerCase() === key)?.id;
}

function isArchiveMediaNoteContentType(contentType: PostData['contentType']): boolean {
  return contentType === 'meeting-note' || contentType === 'audio-note';
}

function shouldTreatAsAudioMediaNoteAttachment(
  media: ParsedMediaItem,
  contentType: PostData['contentType']
): boolean {
  if (!isArchiveMediaNoteContentType(contentType)) return false;
  return media.type === 'audio' || media.type === 'video' || isAudioUrl(media.url) || isVideoUrl(media.url);
}

/**
 * Media item used during internal parsing before dedup/resolve
 */
interface ParsedMediaItem {
  type: 'image' | 'video' | 'audio' | 'document';
  url: string;
  altText?: string;
}

interface ParsedCommentHeader {
  depth: number;
  username: string;
  url: string;
  timestamp?: string;
  likes?: number;
  /** Round-tripped pin time from the `<!--sa-pin:ISO-->` header marker (R3). */
  pinnedAt?: string;
}

interface ParsedCommentEntry {
  depth: number;
  comment: Comment;
  contentLines: string[];
}

/**
 * PostDataParser - Handles parsing of archived posts from vault files
 * Single Responsibility: Parse markdown files into PostData objects
 *
 * Performance optimization: Uses MetadataCache and cachedRead() for better performance
 */
export class PostDataParser {
  constructor(
    private vault: Vault,
    private app?: App // Optional for backward compatibility, but recommended for performance
  ) {}

  /**
   * Load all posts from the specified archive path
   * Uses direct folder traversal to ensure all files are found,
   * including preliminary documents that might not be in MetadataCache yet
   *
   * Performance optimization: Uses batch processing with Promise.all() for parallel file parsing
   */
  async loadFromVault(archivePath: string): Promise<PostData[]> {
    // Get the archive folder
    const archiveFolder = this.vault.getFolderByPath(archivePath);
    if (!archiveFolder) {
      return [];
    }

    // Collect all markdown files first
    const allFiles: TFile[] = [];
    const collectFiles = (folder: VaultFolder): void => {
      for (const child of folder.children) {
        const childAsFolder = child as VaultFolder;
        if (childAsFolder.children) {
          // It's a folder, recurse
          collectFiles(childAsFolder);
        } else {
          if (child instanceof TFile && child.extension === 'md') {
            allFiles.push(child);
          }
        }
      }
    };
    collectFiles(archiveFolder);

    // Batch process files in parallel using Promise.all() for better performance
    // This leverages MetadataCache and cachedRead() optimizations
    const BATCH_SIZE = 50; // Process 50 files at a time to avoid overwhelming the system
    const loadedPosts: PostData[] = [];

    for (let i = 0; i < allFiles.length; i += BATCH_SIZE) {
      const batch = allFiles.slice(i, i + BATCH_SIZE);
      const batchResults = await Promise.all(
        batch.map(async (file) => {
          try {
            return await this.parseFile(file);
          } catch {
            return null; // Silent fail
          }
        })
      );

      // Filter out null results and add to loaded posts
      loadedPosts.push(...batchResults.filter((post): post is PostData => post !== null));
    }

    return loadedPosts;
  }

  /**
   * Parse a single file into PostData
   * Public to allow re-loading posts after save
   */
  public async parseFile(file: TFile): Promise<PostData | null> {
    try {
      // Use cachedRead for better performance (display-only purpose)
      // Falls back to vault.read if cache is stale
      const rawContent = await this.vault.cachedRead(file);
      // Attached-place `locations` live in a hidden `%% sa:locations %%` body
      // block (Obsidian can't render an object-array frontmatter property).
      // Parse it out, then strip it so it never appears in content.text / shares.
      const bodyLocations = LocationBodyBlock.parse(rawContent);
      const withoutLocations = bodyLocations ? LocationBodyBlock.strip(rawContent) : rawContent;
      // Same deal for the commerce snapshot — a nested object, so it rides in
      // `%% sa:product %%` rather than frontmatter. Strip unconditionally: a
      // block that failed to parse must still not leak into the rendered body.
      const bodyProduct = ProductBodyBlock.parse(withoutLocations);
      const content = ProductBodyBlock.has(withoutLocations)
        ? ProductBodyBlock.strip(withoutLocations)
        : withoutLocations;

      // Try to use MetadataCache for frontmatter if available
      let frontmatter: ExtendedFrontmatter | null = null;
      if (this.app?.metadataCache) {
        const cache = this.app.metadataCache.getFileCache(file);
        if (cache?.frontmatter) {
          // A copy: the stale-field merge below must not write into Obsidian's cache.
          frontmatter = { ...cache.frontmatter } as ExtendedFrontmatter;
        }
      }

      // Check if MetadataCache might be stale (missing fields that exist in content)
      // Only do manual parsing when needed for performance
      const needsManualParsing = frontmatter && (
        (!frontmatter['linkPreviews'] && content.includes('linkPreviews:')) ||
        (!frontmatter['processedUrls'] && content.includes('processedUrls:')) ||
        (!frontmatter['downloadedUrls'] && content.includes('downloadedUrls:')) ||
        (!frontmatter['transcribedUrls'] && content.includes('transcribedUrls:')) ||
        // Large Media Guard fields (prd-large-media-guard.md)
        (!frontmatter['mediaSourceUrls'] && content.includes('mediaSourceUrls:')) ||
        (frontmatter['mediaDetached'] === undefined && content.includes('mediaDetached:')) ||
        (frontmatter['mediaPromptSuppressed'] === undefined && content.includes('mediaPromptSuppressed:'))
      );

      if (needsManualParsing || !frontmatter) {
        const parsedFrontmatter = this.parseFrontmatter(content);

        if (frontmatter && parsedFrontmatter) {
          // Merge missing fields from parsed frontmatter
          if (!frontmatter['linkPreviews'] && parsedFrontmatter['linkPreviews']) {
            frontmatter['linkPreviews'] = parsedFrontmatter['linkPreviews'];
          }
          if (!frontmatter['processedUrls'] && parsedFrontmatter['processedUrls']) {
            frontmatter['processedUrls'] = parsedFrontmatter['processedUrls'];
          }
          if (!frontmatter['downloadedUrls'] && parsedFrontmatter['downloadedUrls']) {
            frontmatter['downloadedUrls'] = parsedFrontmatter['downloadedUrls'];
          }
          if (!frontmatter['transcribedUrls'] && parsedFrontmatter['transcribedUrls']) {
            frontmatter['transcribedUrls'] = parsedFrontmatter['transcribedUrls'];
          }
          if (!frontmatter['mediaSourceUrls'] && parsedFrontmatter['mediaSourceUrls']) {
            frontmatter['mediaSourceUrls'] = parsedFrontmatter['mediaSourceUrls'];
          }
          if (frontmatter['mediaDetached'] === undefined && parsedFrontmatter['mediaDetached'] !== undefined) {
            frontmatter['mediaDetached'] = parsedFrontmatter['mediaDetached'];
          }
          if (frontmatter['mediaPromptSuppressed'] === undefined && parsedFrontmatter['mediaPromptSuppressed'] !== undefined) {
            frontmatter['mediaPromptSuppressed'] = parsedFrontmatter['mediaPromptSuppressed'];
          }
        } else if (!frontmatter) {
          frontmatter = parsedFrontmatter;
        }
      }

      if (!frontmatter || !frontmatter.platform) {
        return null;
      }

      // Skip author note files (type: 'social-archiver-author')
      if (frontmatter['type'] === 'social-archiver-author') {
        return null;
      }

      // Check if this is a profile-only document (type: profile)
      const isProfileDocument = frontmatter['type'] === 'profile';

      // For profile documents, parse and return profile-specific data
      if (isProfileDocument) {
        return this.parseProfileDocument(file, frontmatter, content);
      }

      // Validate platform: 'post' data
      if (frontmatter.platform === 'post') {
        if (!this.validateUserPost(frontmatter)) {
          return null;
        }
      }
      // Composed posts show their text as written (headings, remote inline
      // images, trailing quote refs); extractContentText would drop a leading
      // heading or image. Non-composed notes keep extractContentText (the
      // migration's legacy fingerprint depends on it).
      const isComposedPost = isComposedPostNote(frontmatter);
      const coAuthors = isComposedPost ? readCoAuthors(frontmatter) : [];
      const contentText = isComposedPost
        ? readComposedNote(content, { keepHighlights: true }).text
        : this.extractContentText(content);
      const snippet = frontmatter.platform === 'threads' ? this.extractSnippet(content) : undefined;
      const metadata = this.extractMetadata(content);

      // Try to extract media from MetadataCache first for better performance
      let mediaUrls: string[] = [];
      if (this.app?.metadataCache) {
        const app = this.app;
        const cache = app.metadataCache.getFileCache(file);
        if (cache?.embeds && cache.embeds.length > 0) {
          // Find section boundaries to exclude media from quoted posts and embedded archives
          // MetadataCache returns ALL embeds in the file without section awareness
          const sharedPostIdx = content.indexOf('## 🔗 Shared Post');
          const rebloggedPostIdx = content.indexOf('## 🔄 Reblogged Post');
          const embeddedArchivesIdx = content.search(/## (?:📦 )?Referenced Social Media Posts/);
          const excludeAfter = Math.min(
            sharedPostIdx >= 0 ? sharedPostIdx : Infinity,
            rebloggedPostIdx >= 0 ? rebloggedPostIdx : Infinity,
            embeddedArchivesIdx >= 0 ? embeddedArchivesIdx : Infinity
          );

          // Extract media paths from cache.embeds (images and videos only)
          // Use getFirstLinkpathDest to resolve filename to full vault path
          mediaUrls = cache.embeds
            .filter(embed => {
              // Exclude embeds that appear inside quoted post or embedded archives sections
              if (excludeAfter !== Infinity && embed.position.start.offset >= excludeAfter) {
                return false;
              }
              return true;
            })
            .map(embed => {
              // Resolve the link to actual file path using Obsidian's link resolution
              const linkedFile = app.metadataCache.getFirstLinkpathDest(embed.link, file.path);
              if (linkedFile?.path) {
                return linkedFile.path;
              }
              // Fallback: search vault for file by name (MetadataCache may not be indexed yet)
              const allFiles = app.vault.getFiles();
              const foundFile = allFiles.find(f => f.name === embed.link || f.path.endsWith('/' + embed.link));
              return foundFile?.path || embed.link;
            })
            .filter(link => {
              // Filter for media files only (not markdown embeds)
              // Use centralized media type detection utilities
              return isImageUrl(link) || isVideoUrl(link) || isAudioUrl(link);
            });
        }
      }

      // Fallback to regex parsing if MetadataCache unavailable or no embeds
      if (mediaUrls.length === 0) {
        mediaUrls = this.extractMedia(content);
      }

      const comments = this.extractComments(content);
      const threadsInlineMarkdown = frontmatter.platform === 'threads'
        ? this.extractThreadsInlineContent(content, mediaUrls)
        : undefined;
      const threadsArticleMarkdown = frontmatter.platform === 'threads' && this.isStructuredArticlePost(frontmatter, content)
        ? this.extractThreadsArticleContent(content, mediaUrls)
        : undefined;

      const publishedDate = frontmatter.published ? new Date(frontmatter.published) : undefined;
      const archivedDate = frontmatter.archived ? new Date(frontmatter.archived) : undefined;

      // Determine if this is a user-created post
      const isUserPost = frontmatter.platform === 'post';
      const contentType = readPostContentType(frontmatter['contentType']);

      // Parse quotedPost if exists (Facebook shared posts, X quoted tweets, etc.)
      // When parsing user-created posts with embedded archives, limit search to the primary content
      // so we don't accidentally parse quoted posts that belong to embedded archives.
      const [mainContentBeforeArchives] = content.split(/(?:\n|^)## (?:📦 )?Referenced Social Media Posts/);
      const quotedPostSource = mainContentBeforeArchives || content;
      let quotedPost = this.extractQuotedPost(quotedPostSource, file.path);

      // If no quotedPost found in content but isReblog is true with originalAuthor fields,
      // reconstruct quotedPost from frontmatter (for X retweets via xcancel RSS)
      const isReblog = frontmatter['isReblog'] === true;
      const originalAuthor = frontmatter['originalAuthor'] as string | undefined;
      if (!quotedPost && isReblog && originalAuthor) {
        // Extract the actual content text for the quotedPost
        // For retweets, the content shown in the main card is from the original author
        const originalContent = this.extractContentText(content);
        quotedPost = {
          platform: frontmatter.platform as Platform,
          id: (frontmatter['originalPostUrl'] as string | undefined) || frontmatter.originalUrl || '',
          url: (frontmatter['originalPostUrl'] as string | undefined) || frontmatter.originalUrl || '',
          author: {
            name: originalAuthor,
            handle: (frontmatter['originalAuthorHandle'] as string | undefined) || originalAuthor,
            url: (frontmatter['originalAuthorUrl'] as string | undefined) || '',
            avatar: frontmatter['originalAuthorAvatar'] as string | undefined,
          },
          content: {
            text: originalContent,
          },
          media: [], // Media is already shown in the main card
          metadata: {
            timestamp: frontmatter.published ? new Date(frontmatter.published).toISOString() : new Date().toISOString(),
          },
        };
      }

      // Parse embeddedArchives if exists
      const downloadedUrls: string[] = Array.isArray(frontmatter.downloadedUrls) ? frontmatter.downloadedUrls : [];
      const processedUrls: string[] = Array.isArray(frontmatter['processedUrls']) ? (frontmatter['processedUrls'] as string[]) : [];
      const transcribedUrls: string[] = Array.isArray(frontmatter.transcribedUrls) ? frontmatter.transcribedUrls : [];
      const embeddedArchives = this.extractEmbeddedArchives(content, downloadedUrls, processedUrls, file.path);

      // Embedded archives extracted successfully

      // Prefer YAML frontmatter media, fallback to markdown parsing
      let mediaArray: ParsedMediaItem[] = [];
      const frontmatterMedia = frontmatter['media'];
      if (frontmatterMedia && Array.isArray(frontmatterMedia)) {
        // Parse media from YAML frontmatter
        // Format: ["video:path/to/file.mp4", "image:path/to/image.jpg"]
        mediaArray = (frontmatterMedia as unknown[]).map((item: unknown) => {
          if (typeof item === 'string' && item.includes(':')) {
            const colonIdx = item.indexOf(':');
            const type = item.substring(0, colonIdx);
            const url = item.substring(colonIdx + 1);
            return { type: type as ParsedMediaItem['type'], url };
          }
          // Fallback for old format or invalid format
          return { type: 'image' as const, url: typeof item === 'string' ? item : '' };
        });
      } else if (mediaUrls.length > 0) {
        // Fallback to markdown parsing (detect video/image/audio by extension)
        mediaArray = mediaUrls.map(url => {
          const type = detectMediaType(url);
          return { type: (type === 'document' ? 'image' : type), url };
        });
      }

      mediaArray = mediaArray.map(media => ({
        ...media,
        type: shouldTreatAsAudioMediaNoteAttachment(media, contentType) ? 'audio' : media.type,
        url: this.resolveMediaPath(media.url, file.path)
      }));

      mediaArray = this.dedupeMedia(mediaArray);

      // For podcasts: add audio to media array if audioUrl exists
      // This enables MediaGalleryRenderer to render the custom audio player
      // Works for both local paths (downloaded) and external URLs (streaming)
      if (frontmatter.platform === 'podcast') {
        const audioUrl = frontmatter.audioUrl;
        if (audioUrl) {
          // Check if audio not already in media array
          const hasAudio = mediaArray.some(m => m.type === 'audio');
          if (!hasAudio) {
            mediaArray.push({
              type: 'audio',
              // Resolve path for local files (normalizes Windows backslashes)
              url: this.resolveMediaPath(audioUrl, file.path),
            });
          }
        }
      }

      // For web articles: extract external image URLs (OG/hero images from CDN)
      // Unlike other platforms, web articles keep images as external URLs (not downloaded locally)
      if (isWebLanePlatform(frontmatter.platform) && mediaArray.length === 0) {
        const externalImageRegex = /!\[([^\]]*)\]\((https?:\/\/[^)]+)\)/g;
        let imgMatch;
        while ((imgMatch = externalImageRegex.exec(content)) !== null) {
          const altText = imgMatch[1] || 'Article image';
          const imageUrl = imgMatch[2];
          if (imageUrl) {
            mediaArray.push({
              type: 'image',
              url: imageUrl,
              altText,
            });
          }
        }
      }

      // For reblogs: copy media to quotedPost (media belongs to the original author's post)
      if (quotedPost && isReblog && mediaArray.length > 0) {
        quotedPost.media = mediaArray;
      }

      // Extract URL from frontmatter or markdown content
      let originalUrl = frontmatter.originalUrl || '';

      // If originalUrl not in frontmatter, try to extract from markdown content
      if (!originalUrl && !isUserPost) {
        const urlMatch = content.match(/\*\*Original URL:\*\* (.+)/);
        if (urlMatch && urlMatch[1]) {
          originalUrl = urlMatch[1].trim();
        }
      }

      // For YouTube: extract video title from markdown header (# 📺 Title)
      // For Blog: extract article title from markdown header (# Title)
      // Priority: 1) frontmatter.title, 2) markdown header
      let title: string | undefined = frontmatter['title'] as string | undefined;

      // Fallback to markdown header if no frontmatter title
      if (!title) {
        // Remove frontmatter for title extraction (avoid matching '---')
        const contentWithoutFrontmatter = content.replace(/^---\n[\s\S]*?\n---\n?/, '');

        if (frontmatter.platform === 'post' && !isComposedPost) {
          // User-created posts can use a leading H1 as their visible title.
          // Not composed posts: their heading stays in the text (readComposedNote).
          // extractContentText already drops leading markdown headings from
          // the body, so preserve that title in PostData for the card renderer.
          const titleMatch = contentWithoutFrontmatter.match(/^\s*#\s+([^\n]+)(?:\n|$)/);
          if (titleMatch?.[1]) {
            title = titleMatch[1].trim();
          }
        } else if (frontmatter.platform === 'youtube') {
          const titleMatch = contentWithoutFrontmatter.match(/^#\s*📺\s*(.+)$/m);
          if (titleMatch?.[1]) {
            title = titleMatch[1].trim();
          }
        } else if (frontmatter.platform === 'reddit') {
          // For Reddit: extract title from first markdown header (## Title or # Title)
          // or first line of content if no header
          const headerMatch = contentWithoutFrontmatter.match(/^#{1,2}\s+(.+)$/m);
          if (headerMatch?.[1]) {
            title = headerMatch[1].trim();
          } else {
            // Fallback: first non-empty line of actual content
            const lines = contentWithoutFrontmatter.split('\n');
            for (const line of lines) {
              const trimmed = line.trim();
              // Skip empty lines and metadata-looking lines
              if (trimmed && trimmed.length <= 200 &&
                  !trimmed.startsWith('>') &&
                  !trimmed.startsWith('-') &&
                  !trimmed.startsWith('*') &&
                  !trimmed.startsWith('!') &&
                  !trimmed.startsWith('[')) {
                title = trimmed;
                break;
              }
            }
          }
        } else if (isRssBasedPlatform(frontmatter.platform)) {
          // Match first H1 header (# Title) for RSS-based platforms
          const titleMatch = contentWithoutFrontmatter.match(/^#\s+(.+)$/m);
          if (titleMatch?.[1]) {
            title = titleMatch[1].trim();
          }
        } else if (frontmatter.platform === 'threads' && this.isStructuredArticlePost(frontmatter, content)) {
          const titleMatch = contentWithoutFrontmatter.match(/^\\?#\s+(.+)$/m);
          if (titleMatch?.[1]) {
            title = titleMatch[1].trim();
          }
        } else if (frontmatter.platform === 'x' && this.isXArticlePost(frontmatter, content)) {
          // For X articles: extract title from first H1 heading (may be escaped as \#)
          const titleMatch = contentWithoutFrontmatter.match(/^\\?#\s+(.+)$/m);
          if (titleMatch?.[1]) {
            title = titleMatch[1].trim();
          }
        }
      }

      // Count ==highlight== markers in the body for highlight indicator on timeline cards
      const bodyForHighlights = content.replace(/^---\n[\s\S]*?\n---\n?/, '');
      const highlightMatches = bodyForHighlights.match(/==(?![-=])([\s\S]+?)==/g);
      const highlightCount = highlightMatches ? highlightMatches.length : 0;

      // Parse mobile user notes from the managed "## Mobile Annotations" block.
      // This MUST run against the RAW file content: the block is appended after
      // the `**Platform:**` footer, so `extractContentText` (and the blog/RSS
      // footer-strip paths) cut it off — that's the existing drop bug.
      const annotationBlock = parseAnnotationBlock(content);
      const userNotes = annotationBlock && annotationBlock.notes.length > 0
        ? annotationBlock.notes
        : undefined;
      const mediaMarks = annotationBlock && annotationBlock.mediaMarks.length > 0
        ? annotationBlock.mediaMarks
        : undefined;

      // Parse relation rows from the managed "## Linked archives" block — it
      // sits after the footer too, so the same raw-content rule applies.
      const linkedArchives = parseLinkedArchivesBlock(content) ?? undefined;
      const readerChat = extractTrailingReaderChatSection(content) ?? undefined;

      const authorAvatarRaw = frontmatter['authorAvatar'] as string | undefined;
      const authorAvatarIsExternal = typeof authorAvatarRaw === 'string' && authorAvatarRaw.startsWith('http');

      const obsidianTags = readFrontmatterStringArray(frontmatter.tags);
      const archiveTags = readFrontmatterStringArray(frontmatter.archiveTags);
      const displayTags = mergeTagListsCaseInsensitive(obsidianTags, archiveTags);
      const isLocalOnly = isLocalOnlyFrontmatter(frontmatter);
      const importMode = frontmatter[IMPORT_MODE_FRONTMATTER_KEY];
      const importSource = frontmatter[IMPORT_SOURCE_FRONTMATTER_KEY];
      const serverArchiveId = frontmatter[SERVER_ARCHIVE_ID_FRONTMATTER_KEY];
      // T10: languages of the unlabeled original / Whisper sections. Sections are
      // parsed once and re-labelled, not re-parsed per consumer.
      const parsedTranscriptSections = parseTranscriptSections(content);
      const transcriptLanguages = resolveNoteTranscriptLanguages(frontmatter, content, parsedTranscriptSections);
      const transcriptSections = withSectionLanguages(parsedTranscriptSections, transcriptLanguages);

      const postData: PostData = {
        platform: frontmatter.platform as Platform,
        contentType,
        id: file.basename,
        // For user posts, url is the vault file path; for archived posts, use originalUrl
        url: isUserPost ? file.path : originalUrl,
        videoId: frontmatter.videoId, // YouTube video ID
        title, // YouTube video title (extracted from markdown header)
        filePath: file.path, // Store file path for opening
        tags: displayTags,
        archiveTags,
        comment: frontmatter.comment, // User's personal note
        userNotes, // Mobile user notes parsed from the annotation block (read-only)
        mediaMarks, // Video marks parsed from the same block (read-only)
        readerChat,
        linkedArchives, // Relation rows parsed from the linked-archives block (read-only)
        like: frontmatter.like, // User's personal like
        archive: frontmatter.archive, // Archive status
        isLocalOnly,
        highlightCount: highlightCount > 0 ? highlightCount : undefined,
        shareUrl: frontmatter.shareUrl, // Public share URL
        crossPostId: frontmatter['crossPostId'] as string | undefined,
        threadsPostId: frontmatter['threadsPostId'] as string | undefined,
        threadsPostUrl: frontmatter['threadsPostUrl'] as string | undefined,
        linkPreviews: frontmatter['linkPreviews'] as string[] | undefined, // Link preview URLs (custom field)
        processedUrls: processedUrls.length > 0 ? processedUrls : undefined,
        downloadedUrls: downloadedUrls.length > 0 ? downloadedUrls : undefined,
        transcribedUrls: transcribedUrls.length > 0 ? transcribedUrls : undefined,
        // Archive-backed identity (also used for share-media reuse resolve path)
        sourceArchiveId: typeof frontmatter['sourceArchiveId'] === 'string'
          ? frontmatter['sourceArchiveId']
          : undefined,
        // Large Media Guard fields (prd-large-media-guard.md)
        mediaSourceUrls: Array.isArray(frontmatter['mediaSourceUrls'])
          ? frontmatter['mediaSourceUrls']
          : undefined,
        mediaDetached: typeof frontmatter['mediaDetached'] === 'boolean'
          ? frontmatter['mediaDetached']
          : undefined,
        mediaPromptSuppressed: typeof frontmatter['mediaPromptSuppressed'] === 'boolean'
          ? frontmatter['mediaPromptSuppressed']
          : undefined,
        videoTranscribed: frontmatter['videoTranscribed'] as boolean | undefined,
        videoTranscriptionRequestedAt: frontmatter['videoTranscriptionRequestedAt'] as string | undefined,
        videoTranscriptionError: frontmatter['videoTranscriptionError'] as string | undefined,
        videoTranscribedAt: frontmatter['videoTranscribedAt'] as string | undefined,
        publishedDate: publishedDate,
        archivedDate: archivedDate,
        archiveStatus: frontmatter['archiveStatus'] as 'archiving' | 'completed' | 'failed' | undefined, // Archive status for loading states
        originalUrl: frontmatter.originalUrl, // Original URL (for preliminary documents)
        subscribed: frontmatter.subscribed, // Subscription-related flag
        subscriptionId: frontmatter.subscriptionId, // Subscription ID
        podcastAutoDownloadAudio: frontmatter['podcastAutoDownloadAudio'] === true,
        // Podcast channel title (show name)
        channelTitle: frontmatter['channelTitle'] as string | undefined,
        // Podcast audio fields
        audioUrl: frontmatter.audioUrl,
        audioSize: frontmatter.audioSize,
        audioType: frontmatter.audioType,
        audioLocalPath: frontmatter['audioLocalPath'] as string | undefined,
        // Whisper transcription data (parsed from markdown content)
        // Support both flat (new) and nested (legacy) frontmatter structure
        whisperTranscript: this.parseWhisperTranscript(content, transcriptSections, transcriptLanguages.original),
        // Multi-language transcript data (parsed from markdown content)
        multilangTranscript: this.parseMultiLangTranscripts(transcriptSections, frontmatter.transcriptDefaultLanguage),
        author: {
          // For YouTube, just use frontmatter.author (channel name) without adding handle
          // YouTube handles are channel IDs (UC...) which aren't user-friendly to display
          name: frontmatter.author || 'Unknown',
          // Support both authorUrl (camelCase) and author_url (snake_case) for compatibility
          url: frontmatter.authorUrl || (frontmatter['author_url'] as string | undefined) || '',
          // authorAvatar: if starts with http, it's external URL (avatar), otherwise local path (localAvatar)
          avatar: authorAvatarIsExternal ? authorAvatarRaw : undefined,
          localAvatar: (authorAvatarRaw && !authorAvatarIsExternal)
            ? this.stripWikilink(authorAvatarRaw)
            : undefined,
          handle: frontmatter['authorHandle'] as string | undefined,
        },
        content: {
          text: contentText,
          snippet,
          // For RSS-based platforms and web articles: preserve raw markdown with inline images for proper rendering
          // For X articles: extract article body and unescape markdown artifacts
          rawMarkdown: (isRssBasedPlatform(frontmatter.platform) || isWebLanePlatform(frontmatter.platform))
            ? this.extractBlogContentWithInlineMedia(content, mediaUrls)
            : (threadsArticleMarkdown || threadsInlineMarkdown)
              ? (threadsArticleMarkdown || threadsInlineMarkdown)
            : (frontmatter.platform === 'x' && this.isXArticlePost(frontmatter, content))
              ? this.extractXArticleContent(content)
              : undefined,
          // Community info from YAML frontmatter (Reddit subreddit or Naver cafe)
          community: (frontmatter['community'] && frontmatter['communityUrl'])
            ? {
                name: frontmatter['community'] as string,
                url: frontmatter['communityUrl'] as string,
              }
            : (frontmatter['cafeName'] && frontmatter['cafeUrl'])
            ? {
                name: frontmatter['cafeName'] as string,
                url: frontmatter['cafeUrl'] as string,
              }
            : undefined,
        },
        media: mediaArray,
        metadata: {
          timestamp: new Date(frontmatter.published || frontmatter.archived || file.stat.ctime),
          // Prefer YAML frontmatter values, fallback to markdown footer parsing
          likes: frontmatter.likes ?? metadata.likes,
          comments: frontmatter.comments ?? metadata.comments,
          shares: frontmatter.shares ?? metadata.shares,
          views: frontmatter.views ?? metadata.views,
          // External link metadata (Facebook, X, etc.)
          externalLink: frontmatter['externalLink'] as string | undefined,
          externalLinkTitle: frontmatter['externalLinkTitle'] as string | undefined,
          externalLinkDescription: frontmatter['externalLinkDescription'] as string | undefined,
          externalLinkImage: frontmatter['externalLinkImage'] as string | undefined,
          // Google Maps location coordinates
          latitude: frontmatter['latitude'],
          longitude: frontmatter['longitude'],
          location: frontmatter['location'],
          locationSource: frontmatter['locationSource'],
          locationExternalId: frontmatter['locationExternalId'],
          locationAddress: frontmatter['locationAddress'],
          locationUrl: frontmatter['locationUrl'],
          locationCategory: frontmatter['locationCategory'],
          locationPlaceKind: frontmatter['locationPlaceKind'],
          // Prefer the hidden body block; fall back to the legacy frontmatter
          // array for notes not yet rewritten to the block format.
          locations: bodyLocations ?? readArchiveLocations(frontmatter['locations']),
          locationCount: bodyLocations
            ? bodyLocations.length
            : (typeof frontmatter['locationCount'] === 'number'
              ? frontmatter['locationCount']
              : undefined),
          // Commerce. Either half alone is enough for a product card
          // (isProductCardEligible), so neither is gated on the other.
          product: bodyProduct ?? undefined,
          productSource: typeof frontmatter['productSource'] === 'string'
            ? frontmatter['productSource']
            : undefined,
          // Podcast-specific metadata
          duration: frontmatter.duration,
          episode: frontmatter.episode,
          season: frontmatter.season,
          subtitle: frontmatter.subtitle,
          hosts: frontmatter.hosts,
          guests: frontmatter.guests,
          explicit: frontmatter.explicit,
          // Webtoon-specific metadata
          commentCount: frontmatter.commentCount,
          mediaSelectionSummary: Array.isArray(frontmatter['mediaSelection'])
            ? frontmatter['mediaSelection']
                .map((item) => String(item || '').trim())
                .filter((item) => item.length > 0)
            : undefined,
          socialArchiverImportMode: importMode === 'local-only' || importMode === 'server-synced'
            ? importMode
            : undefined,
          socialArchiverImportSource: typeof importSource === 'string' ? importSource : undefined,
          socialArchiverServerArchiveId: typeof serverArchiveId === 'string' ? serverArchiveId : undefined,
        },
        comments: comments.length > 0 ? comments : undefined,
        quotedPost: quotedPost || undefined,
        isReblog: isReblog || undefined,
        embeddedArchives: embeddedArchives.length > 0 ? embeddedArchives : undefined,
        isComposedPost: isComposedPost || undefined,
        coAuthors: coAuthors.length > 0 ? coAuthors : undefined,
        // Series info for Brunch brunchbook, Naver Webtoon, etc.
        series: this.extractSeriesInfo(frontmatter),
        // Thumbnail URL from frontmatter (for webtoon episode covers, YouTube, etc.)
        thumbnail: frontmatter['thumbnail'] as string | undefined,
      };

      return postData;
    } catch (error) {
      // Logged: a note that fails here silently drops out of every view (#59).
      console.warn('[Social Archiver] Could not read post:', file.path, error);
      return null;
    }
  }

  /**
   * Validate user-created post data
   * Returns true if the post data is valid for platform: 'post'
   */
  private validateUserPost(frontmatter: YamlFrontmatter): boolean {
    // User posts must have author name
    if (!frontmatter.author || typeof frontmatter.author !== 'string') {
      return false;
    }

    // User posts must have a timestamp (published or archived)
    if (!frontmatter.published && !frontmatter.archived) {
      return false;
    }

    // Validation passed
    return true;
  }

  /**
   * Extract content text from markdown, removing frontmatter and metadata
   */
  extractContentText(markdown: string): string {
    // Remove frontmatter
    let withoutFrontmatter = markdown.replace(/^---\n[\s\S]*?\n---\n/, '');

    // Strip sentinel media region markers (<!-- sa:media:start id=… --> /
    // <!-- sa:media:end -->, Ship 3) so the media section is detected as
    // media-only below and the markers never surface as body text.
    withoutFrontmatter = SentinelMediaRegionManager.stripMarkers(withoutFrontmatter);

    // Remove transcript sections (## Transcript / ## 📄 Transcript variants)
    // so transcript content is shown only in the dedicated transcript player.
    const transcriptSections = parseTranscriptSections(withoutFrontmatter);
    if (transcriptSections.length > 0) {
      for (let i = transcriptSections.length - 1; i >= 0; i--) {
        const section = transcriptSections[i];
        if (!section) continue;
        withoutFrontmatter = withoutFrontmatter.slice(0, section.start) + withoutFrontmatter.slice(section.end);
      }
    }

    // Remove quotedPost section to avoid including it in content
    withoutFrontmatter = this.stripQuotedPostSections(withoutFrontmatter);

    // Remove embedded archives section, with the rule that opens it: left
    // behind, it ends the post text, and a PostComposer edit writes that text
    // back in front of a fresh rule — one more `---` per edit.
    withoutFrontmatter = withoutFrontmatter.replace(/(?:\n---\n\s*)?## (?:📦 )?Referenced Social Media Posts[\s\S]*?(?=\n---\n\n\*\*Author:|$)/, '');

    // Remove comments section to avoid duplicate rendering
    withoutFrontmatter = withoutFrontmatter.replace(/\n*## 💬 Comments[\s\S]*$/, '');

    // Remove Threads Notes snippet callout (parsed separately into content.snippet)
    withoutFrontmatter = withoutFrontmatter.replace(
      /\n*> \[!note\]\+?\s*Threads Note\s*\n(?:> .*(?:\n|$))*/m, ''
    );

    // Split into sections by horizontal rules
    const sections = withoutFrontmatter.split(/\n---+\n/);

    // Find the metadata footer section and join all content sections before it.
    // The metadata footer starts with "**Platform:**" or similar patterns.
    // This preserves horizontal rules (---) used within the post body itself.
    let contentSection = '';
    const contentSections: string[] = [];
    for (const section of sections) {
      const trimmedSection = section.trim();
      // Stop if this section starts with metadata footer
      if (trimmedSection.startsWith('**Platform:**') ||
          trimmedSection.startsWith('**Original URL:**') ||
          trimmedSection.startsWith('**Author:**')) {
        break;
      }
      // Also stop if this section contains only media constructs (gallery
      // section). Besides ![alt](url) / ![[file]] embeds this must accept
      // every MediaFormatter fallback shape — "[🎥 Video (0:20)](url)" links
      // (un-downloadable/skipped videos), "[![🎥 Video](thumb)](url)"
      // clickable thumbnails, <audio> embeds, and "[📄 Document](url)" —
      // otherwise one fallback line makes the whole gallery leak into the
      // card body and media renders twice (inline + carousel).
      // Ignore trailing horizontal rules left after stripping comments/footer sections.
      const meaningfulLines = trimmedSection
        .split('\n')
        .map(l => l.trim())
        .filter(l => l.length > 0 && !/^[-*_]{3,}$/.test(l));
      const isMediaOnlySection = meaningfulLines.length > 0 &&
        meaningfulLines.every(l =>
          /^!\[/.test(l) ||
          /^\[!\[/.test(l) ||
          /^\[🎥 /.test(l) ||
          /^\[📄 /.test(l) ||
          /^<audio\b/.test(l) ||
          /^\*Duration: /.test(l) ||
          /^\*\*Media:\*\*$/.test(l));
      if (isMediaOnlySection) {
        break;
      }
      contentSections.push(section);
    }
    // A rule with nothing after it is the template's, not the post's — e.g.
    // the second `---` an older updatePost wrote above the author line on
    // every PostComposer edit. Read back as the end of the text, each later
    // edit wrote it back.
    while (contentSections.length > 0 && !contentSections[contentSections.length - 1]?.trim()) {
      contentSections.pop();
    }
    contentSection = contentSections.join('\n---\n');

    // Remove common markdown headers and metadata
    const lines = contentSection.split('\n');
    const contentLines: string[] = [];
    let contentStarted = false;

    for (const line of lines) {
      const trimmed = line.trim();

      // Skip headers and metadata at the beginning
      if (!contentStarted) {
        // Check if it's a markdown header (# followed by space) vs hashtag (# followed by letter)
        const isMarkdownHeader = /^#+\s/.test(trimmed);

        if (!trimmed ||
            isMarkdownHeader ||
            trimmed.startsWith('**Platform:**') ||
            trimmed.startsWith('![')) {
          continue;
        }
        contentStarted = true;
      }

      // Stop at metadata footer
      if (trimmed.startsWith('**Platform:**') ||
          trimmed.startsWith('**Original URL:**') ||
          trimmed.startsWith('**Published:**')) {
        break;
      }

      contentLines.push(line);
    }

    return contentLines.join('\n').trim();
  }

  /**
   * Extract Threads Notes snippet from markdown callout block
   * Matches: > [!note]+ Threads Note\n> content...
   * Returns the snippet text (without callout prefix) or undefined
   */
  private extractSnippet(markdown: string): string | undefined {
    // Match the callout block: > [!note]+ Threads Note followed by > prefixed lines
    const calloutMatch = markdown.match(
      /^> \[!note\]\+?\s*Threads Note\s*\n((?:> .*(?:\n|$))*)/m
    );
    if (!calloutMatch?.[1]) return undefined;

    // Strip the "> " prefix from each line
    const snippetText = calloutMatch[1]
      .split('\n')
      .map(line => line.replace(/^> ?/, ''))
      .join('\n')
      .trim();

    return snippetText || undefined;
  }

  /**
   * Extract blog content with inline images preserved
   * Used for blog posts to render images inline with text instead of in a gallery
   *
   * Removes:
   * - YAML frontmatter
   * - H1 title (first # heading) - title is rendered separately
   * - Metadata footer (Platform, Author, Published, Original URL)
   *
   * Preserves:
   * - All inline images (![[image]] and ![alt](url) formats)
   * - All other markdown content
   */
  private extractBlogContentWithImages(markdown: string): string {
    // Remove frontmatter
    let content = markdown.replace(/^---\n[\s\S]*?\n---\n+/, '');

    // Strip sentinel media region markers so the trailing-media-section regex
    // below keeps matching (markers would otherwise sit between --- and ![…]).
    content = SentinelMediaRegionManager.stripMarkers(content);

    // Remove metadata footer section (starts with --- followed by **Platform:**)
    // Match from "---\n\n**Platform:**" to end of file
    content = content.replace(/\n---\n\n\*\*Platform:\*\*[\s\S]*$/, '');

    // Remove raw HTML document fallback that older Naver archives could append
    // after the converted markdown body.
    content = this.stripTrailingHtmlDocumentFallback(content);

    // Remove comments section to avoid duplicate rendering
    content = content.replace(/\n*## 💬 Comments[\s\S]*$/, '');

    // Remove H1 title at the start (# Title) - we render title separately in the card
    // Match # followed by space, then any text, then newlines
    content = content.replace(/^#\s+[^\n]+\n+/, '');

    // Remove audio embeds (podcast audio is rendered separately via MediaGalleryRenderer)
    // Match ![[path.mp3]], ![[path.m4a]], etc. with surrounding whitespace/separators
    content = content.replace(/\n*---\n*\n*!\[\[[^\]]+\.(?:mp3|m4a|wav|ogg|flac|aac)\]\]\n*/gi, '');
    // Also remove standalone audio embeds without surrounding ---
    content = content.replace(/!\[\[[^\]]+\.(?:mp3|m4a|wav|ogg|flac|aac)\]\]\n*/gi, '');

    // Remove trailing media sections separated by --- (OG images, downloaded attachments)
    // These images are rendered via MediaGalleryRenderer, so strip from rawMarkdown to avoid duplicates
    // Matches both external URLs (https://...) and local paths (attachments/...)
    // Handles single or multiple images in the trailing section
    // NOTE: `\s*` already matches newlines; a trailing `\n*` here overlaps it and
    // makes `(?:…\s*\n*)+$` catastrophically backtrack (exponential) when the tail
    // is a multi-image gallery followed by non-image content — e.g. Places notes
    // with several map images + a caption line. That froze the main thread. Keep a
    // single non-overlapping `\s*`.
    content = content.replace(/\n*---\n+(?:!\[[^\]]*\]\([^)]+\)\s*)+$/, '');

    // Clean up excessive leading/trailing whitespace
    content = content.trim();

    return content;
  }

  private stripTrailingHtmlDocumentFallback(markdown: string): string {
    const normalized = markdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const fallbackStart = normalized.search(
      /\n---\n\s*(?:<!DOCTYPE\b|<html\b|<head\b|<meta\b|<style\b|<link\b|<!--\[if\b)/i,
    );

    if (fallbackStart < 0) return markdown;

    return normalized.slice(0, fallbackStart).trimEnd();
  }

  /**
   * Extract blog content and replace any surviving {{IMAGE_N}}/{{VIDEO_N}}
   * placeholders with Obsidian embeds. Used for RSS-based platforms and web
   * articles where MarkdownConverter may have left placeholders intact
   * (e.g. media download disabled or failed).
   */
  private extractBlogContentWithInlineMedia(markdown: string, mediaUrls?: string[]): string {
    let content = this.extractBlogContentWithImages(markdown);

    if (mediaUrls && mediaUrls.length > 0 && /\{\{(?:IMAGE|VIDEO)_\d+\}\}/.test(content)) {
      const { content: replaced } = this.replaceMediaPlaceholders(content, mediaUrls);
      content = replaced;
    }

    return content;
  }

  /**
   * Replace {{IMAGE_N}} / {{VIDEO_N}} placeholders with Obsidian image embeds
   * and deduplicate any trailing media entries that match the inlined filenames.
   *
   * Workers generate these placeholders for inline media placement (Threads,
   * GenericRSS, NaverMarkdownConverter). MarkdownConverter normally replaces
   * them during vault save, but if media download fails or is disabled the
   * placeholders survive into the markdown file.
   */
  private replaceMediaPlaceholders(content: string, mediaUrls: string[]): { content: string; replacedAny: boolean } {
    const inlinedFilenames = new Set<string>();
    let replacedAny = false;

    let result = content.replace(/\{\{(?:IMAGE|VIDEO)_(\d+)\}\}/g, (_match, indexStr: string) => {
      const index = parseInt(indexStr, 10);
      const mediaPath = mediaUrls[index];
      if (!mediaPath) return '';
      replacedAny = true;
      const filename = mediaPath.split('/').pop() || mediaPath;
      inlinedFilenames.add(filename);
      // Vault paths embed with the full path — numbered media filenames repeat
      // across archive folders, so a bare-name wikilink can resolve to another
      // note's file. Remote URLs keep the legacy bare-name form (it only
      // renders when a same-named local file exists).
      return /^https?:\/\//i.test(mediaPath) ? `![[${filename}]]` : `![[${mediaPath}]]`;
    });

    if (replacedAny) {
      // Remove any remaining standalone image embeds whose filename was already
      // inlined above. These are trailing media entries that
      // extractBlogContentWithImages failed to strip (e.g. extra --- separator).
      for (const filename of inlinedFilenames) {
        const escaped = filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        result = result.replace(
          new RegExp(`\\n*(?:---\\n+)?!\\[[^\\]]*\\]\\([^)]*${escaped}[^)]*\\)\\s*(?:---\\s*)?`, 'g'),
          '',
        );
      }
      result = result.replace(/\n{3,}/g, '\n\n').trim();
    }

    return { content: result, replacedAny };
  }

  /**
   * Remove quoted/reblogged post sections from a note body.
   *
   * Anchored through the trailing "**Original URL:**" metadata line so the
   * section's INTERNAL `---` dividers (media block, metadata footer) don't
   * truncate the removal early — the legacy first-divider boundary left the
   * footer remnants behind. Falls back to that legacy boundary for older
   * notes without an Original URL line. The optional leading divider is
   * consumed too so removal doesn't leave stacked `---` rules behind.
   */
  private stripQuotedPostSections(markdown: string): string {
    const anchored = markdown.replace(
      /(?:\n---\n+)?## (?:🔗 Shared|🔄 Reblogged) Post[\s\S]*?\*\*Original URL:\*\*[^\n]*\n?/g,
      '\n',
    );
    if (anchored !== markdown) return anchored;
    return markdown.replace(/## (?:🔗 Shared|🔄 Reblogged) Post[\s\S]*?(?=\n---\n|$)/, '');
  }

  private extractThreadsInlineContent(markdown: string, mediaUrls?: string[]): string | undefined {
    let content = this.extractBlogContentWithImages(this.stripQuotedPostSections(markdown));

    if (mediaUrls && mediaUrls.length > 0) {
      const { content: replaced, replacedAny } = this.replaceMediaPlaceholders(content, mediaUrls);
      if (replacedAny) {
        return replaced || undefined;
      }
    }

    if (!this.hasInlineMediaMarkdown(content)) {
      return undefined;
    }
    return content;
  }

  private hasInlineMediaMarkdown(markdown: string): boolean {
    return /!\[\[[^\]]+\]\]/.test(markdown) ||
      /!\[[\s\S]*?\]\([^)]+\)/.test(markdown) ||
      /<img\b/i.test(markdown);
  }

  private isStructuredArticlePost(frontmatter: YamlFrontmatter, content: string): boolean {
    if (frontmatter['contentType'] === 'article') return true;
    if (frontmatter['isArticle'] === true || frontmatter['isXArticle'] === true || frontmatter['isWebArticle'] === true) {
      return true;
    }

    const withoutFrontmatter = content.replace(/^---\n[\s\S]*?\n---\n?/, '');
    return /^((?:\\#|#){1,6})\s+.+$/m.test(withoutFrontmatter) &&
      /(?:^|\n)(?:(?:\\#|#){2,3}\s+\S|\d+\\?\.\s+\S|\s*---\s*\n)/.test(withoutFrontmatter);
  }

  private unescapeEscapedMarkdownHeadings(markdown: string): string {
    return markdown.replace(/^((?:\\#|#){1,6})(?=\s)/gm, (match) => match.replace(/\\/g, ''));
  }

  private extractThreadsArticleContent(markdown: string, mediaUrls?: string[]): string {
    let content = this.extractBlogContentWithInlineMedia(this.stripQuotedPostSections(markdown), mediaUrls);

    // Older notes may contain escaped markdown from social-text rendering paths.
    content = this.unescapeEscapedMarkdownHeadings(content);
    content = content.replace(/^\\?#\s+[^\n]+\n+/, '');
    content = content.replace(/^(\d+)\\\./gm, '$1.');
    content = content.replace(/\[Image: mediaId=[^\]]*\]\n*/g, '');

    return content.trim();
  }

  /**
   * Detect whether an archived X post is a long-form article.
   * Checks frontmatter `isArticle` flag first (new archives), then
   * falls back to content heuristics for older archives.
   */
  private isXArticlePost(frontmatter: YamlFrontmatter, content: string): boolean {
    if (frontmatter['isArticle'] === true) return true;
    // Heuristic: article URL pattern in content
    if (/x\.com\/i\/article\//.test(content)) return true;
    // Heuristic: content has escaped headings typical of article markdown
    if (/\\#\s/.test(content) && content.length > 800) return true;
    return false;
  }

  /**
   * Extract X article body for blog-style rendering.
   * Similar to extractBlogContentWithImages but also:
   * - Un-escapes headings (\# → #, \## → ##)
   * - Un-escapes ordered lists (1\. → 1.)
   * - Removes [Image: mediaId=...] placeholders from older archives
   * - Removes trailing media gallery section
   */
  private extractXArticleContent(markdown: string): string {
    // Remove frontmatter
    let content = markdown.replace(/^---\n[\s\S]*?\n---\n+/, '');

    // Strip sentinel media region markers so the trailing media gallery
    // removal below keeps matching.
    content = SentinelMediaRegionManager.stripMarkers(content);

    // Remove metadata footer section
    content = content.replace(/\n---\n\n\*\*Platform:\*\*[\s\S]*$/, '');

    // Remove comments section
    content = content.replace(/\n*## 💬 Comments[\s\S]*$/, '');

    // Remove trailing media gallery (standalone image blocks at the end)
    // These are the media array images that are redundant with inline article images
    // NOTE: single `\s*` only — a trailing `\n*` overlaps it and causes catastrophic
    // backtracking on multi-image tails (Places notes). See stripTrailingMedia above.
    content = content.replace(/\n+(?:!\[.*?\]\(.*?\)\s*)+$/, '');

    // Remove H1 title at the start (rendered separately in the card)
    // Handle both escaped (\# Title) and normal (# Title)
    content = content.replace(/^\\?#\s+[^\n]+\n+/, '');

    // Un-escape headings: \# → #, \## → ##, \### → ###
    content = content.replace(/^\\(#{1,6})\s/gm, '$1 ');

    // Un-escape ordered lists: 1\. → 1.
    content = content.replace(/^(\d+)\\\./gm, '$1.');

    // Remove [Image: mediaId=...] placeholders from older archives
    content = content.replace(/\[Image: mediaId=[^\]]*\]\n*/g, '');

    content = this.dedupeRepeatedXArticleSections(content);

    // Clean up excessive whitespace
    content = content.trim();

    return content;
  }

  private dedupeRepeatedXArticleSections(markdown: string): string {
    const normalized = markdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (!normalized) return '';

    const sections = normalized
      .split(/\n\s*---\s*\n/)
      .map(section => section.trim())
      .filter(Boolean);

    if (sections.length < 2 || sections.length % 2 !== 0) {
      return normalized;
    }

    const midpoint = sections.length / 2;
    const firstHalf = sections.slice(0, midpoint).join('\n\n---\n\n');
    const secondHalf = sections.slice(midpoint).join('\n\n---\n\n');

    return this.normalizeComparableArticleText(firstHalf) === this.normalizeComparableArticleText(secondHalf)
      ? firstHalf
      : normalized;
  }

  private normalizeComparableArticleText(markdown: string): string {
    return markdown
      .replace(/!\[[\s\S]*?\]\([^)]+\)/g, '')
      .replace(/\[[^\]]+\]\(([^)]+)\)/g, '$1')
      .replace(/^#{1,6}\s*/gm, '')
      .replace(/^(\d+)\.\s*/gm, '$1 ')
      .replace(/[\\`*_>#+-]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  /**
   * Extract metadata from markdown footer (Likes, Comments, Shares, Views)
   */
  extractMetadata(markdown: string): { likes?: number; comments?: number; shares?: number; views?: number } {
    const metadata: { likes?: number; comments?: number; shares?: number; views?: number } = {};

    // Find metadata footer: **Likes:** 6 | **Comments:** 3 | **Shares:** 1
    // Also support LinkedIn format: **Reactions:** 163
    // Support comma-formatted numbers: **Likes:** 2,018
    const metadataRegex = /\*\*(?:Likes|Reactions):\*\*\s*([\d,]+)|\*\*Comments:\*\*\s*([\d,]+)|\*\*(?:Shares|Reposts):\*\*\s*([\d,]+)|\*\*Views:\*\*\s*([\d,]+)/g;

    let match;
    while ((match = metadataRegex.exec(markdown)) !== null) {
      if (match[1]) metadata.likes = parseInt(match[1].replace(/,/g, ''));
      if (match[2]) metadata.comments = parseInt(match[2].replace(/,/g, ''));
      if (match[3]) metadata.shares = parseInt(match[3].replace(/,/g, ''));
      if (match[4]) metadata.views = parseInt(match[4].replace(/,/g, ''));
    }

    return metadata;
  }

  /**
   * Extract media URLs from markdown
   * Excludes media from embedded archives section to prevent duplicates
   */
  extractMedia(markdown: string): string[] {
    const mediaUrls: string[] = [];

    // Remove quotedPost section to avoid counting their media
    let cleanedMarkdown = this.stripQuotedPostSections(markdown);

    // Remove embedded archives section to avoid counting their media
    // Embedded archives section starts with "## Referenced Social Media Posts" and ends with "---\n\n**Author:"
    const embeddedArchivesSectionRegex = /## (?:📦 )?Referenced Social Media Posts[\s\S]*?(?=\n---\n\n\*\*Author:|$)/;
    cleanedMarkdown = cleanedMarkdown.replace(embeddedArchivesSectionRegex, '');

    // Match ![image N](path) format - support multiline alt text (e.g., quote tweet screenshots)
    const imageRegex = /!\[[\s\S]*?\]\(([^)]+)\)/g;

    let match;
    while ((match = imageRegex.exec(cleanedMarkdown)) !== null) {
      const url = match[1];
      // Include all relative paths (not starting with http:// or https://)
      if (url && !url.startsWith('http://') && !url.startsWith('https://')) {
        // The vault path, as the MetadataCache embeds give it: a `)` written
        // as `%29` matches no file, so PostComposer could neither show nor
        // trash it, and a re-render would encode it again (`%2529`).
        mediaUrls.push(decodePathFromMarkdownLink(url));
      }
    }

    // Also match Obsidian [[path|alias]] format for local media
    // Strip alias part (after |) if present
    const obsidianLinkRegex = /!\[\[(.*?)\]\]/g;
    while ((match = obsidianLinkRegex.exec(cleanedMarkdown)) !== null) {
      let url = match[1];
      // Include all paths - strip alias if present (e.g., "path|alias" -> "path")
      if (url) {
        // Remove alias part after pipe
        const pipeIndex = url.indexOf('|');
        if (pipeIndex !== -1) {
          url = url.substring(0, pipeIndex);
        }
        mediaUrls.push(url);
      }
    }

    return mediaUrls;
  }

  /**
   * Extract comments from markdown
   */
  extractComments(markdown: string): Comment[] {
    const comments: Comment[] = [];

    // Find comments section
    // Allow multiple newlines before the footer separator (---) since content may have trailing blank lines
    const commentsMatch = markdown.match(/## 💬 Comments\n\n([\s\S]*?)(?=\n+---\n+\*\*Platform:|$)/);
    if (!commentsMatch || !commentsMatch[1]) {
      return comments;
    }

    const commentsSection = commentsMatch[1];

    // Split by top-level comment separator (`---` followed by another comment
    // header). This avoids treating horizontal rules inside comment bodies as
    // comment boundaries.
    const commentBlocks = commentsSection.split(/\n+---\n+(?=\s*\*\*)/).filter(block => block.trim());

    for (const block of commentBlocks) {
      const parsed = this.parseCommentBlock(block);
      if (parsed) {
        comments.push(parsed);
      }
    }

    return comments;
  }

  private parseCommentBlock(block: string): Comment | null {
    const lines = block.split('\n');
    const stack: ParsedCommentEntry[] = [];
    let root: ParsedCommentEntry | null = null;
    let current: ParsedCommentEntry | null = null;

    const finalize = (entry: ParsedCommentEntry | null): void => {
      if (!entry) return;
      entry.comment.content = this.normalizeCommentContentLines(entry.contentLines, entry.depth);
    };

    for (const line of lines) {
      const parsedHeader = this.parseCommentHeaderLine(line);
      const isAllowedHeader = parsedHeader && (parsedHeader.depth > 0 || !root);

      if (parsedHeader && isAllowedHeader) {
        finalize(current);

        const comment: Comment = {
          id: `${parsedHeader.depth > 0 ? 'reply' : 'comment'}-${Date.now()}-${Math.random()}`,
          author: {
            name: parsedHeader.username || 'Unknown',
            url: parsedHeader.url,
            username: parsedHeader.username,
          },
          content: '',
          timestamp: parsedHeader.timestamp,
          likes: parsedHeader.likes,
        };
        if (parsedHeader.pinnedAt) {
          comment.pinnedAt = parsedHeader.pinnedAt;
        }

        const entry: ParsedCommentEntry = {
          depth: parsedHeader.depth,
          comment,
          contentLines: [],
        };

        if (parsedHeader.depth === 0) {
          root = entry;
          stack.length = 0;
        } else {
          while (stack.length > 0 && stack[stack.length - 1]!.depth >= parsedHeader.depth) {
            stack.pop();
          }
          const parent = stack[stack.length - 1] ?? root;
          if (parent) {
            parent.comment.replies = parent.comment.replies ?? [];
            parent.comment.replies.push(comment);
          } else {
            root = entry;
          }
        }

        stack.push(entry);
        current = entry;
        continue;
      }

      if (!current && !line.trim()) {
        continue;
      }

      if (current) {
        current.contentLines.push(line);
      }
    }

    finalize(current);
    return root?.comment ?? null;
  }

  private parseCommentHeaderLine(line: string): ParsedCommentHeader | null {
    // Round-trip the pin marker (CommentFormatter appends ` 📌<!--sa-pin:ISO-->`
    // to the header line). Extract pinnedAt, then strip the HTML comment and the
    // trailing visible 📌 so the rest of the header (author / time / likes)
    // parses exactly as before.
    let pinnedAt: string | undefined;
    const pinMatch = line.match(/<!--sa-pin:(.*?)-->/);
    if (pinMatch?.[1]) {
      pinnedAt = pinMatch[1];
      line = line.replace(/<!--sa-pin:.*?-->/g, '').replace(/\s*📌\s*$/u, '');
    }

    const replyMatch = line.match(/^(\s*)↳\s+(.+)$/);
    const depth = replyMatch ? Math.max(1, Math.floor((replyMatch[1]?.length ?? 0) / 2)) : 0;
    const headerText = (replyMatch ? (replyMatch[2] ?? '') : line).trim();

    if (!replyMatch && line !== line.trimStart()) {
      return null;
    }

    const boldMatch = headerText.match(/^\*\*([\s\S]+?)\*\*(?:\s*(.*))?$/);
    if (!boldMatch?.[1]) {
      return null;
    }

    const { username, url } = this.parseCommentAuthorToken(boldMatch[1]);
    const metadata = this.parseCommentMetadata(boldMatch[2] ?? '');

    return {
      depth,
      username,
      url,
      timestamp: metadata.timestamp,
      likes: metadata.likes,
      pinnedAt,
    };
  }

  private parseCommentAuthorToken(token: string): { username: string; url: string } {
    const trimmed = token.trim();
    const linkMatch = trimmed.match(/^\[([^\]]+)\]\(([^)]*)\)$/);
    const label = (linkMatch?.[1] ?? trimmed).trim();
    const url = (linkMatch?.[2] ?? '').trim();
    return {
      username: label.replace(/^@/, ''),
      url,
    };
  }

  private parseCommentMetadata(rawMetadata: string): { timestamp?: string; likes?: number } {
    const parts = rawMetadata
      .trim()
      .split(/\s+[·•∙]\s+|\s+-\s+/)
      .map(part => part.trim())
      .filter(Boolean);

    let timestamp: string | undefined;
    let likes: number | undefined;

    for (const part of parts) {
      const likesMatch = part.match(/^(\d+)\s+likes?$/i);
      if (likesMatch?.[1]) {
        likes = parseInt(likesMatch[1], 10);
      } else if (!timestamp) {
        timestamp = part;
      }
    }

    return { timestamp, likes };
  }

  private normalizeCommentContentLines(lines: string[], depth: number): string {
    const indent = '  '.repeat(depth);
    return lines
      .map(line => (indent && line.startsWith(indent) ? line.slice(indent.length) : line))
      .join('\n')
      .trim();
  }

  /**
   * Parse the note's primary transcript for playback: the Whisper-marked
   * section when present, else the original section, else the first one.
   * Legacy `<div class="podcast-transcript">` wrappers are still read.
   */
  private parseWhisperTranscript(
    content: string,
    sections: TranscriptSection[],
    fallbackLanguage = 'en'
  ): PostData['whisperTranscript'] | undefined {
    const primarySection = sections.find((s) => s.source === 'whisper')
      ?? sections.find((s) => s.source === 'original')
      ?? sections[0];

    // Legacy: also support old HTML wrapper format for existing files
    const transcriptContent = primarySection?.body
      || content.match(/<div class="podcast-transcript"[^>]*>([\s\S]*?)<\/div>/)?.[1];
    if (!transcriptContent) return undefined;

    const segments = parseSectionSegments(transcriptContent);
    if (segments.length === 0) return undefined;

    return {
      segments,
      language: primarySection?.languageCode ?? fallbackLanguage,
      ...(primarySection ? { source: primarySection.source } : {}),
    };
  }

  /**
   * Parse timestamp string to seconds
   * Supports MM:SS and H:MM:SS formats
   */
  private parseTimestampToSeconds(str: string): number {
    const parts = str.split(':').map(Number);
    if (parts.length === 3) {
      const hours = parts[0] ?? 0;
      const minutes = parts[1] ?? 0;
      const seconds = parts[2] ?? 0;
      return hours * 3600 + minutes * 60 + seconds;
    }
    const minutes = parts[0] ?? 0;
    const seconds = parts[1] ?? 0;
    return minutes * 60 + seconds;
  }

  /**
   * Parse multi-language transcript sections from markdown content.
   * Tab keys (T12): a language code, or `${lang}:whisper` / `${lang}:ai` when
   * an earlier-ranked section (original/caption < whisper < ai) already holds
   * that language. Returns MultiLangTranscript if 2+ tabs found.
   */
  private parseMultiLangTranscripts(
    transcriptSections: TranscriptSection[],
    preferredDefault?: unknown
  ): MultiLangTranscript | undefined {
    const rank: Record<TranscriptTabSource, number> = { original: 0, caption: 0, whisper: 1, ai: 2 };
    const sections = transcriptSections
      .map((section, order) => ({ section, order, segments: parseSectionSegments(section.body) }))
      .filter((entry) => entry.segments.length > 0)
      .sort((a, b) => rank[a.section.source] - rank[b.section.source] || a.order - b.order);
    if (sections.length < 2) return undefined;

    const byLanguage: MultiLangTranscript['byLanguage'] = {};
    const sources: Record<string, TranscriptTabSource> = {};
    for (const { section, segments } of sections) {
      const lang = section.languageCode;
      const key = byLanguage[lang] ? `${lang}:${section.source}` : lang;
      if (byLanguage[key]) continue;
      byLanguage[key] = segments;
      sources[key] = section.source;
    }

    const keys = Object.keys(byLanguage);
    if (keys.length < 2) return undefined;

    const preferred = knownTranscriptLanguage(preferredDefault);
    const isDefaultable = (key: string) => sources[key] === 'caption' || sources[key] === 'original';
    const defaultLanguage = (preferred && isDefaultable(preferred) ? preferred : undefined)
      ?? keys.find((key) => sources[key] === 'whisper')
      ?? keys.find((key) => sources[key] === 'original')
      ?? keys[0]
      ?? 'en';

    return { defaultLanguage, byLanguage, sources };
  }

  /**
   * Strip wikilink brackets from avatar path
   * e.g., "[[attachments/foo.jpg]]" -> "attachments/foo.jpg"
   */
  private stripWikilink(value: string): string {
    if (value.startsWith('[[') && value.endsWith(']]')) {
      return value.slice(2, -2);
    }
    return value;
  }

  /**
   * Parse YAML frontmatter from markdown content
   */
  private parseFrontmatter(markdown: string): YamlFrontmatter | null {
    const frontmatterMatch = markdown.match(/^---\n([\s\S]*?)\n---/);
    if (!frontmatterMatch || !frontmatterMatch[1]) {
      return null;
    }

    const frontmatterText = frontmatterMatch[1];
    const lines = frontmatterText.split('\n');
    const frontmatter: Record<string, unknown> = {};

    let currentKey: string | null = null;
    let currentArray: string[] = [];

    for (const line of lines) {
      // Array item: "  - value"
      if (line.startsWith('  - ')) {
        let value = line.substring(4).trim();

        // Remove quotes if present (same logic as key-value pairs)
        if ((value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))) {
          try {
            // Try to parse as JSON to handle escaped characters
            value = JSON.parse(value) as string;
          } catch {
            // If JSON parsing fails, just remove the quotes
            value = value.slice(1, -1);
          }
        }

        currentArray.push(value);
        continue;
      }

      // If we were building an array, save it
      if (currentKey && currentArray.length > 0) {
        frontmatter[currentKey] = currentArray;
        currentArray = [];
        currentKey = null;
      }

      // Key-value pair: "key: value"
      const match = line.match(/^(\w+):\s*(.*)$/);
      if (match && match[1] && match[2] !== undefined) {
        const key = match[1];
        const value = match[2];
        currentKey = key;

        // Remove quotes if present (handle both regular and JSON-escaped quotes)
        let cleanValue = value.trim();

        // If value is JSON-stringified (starts and ends with quotes)
        if ((cleanValue.startsWith('"') && cleanValue.endsWith('"')) ||
            (cleanValue.startsWith("'") && cleanValue.endsWith("'"))) {
          try {
            // Try to parse as JSON to handle escaped characters
            cleanValue = JSON.parse(cleanValue) as string;
          } catch {
            // If JSON parsing fails, just remove the quotes
            cleanValue = cleanValue.slice(1, -1);
          }
        }

        // Check if this starts an array (value is empty, next line will have array items)
        if (cleanValue === '') {
          currentArray = [];
        } else if (cleanValue.startsWith('[') && cleanValue.endsWith(']')) {
          // Inline array format: key: ["value1", "value2"]
          try {
            frontmatter[key] = JSON.parse(cleanValue) as unknown[];
          } catch {
            // If JSON parsing fails, treat as string
            frontmatter[key] = cleanValue;
          }
          currentKey = null;
        } else {
          // Parse value
          if (cleanValue === 'true') {
            frontmatter[key] = true;
          } else if (cleanValue === 'false') {
            frontmatter[key] = false;
          } else if (!isNaN(Number(cleanValue)) && cleanValue !== '') {
            frontmatter[key] = Number(cleanValue);
          } else {
            frontmatter[key] = cleanValue;
          }

          currentKey = null;
        }
      }
    }

    // Save last array if any
    if (currentKey && currentArray.length > 0) {
      frontmatter[currentKey] = currentArray;
    }

    return frontmatter as YamlFrontmatter;
  }

  /**
   * Extract embedded archives from markdown
   * Parses the "## 📦 Referenced Social Media Posts" section
   */
  private extractEmbeddedArchives(
    markdown: string,
    parentDownloadedUrls: string[] = [],
    parentProcessedUrls: string[] = [],
    parentFilePath?: string
  ): PostData[] {
    const archives: PostData[] = [];

    // Find embedded archives section (with optional emoji for backwards compatibility)
    const archivesMatch = markdown.match(/## (?:📦 )?Referenced Social Media Posts\n\n([\s\S]*?)(?=\n---\n\n\*\*Author:|$)/);
    if (!archivesMatch || !archivesMatch[1]) {
      return archives;
    }

    const archivesSection = archivesMatch[1];

    // One archive per block, as VaultStorageService replaces them: the
    // section, repeated headings and all, runs on to the author line
    const archiveBlocks = splitEmbeddedArchiveBlocks(archivesSection);

    for (let i = 0; i < archiveBlocks.length; i++) {
      const block = archiveBlocks[i];
      if (!block || !block.trim()) continue;

      try {
        // Header: hidden "<!-- Embedded: Platform Name - handle -->" or legacy visible "### Platform - handle"
        const headerMatch = block.match(HIDDEN_EMBED_HEADER) ?? block.match(LEGACY_EMBED_HEADER);
        const rawAuthor = headerMatch?.[2];

        // Extract content: everything between header and "---" line
        // Remove header line first. The hidden header comes off whatever the
        // platform name, with the stale copies earlier re-saves stacked under
        // it: left in the text, the next save escapes them into visible lines.
        const withoutHeader = block.replace(EMBED_HEADERS, '');

        // Determine metadata boundary (last occurrence of "\n---\n\n**Platform:**")
        const metadataMarker = '\n---\n\n**Platform:**';
        const metadataStart = withoutHeader.lastIndexOf(metadataMarker);
        const contentSection = metadataStart >= 0
          ? withoutHeader.substring(0, metadataStart).trim()
          : withoutHeader.trim();
        const metadataSection = metadataStart >= 0
          ? withoutHeader.substring(metadataStart + '\n---\n\n'.length).trim()
          : block;

        // Ensure quoted-post section (if present) is not counted as part of the parent content/media.
        const quotedIndex = contentSection.indexOf('## 🔗 Shared Post');
        const contentBeforeQuote = quotedIndex >= 0
          ? contentSection.substring(0, quotedIndex).trim()
          : contentSection;

        const mediaMatch = contentBeforeQuote.match(/\n\n\*\*Media:\*\*\n([\s\S]+)$/);
        const content = mediaMatch
          ? contentBeforeQuote.substring(0, contentBeforeQuote.indexOf('\n\n**Media:**')).trim()
          : contentBeforeQuote;

        // Extract URL from new format: **Original URL:** https://...
        const urlMatch = metadataSection.match(/\*\*Original URL:\*\* (.+)/);
        const url = urlMatch?.[1]?.trim() || '';

        // The archive's single metadata line. Fields are " | "-separated and
        // Published is often the last one, so values stop at "|" (the line
        // holds no newline).
        // Format: **Platform:** Name | **Author:** [Name](URL) | **Published:** Date | **Views:** N | **Likes:** N | **Comments:** N | **Shares:** N
        // YouTube: **Channel:** [Name](URL) … | **Duration:** M:SS; Reddit: **Community:** r/name | **Author:** Name
        const metadataLine = metadataSection.match(/\*\*Platform:\*\*[^\n]*/)?.[0] ?? '';

        const platform: Platform = embedPlatformFromName(headerMatch?.[1])
          ?? embedPlatformFromName(metadataLine.match(/\*\*Platform:\*\*([^|]+)/)?.[1])
          ?? 'post';

        const authorLinkMatch = metadataLine.match(/\*\*(?:Channel|Author):\*\* \[(.+?)\]\((.+?)\)/);
        const authorName = (authorLinkMatch?.[1] ?? metadataLine.match(/\*\*Author:\*\* (?!\[)([^|]+)/)?.[1])?.trim();
        const authorUrl = authorLinkMatch?.[2]?.trim() || url;
        // Prefer the header's handle, otherwise the metadata author name
        const authorHandle = (rawAuthor || authorName || 'Unknown').split('\n')[0]?.trim() || 'Unknown';

        const published = metadataLine.match(/\*\*Published:\*\* ([^|]+)/)?.[1]?.trim();
        const timestamp = published ? new Date(published) : new Date();
        const { likes, comments, shares, views } = this.extractMetadata(metadataLine);
        const duration = metadataLine.match(/\*\*Duration:\*\* ((?:\d+:)?\d+:\d{2})/)?.[1];
        const community = metadataLine.match(/\*\*Community:\*\* r\/([^|\s]+)/)?.[1];

        const youtube = platform === 'youtube' ? this.parseEmbeddedYouTube(content) : undefined;
        const pinterestBoard = platform === 'pinterest' ? this.parseEmbeddedPinterestBoard(content) : undefined;

        const media = mediaMatch?.[1] ? this.extractMediaList(mediaMatch[1], parentFilePath) : [];

        // Parse comments section (if exists)
        // Comments appear after "## 💬 Comments" header
        const parsedComments = this.extractComments(block);

        // Parse quoted post (if exists)
        // Extract from the full block (before content extraction removed it)
        const quotedPost = this.extractQuotedPost(block, parentFilePath);

        // Prefer metadata author name when available (handles provide usernames).
        // An earlier parser appended " (handle)" to a YouTube channel's name,
        // which the writer kept and each re-save appended again: those come off.
        let displayName = authorName || authorHandle;
        const handleSuffix = ` (${authorHandle})`;
        while (platform === 'youtube' && displayName.endsWith(handleSuffix)) {
          displayName = displayName.slice(0, -handleSuffix.length);
        }

        // Create PostData
        const archiveData: PostData = {
          platform,
          id: url,
          url,
          author: {
            name: displayName,
            url: authorUrl,
            handle: authorHandle,
          },
          content: {
            text: youtube?.text ?? pinterestBoard?.text ?? content,
            community: community ? { name: community, url: `https://www.reddit.com/r/${community}/` } : undefined,
          },
          media,
          metadata: {
            timestamp,
            likes,
            comments,
            shares,
            views,
            duration: duration ? this.parseTimestampToSeconds(duration) : undefined,
          },
          title: youtube?.title,
          videoId: youtube?.videoId,
          transcript: youtube?.transcript,
          raw: pinterestBoard?.raw,
          comments: parsedComments.length > 0 ? parsedComments : undefined,
          quotedPost: quotedPost || undefined,
          downloadedUrls: parentDownloadedUrls,
          processedUrls: parentProcessedUrls,
        };

        archives.push(archiveData);
      } catch {
        // Silent fail
      }
    }

    return firstArchivePerUrl(archives);
  }

  /**
   * An embedded YouTube archive's text as MarkdownConverter lays it out:
   * `**📺 title**`, the description under `**Description:**` and the
   * transcript under `**Transcript:**`. An earlier parser read all three back
   * as the description, which each re-save wrapped in another
   * `**Description:**`; those wrappers come off.
   */
  private parseEmbeddedYouTube(content: string): Pick<PostData, 'title' | 'videoId' | 'transcript'> & { text: string } {
    let rest = content.replace(/^(?:\*\*Description:\*\*\n)+(?=\*\*📺 |\*\*Description:\*\*\n)/, '');
    const titleMatch = rest.match(/^\*\*📺 (.+)\*\*(?:\n\n|$)/);
    if (titleMatch) rest = rest.slice(titleMatch[0].length);

    const transcriptMatch = rest.match(/(?:^|\n\n)\*\*Transcript:\*\*\n([\s\S]*)$/);
    if (transcriptMatch) rest = rest.slice(0, transcriptMatch.index);
    // `[MM:SS](https://www.youtube.com/watch?v=ID&t=Ns) text`, or `[MM:SS] text` without a video id
    const lines = [...(transcriptMatch?.[1] ?? '').matchAll(/^\[((?:\d+:)?\d+:\d{2})\](?:\(([^)]*)\))? ?(.*)$/gm)];
    const starts = lines.map((line) => this.parseTimestampToSeconds(line[1] ?? ''));
    const formatted: TranscriptEntry[] = lines.map((line, index) => {
      const start = starts[index] ?? 0;
      const end = starts[index + 1] ?? start + 8;
      return { start_time: start, end_time: end, duration: end - start, text: line[3] ?? '' };
    });

    return {
      text: rest.replace(/^\*\*Description:\*\*\n/, ''),
      title: titleMatch?.[1],
      videoId: lines[0]?.[2]?.match(/[?&]v=([^&]+)/)?.[1],
      transcript: formatted.length > 0 ? { formatted } : undefined,
    };
  }

  /**
   * An embedded Pinterest board as MarkdownConverter lays it out, read back
   * into the board data it was written from, so a re-save writes the board
   * again. Its text stays the whole board section for the card preview, or is
   * the text the writer falls back to when there is no pin list.
   */
  private parseEmbeddedPinterestBoard(content: string): { text: string; raw: Record<string, unknown> } | undefined {
    const board = content.match(
      /^## 📌 Pinterest Board — \[([^\]\n]*)\]\(([^)\n]*)\)\n\n\*\*Owner:\*\* \[([^\]\n]*)\]\(([^)\n]*)\)(?: \| \*\*Pins:\*\* ([\d,]+))?(?:\n\n([\s\S]*))?$/
    );
    if (!board) return undefined;

    const [, boardName, boardUrl, creatorName, creatorUrl, pinCount, body = ''] = board;
    // "N. title", with the pin's URL on the next line when it has one
    const pins = body.startsWith('Pins:\n')
      ? [...body.matchAll(/^\d+\. (.*)(?:\n(?!\d+\. )(.+))?/gm)].map(([, title, url]) => ({ pin_title: title, pin_url: url }))
      : [];

    return {
      text: pins.length > 0 ? content : body,
      raw: {
        board_name: boardName,
        board_url: boardUrl,
        creator_name: creatorName,
        creator_url: creatorUrl,
        pin_count: pinCount ? Number(pinCount.replace(/,/g, '')) : undefined,
        pins,
      },
    };
  }

  /**
   * Extract quoted/shared post from markdown
   * Parses the "## 🔗 Shared Post" section
   * Returns single PostData or undefined
   */
  private extractQuotedPost(markdown: string, parentFilePath?: string): Omit<PostData, 'quotedPost' | 'embeddedArchives'> | undefined {
    // Find quoted post section including its metadata
    // Match from "## 🔗 Shared Post" or "## 🔄 Reblogged Post" through "**Original URL:**" and stop at the next separator
    // Pattern: captures content + "---" + metadata up to (but not including) the next "---"
    const quotedMatch = markdown.match(/## (?:🔗 Shared Post|🔄 Reblogged Post)\n\n([\s\S]*?\*\*Original URL:\*\*[^\n]*(?:\n(?!\n---)[^\n]*)*)/);
    if (!quotedMatch || !quotedMatch[1]) {
      return undefined;
    }

    const quotedSection = quotedMatch[1];

    try {
      // Match header: "### PlatformName - AuthorHandle"
      const headerMatch = quotedSection.match(/^### (Facebook|Instagram|X|Linkedin|Tiktok|Threads|Youtube|Reddit|Bluesky|Mastodon|Post)\s*-\s*(.+)/i);
      if (!headerMatch) {
        return undefined;
      }

      const [, platformName, rawAuthor] = headerMatch;
      if (!rawAuthor || !platformName) {
        return undefined;
      }

      const authorHandle = rawAuthor.split('\n')[0]?.trim() || 'Unknown';
      const platform = platformName.toLowerCase();

      // Extract content: everything between header and "---" line
      const withoutHeader = quotedSection.replace(/^### (?:Facebook|Instagram|X|Linkedin|Tiktok|Threads|Youtube|Reddit|Bluesky|Mastodon|Post)\s*-\s*.+?\n+/i, '');
      const contentParts = withoutHeader.split(/\n---\n/);
      const fullContent = contentParts[0]?.trim() || '';

      // Separate text content and media section
      const mediaMatch = fullContent.match(/\n\n\*\*Media:\*\*\n([\s\S]+)$/);
      let content = mediaMatch ? fullContent.substring(0, fullContent.indexOf('\n\n**Media:**')).trim() : fullContent;

      // Remove any nested quotedPost section from the content to prevent infinite nesting
      content = content.replace(/## (?:🔗 Shared Post|🔄 Reblogged Post)[\s\S]*?(?=\n---\n|$)/, '').trim();

      // The link preview written after the text: "🔗 **Link:** [title](url)",
      // then its description quoted and its image. Left in the text, a post
      // note's re-save of its embeds wrote it once more each time.
      const linkPreviewMatch = content.match(
        /(?:^|\n\n)🔗 \*\*Link:\*\* \[(.+?)\]\((.+?)\)(?:\n> ([\s\S]*?))?(?:\n!\[Link Preview\]\(([^)]+)\))?$/
      );
      if (linkPreviewMatch) {
        content = content.slice(0, linkPreviewMatch.index).trim();
      }

      // Extract URL from metadata
      const urlMatch = quotedSection.match(/\*\*Original URL:\*\* (.+)/);
      const url = urlMatch?.[1]?.trim() || '';

      // Extract author name and URL from metadata line
      const authorMetadataMatch = quotedSection.match(/\*\*(?:Channel|Author):\*\* \[(.+?)\]\((.+?)\)/);
      const authorName = authorMetadataMatch?.[1]?.trim();
      const authorUrl = authorMetadataMatch?.[2]?.trim() || url;

      // Extract timestamp. Published can be the LAST field on the metadata
      // line (e.g. Threads quotes without engagement metrics), so the value
      // must terminate at a newline too — `$` alone only matches the end of
      // the whole section and `.` never crosses the newline, which used to
      // fail the match and fall back to "now".
      const metadataLineMatch = quotedSection.match(/\*\*Published:\*\* ([^|\n]+)/);
      const timestamp = metadataLineMatch?.[1] ? new Date(metadataLineMatch[1].trim()) : new Date();

      // Extract likes, comments, shares
      const likesMatch = quotedSection.match(/\*\*Likes:\*\* ([\d,]+)/);
      const commentsMatch = quotedSection.match(/\*\*Comments:\*\* ([\d,]+)/);
      const sharesMatch = quotedSection.match(/\*\*Shares:\*\* ([\d,]+)/);

      const likes = likesMatch?.[1] ? parseInt(likesMatch[1].replace(/,/g, '')) : undefined;
      const comments = commentsMatch?.[1] ? parseInt(commentsMatch[1].replace(/,/g, '')) : undefined;
      const shares = sharesMatch?.[1] ? parseInt(sharesMatch[1].replace(/,/g, '')) : undefined;

      // Extract external link from "🔗 **Link:** [title](url)" format
      const externalLinkMatch = linkPreviewMatch ?? quotedSection.match(/🔗 \*\*Link:\*\* \[(.+?)\]\((.+?)\)/);
      const externalLinkTitle = externalLinkMatch?.[1]?.trim();
      const externalLink = externalLinkMatch?.[2]?.trim();
      const externalLinkDescription = linkPreviewMatch?.[3]?.trim() || undefined;
      const externalLinkImage = linkPreviewMatch?.[4]
        ? this.resolveMediaPath(decodePathFromMarkdownLink(linkPreviewMatch[4]), parentFilePath)
        : undefined;

      const media = mediaMatch?.[1] ? this.extractMediaList(mediaMatch[1], parentFilePath) : [];

      // Prefer authorName from metadata, fallback to the header's (which is the name too)
      const displayName = authorName || authorHandle;

      // Create quoted PostData
      const quotedPost: Omit<PostData, 'quotedPost' | 'embeddedArchives'> = {
        platform: platform as Platform,
        id: url,
        url,
        author: {
          name: displayName,
          url: authorUrl,
          handle: authorHandle,
        },
        content: {
          text: content,
        },
        media,
        metadata: {
          timestamp,
          likes,
          comments,
          shares,
          externalLink,
          externalLinkTitle,
          externalLinkDescription,
          externalLinkImage,
        },
      };

      return quotedPost;
    } catch (err) {
      console.error('[PostDataParser] Error parsing quoted post:', err);
      return undefined;
    }
  }

  /**
   * The `![alt](path)` entries of an embedded archive's or quoted post's
   * `**Media:**` list. Paths come back from the markdown-link encoding the
   * writer gives them, which a re-save would otherwise encode once more.
   */
  private extractMediaList(
    mediaSection: string,
    parentFilePath?: string
  ): { type: 'image' | 'video' | 'audio'; url: string; altText?: string }[] {
    const media: { type: 'image' | 'video' | 'audio'; url: string; altText?: string }[] = [];
    // Multiline alt text too (quote tweet screenshots)
    for (const [, altText, mediaUrl] of mediaSection.matchAll(/!\[([\s\S]*?)\]\(([^)]+)\)/g)) {
      if (!mediaUrl) continue;
      const path = decodePathFromMarkdownLink(mediaUrl);
      const detectedType = detectMediaType(path);
      const type = detectedType === 'document' ? 'image' : detectedType;
      media.push({ type, url: this.resolveMediaPath(path, parentFilePath), altText: altText || undefined });
    }
    return this.dedupeMedia(media);
  }

  /**
   * Remove duplicated media entries using type + URL as the identity key
   */
  private dedupeMedia<T extends Pick<Media, 'type' | 'url'> & Partial<Media>>(mediaItems: T[]): T[] {
    const unique: T[] = [];
    const seen = new Set<string>();

    for (const item of mediaItems) {
      if (!item || !item.url) {
        continue;
      }

      const key = `${item.type || 'image'}::${item.url}`;
      if (seen.has(key)) {
        continue;
      }

      seen.add(key);
      unique.push(item);
    }

    return unique;
  }

  /**
   * Resolve relative media paths (../../attachments/...) to vault-relative paths
   */
  private resolveMediaPath(mediaPath: string, parentFilePath?: string): string {
    if (!mediaPath) {
      return mediaPath;
    }

    const trimmed = mediaPath.trim();

    // Leave external URLs untouched
    if (/^(?:https?:|data:|obsidian:|vault:)/i.test(trimmed)) {
      return trimmed;
    }

    // Normalize slashes
    let normalized = trimmed.replace(/\\/g, '/');

    // Remove leading "./"
    if (normalized.startsWith('./')) {
      normalized = normalized.substring(2);
    }

    const isExplicitRelative = normalized.startsWith('../');

    if (!isExplicitRelative) {
      // Ensure no duplicate slashes for vault-relative paths
      return normalized.replace(/\/{2,}/g, '/').replace(/^\/+/, '');
    }

    const baseSegments = parentFilePath
      ? parentFilePath.replace(/\\/g, '/').split('/').slice(0, -1)
      : [];

    const relativeSegments = normalized.split('/');
    const stack = [...baseSegments];

    for (const segment of relativeSegments) {
      if (!segment || segment === '.') {
        continue;
      }
      if (segment === '..') {
        if (stack.length > 0) {
          stack.pop();
        }
      } else {
        stack.push(segment);
      }
    }

    return stack.join('/');
  }

  /**
   * Parse a profile-only document into PostData
   * Profile documents have frontmatter with type: profile and contain user metadata
   */
  private parseProfileDocument(
    file: TFile,
    frontmatter: YamlFrontmatter,
    _content: string
  ): PostData {
    const crawledAt = frontmatter['crawledAt'] as string | undefined;
    const archivedDate = crawledAt ? new Date(crawledAt) : new Date(file.stat.ctime);
    const handle = (frontmatter['handle'] as string | undefined) || 'Unknown';
    const displayName = (frontmatter['displayName'] as string | undefined) || handle;

    // Extract avatar path - prioritize local avatar
    const avatarPath = frontmatter['avatar'] as string | undefined;
    const avatarUrl = frontmatter['avatarUrl'] as string | undefined;
    const avatarIsLocal = avatarPath && !avatarPath.startsWith('http');

    return {
      type: 'profile',
      platform: frontmatter.platform as Platform,
      id: `profile-${handle}`,
      url: (frontmatter['profileUrl'] as string | undefined) || '',
      filePath: file.path,
      archivedDate,
      author: {
        name: displayName,
        url: (frontmatter['profileUrl'] as string | undefined) || '',
        handle: handle,
        avatar: avatarIsLocal ? undefined : (avatarUrl || avatarPath),
        localAvatar: avatarIsLocal ? avatarPath : undefined,
        bio: frontmatter['bio'] as string | undefined,
        followers: frontmatter['followers'] as number | undefined,
        verified: frontmatter['verified'] as boolean | undefined,
      },
      content: {
        text: (frontmatter['bio'] as string | undefined) || '',
      },
      media: [], // Profile documents don't have media
      metadata: {
        timestamp: archivedDate,
      },
      profileMetadata: {
        displayName,
        handle,
        bio: frontmatter['bio'] as string | undefined,
        followers: frontmatter['followers'] as number | undefined,
        following: frontmatter['following'] as number | undefined,
        postsCount: frontmatter['postsCount'] as number | undefined,
        verified: frontmatter['verified'] as boolean | undefined,
        location: frontmatter['location'],
        profileUrl: frontmatter['profileUrl'] as string | undefined,
        crawledAt: archivedDate,
      },
    };

  }

  /**
   * Extract series information from frontmatter
   * Used for Brunch brunchbook, Naver Webtoon, etc.
   * Returns undefined if no series info is found
   */
  private extractSeriesInfo(frontmatter: YamlFrontmatter): import('../../../types/post').SeriesInfo | undefined {
    // Check for series ID - required field
    const seriesId = frontmatter.seriesId;
    if (!seriesId) {
      return undefined;
    }

    // Get series title (support both naming conventions)
    // - Instagram/others: series
    // - Brunch: seriesTitle
    const seriesTitle = frontmatter.series || (frontmatter['seriesTitle'] as string | undefined);

    // Get episode number (support both naming conventions)
    const episode = frontmatter.episode ?? (frontmatter['seriesEpisode'] as number | undefined);

    return {
      id: seriesId,
      title: seriesTitle || 'Unknown Series',
      url: frontmatter.seriesUrl,
      episode,
    };
  }

  // ---------------------------------------------------------------------------
  // PostIndexService integration
  // ---------------------------------------------------------------------------

  /**
   * Load a full PostData from a single file (on-demand).
   * Called by renderRealCard() when a skeleton enters the viewport.
   */
  async loadFullPost(filePath: string): Promise<PostData | null> {
    const file = this.vault.getFileByPath(filePath);
    if (!file) return null;
    return this.parseFile(file);
  }

  /**
   * Build a lightweight PostIndexEntry from a vault file.
   * Reads only the YAML frontmatter + minimal content to extract
   * filtering/sorting/search metadata without building a full PostData.
   */
  async buildIndexEntry(file: TFile): Promise<PostIndexEntry | null> {
    try {
      const content = await this.vault.cachedRead(file);

      // Try MetadataCache first
      let frontmatter: Record<string, unknown> | null = null;
      if (this.app?.metadataCache) {
        const cache = this.app.metadataCache.getFileCache(file);
        if (cache?.frontmatter) {
          frontmatter = cache.frontmatter;
        }
      }

      if (!frontmatter) {
        const parsed = this.parseFrontmatter(content);
        if (!parsed) return null;
        frontmatter = parsed;
      }

      if (!frontmatter['platform']) return null;

      // Skip author note files (type: 'social-archiver-author')
      if (frontmatter['type'] === 'social-archiver-author') return null;

      // Profile documents
      const isProfile = frontmatter['type'] === 'profile';

      // User-post validation
      if (frontmatter['platform'] === 'post' && !isProfile) {
        if (!frontmatter['author'] || !frontmatter['published'] && !frontmatter['archived']) {
          return null;
        }
      }

      const platform = frontmatter['platform'] as Platform;
      const isUserPost = platform === 'post';
      const publishedDate = frontmatter['published'] ? new Date(frontmatter['published'] as string) : undefined;
      const archivedDate = frontmatter['archived'] ? new Date(frontmatter['archived'] as string) : undefined;
      const metadataTimestamp = new Date(
        (frontmatter['published'] as string | undefined) ||
        (frontmatter['archived'] as string | undefined) ||
        file.stat.ctime
      );
      const isLocalOnly = isLocalOnlyFrontmatter(frontmatter);

      // Lightweight content extraction for search (just first section).
      // Composed posts: their text as written, like parseFile.
      const contentText = isComposedPostNote(frontmatter)
        ? readComposedNote(content).text
        : this.extractContentText(content);

      // Series info
      const seriesId = frontmatter['seriesId'] as string | undefined;
      const episodeNumber = (frontmatter['episode'] as number | undefined) ?? (frontmatter['seriesEpisode'] as number | undefined);

      // Count media: quick regex count instead of full parse
      let mediaCount = 0;
      if (frontmatter['media'] && Array.isArray(frontmatter['media'])) {
        mediaCount = (frontmatter['media'] as unknown[]).length;
      } else {
        // Quick count of embedded images/videos (approximate)
        const embedMatches = content.match(/!\[/g);
        mediaCount = embedMatches ? embedMatches.length : 0;
      }

      // Count comments from section header
      const commentsSection = content.match(/## 💬 Comments/);
      const commentCount = commentsSection ? (frontmatter['comments'] ?? 0) : 0;

      // Cheap on purpose — the flat primary field, or the presence of the hidden
      // block. No JSON parse: this runs for every note in the vault on a cold
      // index. Measured on a real vault the two always travel together, but the
      // block is checked too so a note that somehow carries only the array is
      // still findable.
      const hasPlace = Boolean(
        (typeof frontmatter['location'] === 'string' && frontmatter['location'].trim())
        || LocationBodyBlock.has(content),
      );

      // Transcribed filter projection. The body section is the ground truth —
      // frontmatter flags are only set at archive time (never by later whisper
      // jobs) and are user-strippable, so they serve as a fallback only.
      // TRANSCRIPT_HEADER_REGEX is /g — reset lastIndex around test() to avoid
      // the stateful-lastIndex bug on the shared regex.
      TRANSCRIPT_HEADER_REGEX.lastIndex = 0;
      const hasTranscript = TRANSCRIPT_HEADER_REGEX.test(content)
        || frontmatter['hasTranscript'] === true
        || frontmatter['videoTranscribed'] === true
        || Boolean(frontmatter['transcriptResultId'])
        || (Array.isArray(frontmatter['transcriptResultIds']) && frontmatter['transcriptResultIds'].length > 0);
      TRANSCRIPT_HEADER_REGEX.lastIndex = 0;

      // Cheap video detection: platform, video frontmatter flags, or a video
      // item in the frontmatter media array (string format "video:path" — see
      // the full-parse path above). No heavy parsing.
      const hasVideo = platform === 'youtube'
        || Boolean(frontmatter['videoId'])
        || frontmatter['videoDownloaded'] === true
        || (Array.isArray(frontmatter['media'])
          && (frontmatter['media'] as unknown[]).some(m =>
            typeof m === 'string' && m.startsWith('video:')));

      return PostIndexService.buildEntry(file, frontmatter, contentText, platform, {
        authorName: (isProfile ? frontmatter['displayName'] : frontmatter['author']) as string || 'Unknown',
        authorHandle: (frontmatter['authorHandle'] as string | undefined) || (frontmatter['handle'] as string | undefined),
        title: frontmatter['title'] as string | undefined,
        url: isUserPost ? file.path : ((frontmatter['originalUrl'] as string | undefined) || ''),
        tags: mergeTagListsCaseInsensitive(
          readFrontmatterStringArray(frontmatter['tags']),
          readFrontmatterStringArray(frontmatter['archiveTags'])
        ),
        hashtags: (frontmatter['hashtags'] as string[] | undefined) || [],
        like: frontmatter['like'] === true,
        archive: frontmatter['archive'] === true,
        isLocalOnly,
        subscribed: frontmatter['subscribed'] === true,
        subscriptionId: frontmatter['subscriptionId'] as string | undefined,
        hasPlace,
        hasTranscript,
        hasVideo,
        publishedDate,
        archivedDate,
        mediaCount,
        commentCount: typeof commentCount === 'number' ? commentCount : 0,
        likesCount: frontmatter['likes'] as number | undefined,
        commentsCount: frontmatter['comments'] as number | undefined,
        type: isProfile ? 'profile' : undefined,
        comment: frontmatter['comment'] as string | undefined,
        shareUrl: frontmatter['shareUrl'] as string | undefined,
        seriesId,
        episodeNumber,
        metadataTimestamp,
      });
    } catch {
      return null;
    }
  }

  /**
   * Chunked async generator: parse files in batches, yielding to the main thread
   * between batches so the UI stays responsive.
   *
   * @param files       Files to parse
   * @param batchSize   How many files to process per micro-batch
   * @param yieldMs     How long to yield to the main thread between batches (ms)
   */
  async *parseFilesChunked(
    files: TFile[],
    batchSize: number = 20,
    yieldMs: number = 8
  ): AsyncGenerator<PostIndexEntry[]> {
    for (let i = 0; i < files.length; i += batchSize) {
      const batch = files.slice(i, i + batchSize);
      const results = await Promise.all(
        batch.map(f => this.buildIndexEntry(f))
      );
      const valid = results.filter((e): e is PostIndexEntry => e !== null);
      if (valid.length > 0) {
        yield valid;
      }
      // Yield to main thread for UI responsiveness
      await new Promise<void>(resolve => window.setTimeout(resolve, yieldMs));
    }
  }

  /**
   * Collect all markdown files under a folder recursively.
   * Exposed as a public utility for PostIndexService integration.
   */
  collectMarkdownFiles(archivePath: string): TFile[] {
    const archiveFolder = this.vault.getFolderByPath(archivePath);
    if (!archiveFolder) return [];

    const files: TFile[] = [];
    const collect = (folder: VaultFolder): void => {
      for (const child of folder.children) {
        const childAsFolder = child as VaultFolder;
        if (childAsFolder.children) {
          collect(childAsFolder);
        } else {
          if (child instanceof TFile && child.extension === 'md') {
            files.push(child);
          }
        }
      }
    };
    collect(archiveFolder);
    return files;
  }
}
