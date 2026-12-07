import { describe, expect, it } from 'vitest';
import { PostDataSchema } from '../../types/post';

/**
 * Guard for every released plugin: the server now sends Instagram tags
 * (Accounts & Authors S4a). Unknown keys must be stripped, and each
 * metadata.taggedUsers entry (built by workers/src/utils/instagram-tags.ts
 * taggedUsersFromMedia, copied here as a literal) must pass the zod schema.
 */
describe('PostDataSchema with Instagram tags', () => {
  const post = {
    platform: 'instagram',
    id: 'CarouselC01',
    url: 'https://www.instagram.com/p/CarouselC01/',
    author: { name: 'Fixture Account', url: 'https://www.instagram.com/fixture_account/', id: '1001' },
    content: { text: 'caption' },
    media: [
      {
        type: 'image',
        url: 'https://scontent.cdninstagram.com/1.jpg',
        taggedAccounts: [{ id: '2001', handle: 'tagged_one', name: 'Tagged One', x: 0.1, y: 0.2 }],
      },
      { type: 'image', url: 'https://scontent.cdninstagram.com/2.jpg', taggedAccounts: [{ handle: 'no_id' }] },
    ],
    metadata: {
      timestamp: '2026-12-07T00:00:00.000Z',
      taggedUsers: [
        { handle: 'tagged_one', name: 'Tagged One', id: '2001', url: 'https://www.instagram.com/tagged_one/' },
        { handle: 'no_id', name: 'no_id', id: '', url: 'https://www.instagram.com/no_id/' },
      ],
      collaborators: [{ id: '3001', handle: 'collab_account' }],
    },
  };

  it('parses, keeps taggedUsers and strips the fields it does not know', () => {
    const parsed = PostDataSchema.parse(post);
    expect(parsed.metadata.taggedUsers).toEqual(post.metadata.taggedUsers);
    expect(parsed.media[0]).not.toHaveProperty('taggedAccounts');
    expect(parsed.author).not.toHaveProperty('id');
    expect(parsed.metadata).not.toHaveProperty('collaborators');
  });

  it('rejects a taggedUsers entry missing one of its four strings (why the server always fills them)', () => {
    const broken = { ...post, metadata: { ...post.metadata, taggedUsers: [{ handle: 'a', name: 'a', url: 'https://www.instagram.com/a/' }] } };
    expect(PostDataSchema.safeParse(broken).success).toBe(false);
  });
});
