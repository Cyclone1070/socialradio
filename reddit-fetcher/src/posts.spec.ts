import { parseTopPosts } from './posts';

const feed = (posts: string) => `<shreddit-feed>${posts}</shreddit-feed>`;

// Captured from the rendered Reddit thread DOM on 2026-12-16. Attributes not
// read by the parser are trimmed, but IDs, titles, authors, timestamps, and
// the removal banner are from the real posts.
const LIVE_DELETED_AUTHOR_POST =
  '<shreddit-post permalink="/r/AskReddit/comments/1yh6f0m/whats_a_bad_career_to_enter_right_now/" view-context="CommentsPage" comment-count="4396" created-timestamp="2026-12-10T01:21:29.905000+0000" domain="self.AskReddit" id="t3_1yh6f0m" post-title="What’s a bad career to enter right now?" post-language="en" post-type="text" score="10615" upvote-ratio="0.9656677912284183" subreddit-id="t5_2qh1i" subreddit-prefixed-name="r/AskReddit" author="[deleted]" is-author-deleted="" data-expected-lcp="" subreddit-name="AskReddit"></shreddit-post>';

const DELETED_BY_USER_POST =
  '<shreddit-post permalink="/r/AITAH/comments/1io76zy/deleted_by_user/" view-context="CommentsPage" comment-count="10" created-timestamp="2025-02-13T01:07:37.201000+0000" domain="self.AITAH" id="t3_1io76zy" post-title="[deleted by user]" post-language="en" score="0" subreddit-prefixed-name="r/AITAH" author="[deleted]" is-author-deleted="" disabled="" show-full-content="" archived=""></shreddit-post>';

const REDDIT_REMOVED_FILTER_POST =
  '<shreddit-post permalink="/r/AITAH/comments/1io7wsm/i_will_create_stunning_aigenerated_headshots_for/" view-context="CommentsPage" comment-count="0" created-timestamp="2025-02-13T01:42:57.145000+0000" domain="self.AITAH" id="t3_1io7wsm" post-title="I Will Create Stunning AI-Generated Headshots for LinkedIn, CV, Instagram &amp; More" post-language="en" post-type="text" score="1" upvote-ratio="1" subreddit-prefixed-name="r/AITAH" author-id="t2_1j5kgyohvj" author="Acrobatic-Worth-3224" data-expected-lcp="" subreddit-name="AITAH"><div slot="post-removed-banner"><span>Sorry, this post was removed by Reddit’s filters.</span></div></shreddit-post>';

describe('parseTopPosts', () => {
  it('keeps the live post whose author is deleted', () => {
    expect(parseTopPosts(feed(LIVE_DELETED_AUTHOR_POST))).toEqual([
      {
        id: '1yh6f0m',
        title: 'What’s a bad career to enter right now?',
        selftext: '',
        author: '[deleted]',
        score: 10615,
        created_utc: 1796865689,
      },
    ]);
  });

  it('drops the post whose title is [deleted by user]', () => {
    expect(parseTopPosts(feed(DELETED_BY_USER_POST))).toEqual([]);
  });

  it('drops a post with Reddit filters’ removed banner even when its title looks live', () => {
    expect(parseTopPosts(feed(REDDIT_REMOVED_FILTER_POST))).toEqual([]);
  });

  it('drops posts without an id or title', () => {
    const html = feed(
      '<shreddit-post id="t3_abc" post-title="" author="a" score="1"></shreddit-post>' +
        '<shreddit-post post-title="No id" author="a" score="1"></shreddit-post>',
    );

    expect(parseTopPosts(html)).toEqual([]);
  });
});

describe('parseTopPosts body', () => {
  it('reads the rendered body from Reddit’s shreddit-post-text-body slot', () => {
    const liveTextPost =
      '<shreddit-post permalink="/r/AITAH/comments/1yjedq4/aitah_for_weirding_out_the_teenagers_hooking_up/" view-context="CommentsPage" comment-count="547" created-timestamp="2026-12-12T21:34:05.485000+0000" domain="self.AITAH" id="t3_1yjedq4" post-title="AITAH for weirding out the teenagers hooking up in my driveway?" post-language="en" post-type="text" score="7182" subreddit-prefixed-name="r/AITAH" author-id="t2_acorjru9" author="DarePatient2262" subreddit-name="AITAH">' +
      '<shreddit-post-text-body slot="text-body" post-id="t3_1yjedq4" view-context="CommentsPage" feed-view-type="cardView" subreddit-prefixed-name="r/AITAH" show-full-content=""><div class="text-neutral-content" slot="text-body"><div data-post-click-location="text-body"><div class="md" about="t3_1yjedq4"><p>One.</p><p>Two.</p></div></div></div></shreddit-post-text-body>' +
      '</shreddit-post>';

    expect(parseTopPosts(feed(liveTextPost))[0].selftext).toBe('One. Two.');
  });
});
