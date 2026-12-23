/** Synthetic data shaped like X's web timeline responses. No real posts. */
export function tweet(id: string, overrides: { handle?: string; text?: string; extra?: object } = {}) {
  return {
    __typename: 'Tweet',
    rest_id: id,
    core: { user_results: { result: { core: { screen_name: overrides.handle ?? 'alice', name: 'Alice' } } } },
    details: { full_text: overrides.text ?? `post ${id}`, created_at_ms: Date.UTC(2026, 11, 1, 10) },
    counts: { favorite_count: 3, retweet_count: 2, reply_count: 1, quote_count: 0 },
    legacy: { conversation_id_str: id },
    ...overrides.extra,
  };
}

export const entry = (result: object, item: object = {}) => ({
  content: { itemContent: { tweet_results: { result }, ...item } },
});

export const bottomCursor = { content: { cursor_type: 'Bottom', value: 'next' } };

export const timeline = (entries: object[]) => ({
  data: { bookmark_timeline_v2: { timeline: { instructions: [{ __typename: 'TimelineAddEntries', entries }] } } },
});

/** Script X puts in a page's HTML to hand the first responses to its web app. */
export const embedded = (operation: string, body: object): string => {
  const value = JSON.stringify(JSON.stringify(body)).replaceAll('<', '\\x3C');
  return `<script>void (() => { const $R = []; return [$R[1]={kind:0,requestId:0,key:"k{\\"a\\":1}",name:"viewerQuery"},`
    + `$R[2]={kind:0,requestId:7,key:"k{\\"b\\":1}",name:"${operation}"},`
    + `$R[3]={kind:1,requestId:7,key:"k{\\"b\\":1}",result:$R[4]={kind:0,value:${value}}}]; })()</script>`;
};
