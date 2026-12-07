import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectProfileLink, isDirectProfilePath } from '../profile-link';

/** The table the share-sheet ports and the app's getSubscriptionTargetUrl also run. */
function readTable(): Array<{ input: string; expected: boolean }> {
  return readFileSync('mobile-app/plugins/share-profile-links.tsv', 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '' && !line.startsWith('#'))
    .map((line) => {
      const [input, expected, extra] = line.split('\t');
      if (!input || extra !== undefined || (expected !== 'true' && expected !== 'false')) {
        throw new Error(`bad row: ${line}`);
      }
      return { input, expected: expected === 'true' };
    });
}

describe('share-profile-links.tsv', () => {
  const rows = readTable();

  it('has rows on both sides', () => {
    expect(rows.length).toBeGreaterThan(20);
    expect(rows.some((row) => row.expected)).toBe(true);
    expect(rows.some((row) => !row.expected)).toBe(true);
  });

  it.each(rows)('$input → $expected', ({ input, expected }) => {
    expect(detectProfileLink(input) !== null).toBe(expected);
  });
});

describe('detectProfileLink', () => {
  it.each([
    ['https://www.instagram.com/natgeo/?hl=en', 'instagram', 'natgeo'],
    ['https://www.instagram.com/@natgeo', 'instagram', 'natgeo'],
    ['https://twitter.com/Jack?s=21', 'x', 'Jack'],
    ['https://m.facebook.com/natgeo/', 'facebook', 'natgeo'],
    ['https://www.facebook.com/profile.php?id=100064123456789', 'facebook', '100064123456789'],
    ['https://www.facebook.com/people/somename', 'facebook', 'somename'],
    ['https://www.facebook.com/people/%ED%99%8D%EA%B8%B8%EB%8F%99', 'facebook', '홍길동'],
    ['https://tiktok.com/@scout2015/', 'tiktok', 'scout2015'],
    ['https://www.youtube.com/@mkbhd', 'youtube', 'mkbhd'],
    ['https://www.youtube.com/channel/UCBJycsmduvYEL83R_U4JriQ', 'youtube', 'UCBJycsmduvYEL83R_U4JriQ'],
    ['https://m.youtube.com/c/somechannel', 'youtube', 'somechannel'],
    ['https://www.youtube.com/user/someuser/', 'youtube', 'someuser'],
    ['https://bsky.app/profile/jay.bsky.team', 'bluesky', 'jay.bsky.team'],
  ])('%s → %s / %s', (input, platform, handle) => {
    expect(detectProfileLink(input)).toEqual({ platform, url: input, handle });
  });

  it('has no handle for profile.php without an id', () => {
    expect(detectProfileLink('https://www.facebook.com/profile.php')).toEqual({
      platform: 'facebook',
      url: 'https://www.facebook.com/profile.php',
      handle: null,
    });
  });

  it('keeps a malformed escape as typed', () => {
    expect(detectProfileLink('https://x.com/a%zz')?.handle).toBe('a%zz');
  });

  it('trims and adds https:// to scheme-less input', () => {
    expect(detectProfileLink('  instagram.com/natgeo \n')).toEqual({
      platform: 'instagram',
      url: 'https://instagram.com/natgeo',
      handle: 'natgeo',
    });
    expect(detectProfileLink('HTTP://X.com/jack')?.url).toBe('HTTP://X.com/jack');
  });

  it.each(['', '   ', 'natgeo', '@natgeo', 'not a url', 'ftp://instagram.com/natgeo', 'https://constructor/x'])(
    'rejects %j',
    (input) => {
      expect(detectProfileLink(input)).toBeNull();
    },
  );
});

describe('isDirectProfilePath', () => {
  it.each([
    ['mastodon', 'https://m.s/@a', true],
    ['mastodon', 'https://m.s/users/a/', true],
    ['mastodon', 'https://m.s/@a/123', false],
    ['facebook', 'https://www.facebook.com/permalink.php?story_fbid=1&id=2', false],
    ['facebook', 'https://www.facebook.com/natgeo', true],
    ['threads', 'https://www.threads.net/@zuck', false],
  ])('%s %s → %s', (platform, url, expected) => {
    expect(isDirectProfilePath(platform, new URL(url))).toBe(expected);
  });
});

/** A port's three reserved lists, read from its source (declaration order: Instagram, X, Facebook). */
function reservedLists(file: string, names: readonly string[]): string[][] {
  const source = readFileSync(file, 'utf8');
  return names.map((name) => {
    const body = source.match(new RegExp(`${name}[^\\[(]*[\\[(]([^\\])]*)[\\])]`))?.[1];
    if (!body) throw new Error(`${name} not found in ${file}`);
    return [...body.matchAll(/['"]([a-z_]+)['"]/g)].map((match) => match[1]!);
  });
}

describe('reserved first segments', () => {
  const lists = reservedLists('shared/platforms/profile-link.ts', ['INSTAGRAM_RESERVED', 'X_RESERVED', 'FACEBOOK_RESERVED']);

  it('are the same words in the Swift and Kotlin ports', () => {
    const native = ['instagramReserved', 'xReserved', 'facebookReserved'];
    expect(reservedLists('mobile-app/plugins/ShareProfileLink.swift', native)).toEqual(lists);
    expect(reservedLists('mobile-app/plugins/android-share-activity/kotlin/ShareProfileLink.kt', native)).toEqual(lists);
  });

  it('are never a profile, in any case', () => {
    const hosts = ['www.instagram.com', 'x.com', 'www.facebook.com'];
    lists.forEach((words, i) => {
      expect(words.length).toBeGreaterThan(10);
      for (const word of words) {
        expect(detectProfileLink(`https://${hosts[i]}/${word}`)).toBeNull();
        expect(detectProfileLink(`https://${hosts[i]}/${word.toUpperCase()}/`)).toBeNull();
      }
    });
  });
});
