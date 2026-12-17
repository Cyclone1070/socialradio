import { parseTopPosts } from './posts';
import {
  GALLERY_POST,
  IMAGE_POST,
  LINK_POST,
  REDDIT_LINK_POST,
  TEXT_POST,
  UNKNOWN_POST,
  VIDEO_POST,
  YOUTUBE_LINK_POST,
} from './fixtures/post-feed.fixtures';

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
        url: 'https://www.reddit.com/r/AskReddit/comments/1yh6f0m/whats_a_bad_career_to_enter_right_now/',
        kind: 'text',
        link_url: null,
        image_urls: [],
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

describe('parseTopPosts material fields', () => {
  it('carries the absolute permalink and text kind for a text post', () => {
    expect(parseTopPosts(feed(TEXT_POST))).toEqual([
      {
        id: '1yh6f0m',
        title: 'What’s a bad career to enter right now?',
        selftext: '',
        author: '[deleted]',
        score: 10615,
        created_utc: 1796865689,
        url: 'https://www.reddit.com/r/AskReddit/comments/1yh6f0m/whats_a_bad_career_to_enter_right_now/',
        kind: 'text',
        link_url: null,
        image_urls: [],
      },
    ]);
  });

  it('extracts an image post URL and ignores the community avatar', () => {
    expect(parseTopPosts(feed(IMAGE_POST))).toEqual([
      {
        id: '1img001',
        title: 'A sunset over the bay',
        selftext: '',
        author: 'harbour_lens',
        score: 812,
        created_utc: 1796955300,
        url: 'https://www.reddit.com/r/pics/comments/1img001/a_sunset_over_the_bay/',
        kind: 'image',
        link_url: null,
        image_urls: ['https://i.redd.it/abc123sunset.jpeg'],
      },
    ]);
  });

  it('reads an image URL from the media container when content-href is absent', () => {
    const html =
      '<shreddit-post permalink="/r/pics/comments/img2/a_photo/" id="t3_img2" post-title="A photo" post-type="image" author="a" score="1" created-timestamp="2026-12-11T02:15:00.000000+0000">' +
      '<div slot="post-media-container"><img src="https://i.redd.it/fromdom.jpeg" alt="A photo" /></div>' +
      '</shreddit-post>';

    expect(parseTopPosts(feed(html))[0].image_urls).toEqual([
      'https://i.redd.it/fromdom.jpeg',
    ]);
  });

  it('preserves gallery order and extracts every gallery image URL', () => {
    expect(parseTopPosts(feed(GALLERY_POST))).toEqual([
      {
        id: '1gal001',
        title: 'Three studies',
        selftext: '',
        author: 'study_keeper',
        score: 356,
        created_utc: 1796960710,
        url: 'https://www.reddit.com/r/Art/comments/1gal001/three_studies/',
        kind: 'gallery',
        link_url: null,
        image_urls: [
          'https://i.redd.it/gal001first.jpeg',
          'https://preview.redd.it/gal001second.png?width=1080&format=png&auto=webp&s=bbbb',
          'https://i.redd.it/gal001third.webp',
        ],
      },
    ]);
  });

  it('orders gallery pages by their page slot number, not DOM order', () => {
    const html =
      '<shreddit-post permalink="/r/Art/comments/galorder/a_set/" id="t3_galorder" post-title="A set" post-type="gallery" author="a" score="1" created-timestamp="2026-12-11T03:45:10.250000+0000">' +
      '<div slot="post-media-container"><gallery-carousel><ul>' +
      '<li slot="page-10"><img src="https://i.redd.it/tenth.jpeg" /></li>' +
      '<li slot="page-2"><img src="https://i.redd.it/second.jpeg" /></li>' +
      '</ul></gallery-carousel></div></shreddit-post>';

    expect(parseTopPosts(feed(html))[0].image_urls).toEqual([
      'https://i.redd.it/second.jpeg',
      'https://i.redd.it/tenth.jpeg',
    ]);
  });

  it('extracts a link post external target', () => {
    expect(parseTopPosts(feed(LINK_POST))).toEqual([
      {
        id: '1link001',
        title: 'Harbour reopens after storm',
        selftext: '',
        author: 'wire_reader',
        score: 1420,
        created_utc: 1797048306,
        url: 'https://www.reddit.com/r/worldnews/comments/1link001/harbour_reopens/',
        kind: 'link',
        link_url: 'https://example.com/story?utm_source=reddit',
        image_urls: [],
      },
    ]);
  });

  it('classifies a crosspost as a reddit link and resolves its relative target', () => {
    expect(parseTopPosts(feed(REDDIT_LINK_POST))).toEqual([
      {
        id: '1cross01',
        title: 'Cute dog',
        selftext: '',
        author: 'crossposter',
        score: 64,
        created_utc: 1797051967,
        url: 'https://www.reddit.com/r/aww/comments/1cross01/cute_dog/',
        kind: 'reddit_link',
        link_url:
          'https://www.reddit.com/r/rarepuppers/comments/1orig001/very_good_dog/',
        image_urls: [],
      },
    ]);
  });

  it('classifies a link post pointing at a Reddit thread as a reddit link', () => {
    const html =
      '<shreddit-post permalink="/r/aww/comments/1copy01/copied/" id="t3_1copy01" post-title="Copied" post-type="link" author="a" score="1" created-timestamp="2026-12-12T05:06:07.000000+0000" content-href="https://www.reddit.com/r/rarepuppers/comments/1orig001/very_good_dog/"></shreddit-post>';

    expect(parseTopPosts(feed(html))[0]).toMatchObject({
      kind: 'reddit_link',
      link_url:
        'https://www.reddit.com/r/rarepuppers/comments/1orig001/very_good_dog/',
    });
  });

  it('classifies a video post without exposing media or a link target', () => {
    expect(parseTopPosts(feed(VIDEO_POST))).toEqual([
      {
        id: '1vid001',
        title: 'A close call',
        selftext: '',
        author: 'clip_chaser',
        score: 5012,
        created_utc: 1797055628,
        url: 'https://www.reddit.com/r/nextfuckinglevel/comments/1vid001/close_call/',
        kind: 'video',
        link_url: null,
        image_urls: [],
      },
    ]);
  });

  it('classifies an external video link as video', () => {
    expect(parseTopPosts(feed(YOUTUBE_LINK_POST))[0]).toMatchObject({
      kind: 'video',
      link_url: null,
      image_urls: [],
    });
  });

  it('classifies an unsupported declared post type as unknown', () => {
    expect(parseTopPosts(feed(UNKNOWN_POST))).toEqual([
      {
        id: '1poll001',
        title: 'Best choice?',
        selftext: '',
        author: 'poll_maker',
        score: 12,
        created_utc: 1797062950,
        url: 'https://www.reddit.com/r/AskReddit/comments/1poll001/best_choice/',
        kind: 'unknown',
        link_url: null,
        image_urls: [],
      },
    ]);
  });

  it('does not carry a non-http link target', () => {
    const html =
      '<shreddit-post permalink="/r/x/comments/bad/bad/" id="t3_bad" post-title="Bad" post-type="link" author="a" score="1" created-timestamp="2026-12-12T04:05:06.000000+0000" content-href="javascript:alert(1)"></shreddit-post>';

    expect(parseTopPosts(feed(html))[0]).toMatchObject({
      kind: 'link',
      link_url: null,
    });
  });

  it('drops a removed gallery post before exposing its media', () => {
    const removed = GALLERY_POST.replace(
      '</shreddit-post>',
      '<div slot="post-removed-banner"><span>Sorry, this post was removed by Reddit’s filters.</span></div></shreddit-post>',
    );

    expect(parseTopPosts(feed(removed))).toEqual([]);
  });
});
