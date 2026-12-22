/** Synthetic data shaped like X's web timeline responses. No real posts. */
export function tweet(id: string, overrides: { handle?: string; text?: string; legacy?: object; extra?: object } = {}) {
  return {
    __typename: 'Tweet',
    rest_id: id,
    core: { user_results: { result: { core: { screen_name: overrides.handle ?? 'alice', name: 'Alice' } } } },
    legacy: {
      full_text: overrides.text ?? `post ${id}`, created_at: 'Tue Dec 01 10:00:00 +0000 2026',
      conversation_id_str: id, favorite_count: 3, retweet_count: 2, reply_count: 1, quote_count: 0,
      ...overrides.legacy,
    },
    ...overrides.extra,
  };
}

export const entry = (result: object, item: object = {}) => ({
  content: { itemContent: { tweet_results: { result }, ...item } },
});

export const bottomCursor = { content: { cursorType: 'Bottom', value: 'next' } };

export const timeline = (entries: object[]) => ({
  data: { bookmark_timeline_v2: { timeline: { instructions: [{ type: 'TimelineAddEntries', entries }] } } },
});
