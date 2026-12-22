export type Media = { type: 'photo' | 'video' | 'animated_gif'; url: string };

export type Post = {
  id: string;
  url: string;
  author: { handle: string; name: string };
  text: string;
  createdAt: string;
  conversationId?: string;
  inReplyToId?: string;
  counts: { likes: number; reposts: number; replies: number; quotes: number };
  links: string[];
  media: Media[];
  quoted?: Post;
  repostOf?: Post;
};

/**
 * Why collection stopped. `end`: X reported no more posts. `idle`: scrolling loaded nothing
 * further, so the list may be incomplete. `rate-limited`: X refused a later page.
 */
export type StopReason = 'limit' | 'end' | 'idle' | 'rate-limited';

export type PostList = { posts: Post[]; stopReason: StopReason };
