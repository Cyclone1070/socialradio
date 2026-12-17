import { JSDOM } from 'jsdom';
import request from 'supertest';
import { RedditScraper } from './scraper';
import { createApp } from './app';
import { Pacer } from './pacer';
import pino from 'pino';
import { waitForStableTree } from './dom';

jest.mock('playwright-extra', () => ({
  chromium: { use: jest.fn(), connect: jest.fn() },
}));
jest.mock('puppeteer-extra-plugin-stealth', () => ({
  __esModule: true,
  default: jest.fn(() => ({})),
}));
jest.mock('./comment-collection', () => {
  const actual = jest.requireActual<typeof import('./comment-collection')>(
    './comment-collection',
  );
  return { ...actual, collectComments: jest.fn() };
});
jest.mock('fingerprint-generator', () => ({
  FingerprintGenerator: jest.fn().mockImplementation(() => ({
    getFingerprint: jest.fn(() => ({
      fingerprint: {
        navigator: { userAgent: 'test-ua', language: 'en-US' },
        screen: { width: 1920, height: 1080 },
      },
    })),
  })),
}));

process.env.REDDIT_EMBED_COMMENTS = 'false';
const livePostState = {
  present: true,
  author: 'author',
  title: 'Post title',
  selftext: '',
  removedBanner: '',
};

const { chromium } = jest.requireMock<{
  chromium: { use: jest.Mock; connect: jest.Mock };
}>('playwright-extra');

function makePageMock() {
  const page = {
    on: jest.fn(),
    off: jest.fn(),
    goto: jest.fn().mockResolvedValue(undefined),
    waitForSelector: jest.fn().mockResolvedValue(true),
    waitForFunction: jest.fn().mockResolvedValue(undefined),
    evaluate: jest.fn((fn: () => unknown) => {
      if (fn.name === 'readPostAvailability') return livePostState;
      return undefined;
    }) as jest.Mock,
    close: jest.fn().mockResolvedValue(undefined),
    context: jest.fn(),
    url: jest
      .fn()
      .mockReturnValue('https://www.reddit.com/r/webdev/comments/postabc/'),
  };
  return page;
}

function makeBrowserMock(page: ReturnType<typeof makePageMock>) {
  return {
    newContext: jest.fn().mockResolvedValue({
      newPage: jest.fn().mockResolvedValue(page),
      close: jest.fn().mockResolvedValue(undefined),
    }),
    close: jest.fn().mockResolvedValue(undefined),
  };
}

function makeFakeLogger() {
  return {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    fatal: jest.fn(),
  } as unknown as pino.Logger;
}

describe('RedditScraper.fetchTopPosts', () => {
  const feedHtml =
    '<shreddit-post id="t3_abc" post-title="Post title" author="u1" score="500" created-timestamp="2026-11-13T00:00:00.000000+0000"></shreddit-post>';

  it('parses rendered posts without a .json request', async () => {
    const page = makePageMock();
    page.evaluate.mockImplementation((fn: () => unknown) => {
      switch (fn.name) {
        case 'readPostFeed':
          return { html: feedHtml, count: 1, valid: true };
        case 'scrollForMorePosts':
          return 1;
        case 'waitForPostGrowth':
          return false;
        default:
          if (fn.name === 'findVisibleContinuationLinks') return [];
          if (fn.name === 'dismissLoginModal') return 0;
          throw new Error(`unexpected evaluate: ${fn.name}`);
      }
    });
    chromium.connect.mockResolvedValue(makeBrowserMock(page));

    const scraper = new RedditScraper('ws://browserless:3000');
    const result = await scraper.fetchTopPosts('webdev', { limit: 10 });

    expect(result).toEqual({
      posts: [
        {
          id: 'abc',
          title: 'Post title',
          selftext: '',
          author: 'u1',
          score: 500,
          created_utc: 1794528000,
          url: null,
          kind: 'unknown',
          link_url: null,
          image_urls: [],
        },
      ],
      after: null,
      isInvalid: false,
    });
    expect(page.goto).toHaveBeenCalledWith(
      'https://www.reddit.com/r/webdev/top/?t=week',
      expect.anything(),
    );
    expect(JSON.stringify(page.evaluate.mock.calls)).not.toContain('.json');
  });

  it('scrolls the feed and returns posts that render after the first snapshot', async () => {
    const page = makePageMock();
    const one = feedHtml;
    const three = ['abc', 'def', 'ghi']
      .map(
        (id) =>
          `<shreddit-post id="t3_${id}" post-title="Post ${id}" author="u1" score="5" created-timestamp="2026-11-13T00:00:00.000000+0000"></shreddit-post>`,
      )
      .join('');
    let reads = 0;
    page.evaluate.mockImplementation((fn: () => unknown) => {
      switch (fn.name) {
        case 'readPostFeed':
          reads += 1;
          return reads === 1
            ? { html: one, count: 1, valid: true }
            : { html: three, count: 3, valid: true };
        case 'scrollForMorePosts':
          return 3;
        case 'waitForPostGrowth':
          return true;
        default:
          throw new Error(`unexpected evaluate: ${fn.name}`);
      }
    });
    chromium.connect.mockResolvedValue(makeBrowserMock(page));

    const scraper = new RedditScraper('ws://browserless:3000');
    const result = await scraper.fetchTopPosts('webdev', { limit: 10 });

    expect(result.posts.map((post) => post.id)).toEqual(['abc', 'def', 'ghi']);
    expect(
      page.evaluate.mock.calls.some(
        ([fn]: [() => unknown]) => fn.name === 'scrollForMorePosts',
      ),
    ).toBe(true);
  });

  it('uses the feed reload-url to fetch the next server-rendered page', async () => {
    const page = makePageMock();
    const first =
      '<shreddit-post id="t3_abc" post-title="Post abc" author="u1" score="5" created-timestamp="2026-11-13T00:00:00.000000+0000"></shreddit-post>';
    const second =
      '<shreddit-post id="t3_def" post-title="Post def" author="u1" score="4" created-timestamp="2026-11-13T00:00:00.000000+0000"></shreddit-post>';
    page.evaluate.mockImplementation((fn: () => unknown) => {
      switch (fn.name) {
        case 'readPostFeed':
          return {
            html: first,
            count: 1,
            valid: true,
            reloadUrl:
              '/svc/shreddit/community-more-posts/top/?t=WEEK&name=webdev',
          };
        case 'fetchMorePosts':
          return { ok: true, html: second, count: 1 };
        default:
          throw new Error(`unexpected evaluate: ${fn.name}`);
      }
    });
    chromium.connect.mockResolvedValue(makeBrowserMock(page));

    const scraper = new RedditScraper('ws://browserless:3000');
    const result = await scraper.fetchTopPosts('webdev', { limit: 2 });

    expect(result.posts.map((post) => post.id)).toEqual(['abc', 'def']);
    expect(page.evaluate).toHaveBeenCalledWith(
      expect.any(Function),
      expect.stringContaining('after=t3_abc'),
    );
  });

  it('returns isInvalid true when the subreddit shell has no feed', async () => {
    const page = makePageMock();
    page.evaluate.mockResolvedValue({ html: '', count: 0, valid: false });
    chromium.connect.mockResolvedValue(makeBrowserMock(page));

    const scraper = new RedditScraper('ws://browserless:3000');
    const result = await scraper.fetchTopPosts('deadsub', { limit: 10 });

    expect(result).toEqual({ posts: [], after: null, isInvalid: true });
  });
});

describe('RedditScraper.exists', () => {
  it('waits for the feed before deciding, so a slow render is not a false negative', async () => {
    const page = makePageMock();
    page.evaluate
      .mockResolvedValueOnce({ html: '', count: 0, valid: false })
      .mockResolvedValue({ html: '', count: 0, valid: true });
    chromium.connect.mockResolvedValue(makeBrowserMock(page));

    const scraper = new RedditScraper('ws://browserless:3000');

    await expect(scraper.exists('webdev')).resolves.toBe(true);
    expect(page.waitForSelector).toHaveBeenCalledWith(
      'shreddit-feed, shreddit-subreddit-header',
      expect.anything(),
    );
  });

  it('is true when the rendered page has a feed or header', async () => {
    const page = makePageMock();
    page.evaluate.mockResolvedValue({ html: '', count: 0, valid: true });
    chromium.connect.mockResolvedValue(makeBrowserMock(page));

    const scraper = new RedditScraper('ws://browserless:3000');

    await expect(scraper.exists('webdev')).resolves.toBe(true);
  });

  it('is false for the empty shell of a missing subreddit', async () => {
    const page = makePageMock();
    page.evaluate.mockResolvedValue({ html: '', count: 0, valid: false });
    chromium.connect.mockResolvedValue(makeBrowserMock(page));

    const scraper = new RedditScraper('ws://browserless:3000');

    await expect(
      scraper.exists('this_subreddit_cannot_exist_9f3a2b'),
    ).resolves.toBe(false);
  });
});

describe('RedditScraper.fetchPostComments', () => {
  const { collectComments } = jest.requireMock<{ collectComments: jest.Mock }>(
    './comment-collection',
  );

  const collected = {
    comments: [
      {
        id: 'c1',
        body: 'body',
        author: 'a1',
        score: 5,
        parent_id: 'postabc',
        created_utc: 111,
      },
    ],
    renderedCount: 2,
    expandedCount: 1,
  };

  beforeEach(() => {
    collectComments.mockReset();
    chromium.connect.mockReset();
  });

  it('opens the thread and delegates expansion to the collector', async () => {
    const page = makePageMock();
    chromium.connect.mockResolvedValue(makeBrowserMock(page));
    collectComments.mockResolvedValue(collected);

    const scraper = new RedditScraper('ws://browserless:3000');
    const result = await scraper.fetchPostComments('webdev', 'postabc', {
      settleMs: 0,
    });

    expect(result).toEqual(collected.comments);
    expect(page.goto).toHaveBeenCalledWith(
      'https://www.reddit.com/r/webdev/comments/postabc/?sort=top',
      expect.anything(),
    );
    expect(page.waitForSelector).toHaveBeenCalledWith(
      'shreddit-comment',
      expect.anything(),
    );
    expect(page.evaluate).toHaveBeenCalledWith(waitForStableTree, {
      quietMs: 250,
      maxMs: 3000,
    });
    const [readerArg, optionsArg] = collectComments.mock.calls[0] as [
      { readTree: unknown; clickMoreBatch: unknown },
      {
        postId: string;
        budgetMs: number;
        cap: number;
        wordGoal: number;
        collectContinuations: unknown;
      },
    ];
    expect(typeof readerArg.readTree).toBe('function');
    expect(typeof readerArg.clickMoreBatch).toBe('function');
    expect(optionsArg.postId).toBe('postabc');
    expect(optionsArg.cap).toBe(3_000);
    expect(optionsArg.wordGoal).toBe(3_000);
    expect(optionsArg.budgetMs).toBeLessThanOrEqual(85_000);
    expect(typeof optionsArg.collectContinuations).toBe('function');
  });

  it('skips comments when the thread post title is [deleted by user]', async () => {
    const page = makePageMock();
    page.evaluate.mockImplementation((fn: () => unknown) => {
      if (fn.name === 'isForbiddenPage') return false;
      if (fn.name === 'waitForStableTree') return 0;
      if (fn.name === 'readPostAvailability') {
        return {
          present: true,
          author: '[deleted]',
          title: '[deleted by user]',
          selftext: '',
          removedBanner: '',
        };
      }
      throw new Error(`unexpected evaluate: ${fn.name}`);
    });
    chromium.connect.mockResolvedValue(makeBrowserMock(page));

    const scraper = new RedditScraper('ws://browserless:3000');
    const result = await scraper.fetchPostComments('webdev', 'postabc', {
      settleMs: 0,
    });

    expect(result).toEqual([]);
    expect(collectComments).not.toHaveBeenCalled();
  });

  it('skips comments when the thread has the real Reddit-filters removed banner', async () => {
    const page = makePageMock();
    page.evaluate.mockImplementation((fn: () => unknown) => {
      if (fn.name === 'isForbiddenPage') return false;
      if (fn.name === 'waitForStableTree') return 0;
      if (fn.name === 'readPostAvailability') {
        return {
          present: true,
          author: 'Acrobatic-Worth-3224',
          title:
            'I Will Create Stunning AI-Generated Headshots for LinkedIn, CV, Instagram & More',
          selftext: '',
          removedBanner: 'Sorry, this post was removed by Reddit’s filters.',
        };
      }
      throw new Error(`unexpected evaluate: ${fn.name}`);
    });
    chromium.connect.mockResolvedValue(makeBrowserMock(page));

    const scraper = new RedditScraper('ws://browserless:3000');
    const result = await scraper.fetchPostComments('webdev', 'postabc', {
      settleMs: 0,
    });

    expect(result).toEqual([]);
    expect(collectComments).not.toHaveBeenCalled();
  });

  it('keeps comments when the thread author is deleted but the post content is live', async () => {
    const page = makePageMock();
    page.evaluate.mockImplementation((fn: () => unknown) => {
      if (fn.name === 'readPostAvailability') {
        return {
          present: true,
          author: '[deleted]',
          title: 'What’s a bad career to enter right now?',
          selftext: '',
          removedBanner: '',
        };
      }
      return undefined;
    });
    chromium.connect.mockResolvedValue(makeBrowserMock(page));
    collectComments.mockResolvedValue(collected);

    const scraper = new RedditScraper('ws://browserless:3000');
    const result = await scraper.fetchPostComments('webdev', 'postabc', {
      settleMs: 0,
    });

    expect(result).toEqual(collected.comments);
    expect(collectComments).toHaveBeenCalled();
  });

  it('opens the thread in Reddit controversial order when requested', async () => {
    const page = makePageMock();
    chromium.connect.mockResolvedValue(makeBrowserMock(page));
    collectComments.mockResolvedValue(collected);

    const scraper = new RedditScraper('ws://browserless:3000');
    await scraper.fetchPostComments('webdev', 'postabc', {
      settleMs: 0,
      commentSort: 'controversial',
    });

    expect(page.goto).toHaveBeenCalledWith(
      'https://www.reddit.com/r/webdev/comments/postabc/?sort=controversial',
      expect.anything(),
    );
  });

  it('keeps a short top-comment render once it meets the 3,000-word target', async () => {
    const actual = jest.requireActual<typeof import('./comment-collection')>(
      './comment-collection',
    );
    collectComments.mockImplementation(actual.collectComments);

    const longBody = 'word '.repeat(3_000).trim();
    const treeHtml = `<shreddit-comment thingid="t1_a" author="alice" score="10" created="2026-11-13T00:00:00.000000+0000" depth="0"><div slot="comment">${longBody}</div></shreddit-comment>`;
    const page = makePageMock();
    page.evaluate.mockImplementation((fn: () => unknown) => {
      switch (fn.name) {
        case 'readExpectedCommentCount':
          return 1_648;
        case 'readCommentWordCount':
          return 3_000;
        case 'readCommentTree':
          return { html: treeHtml, count: 1 };
        case 'readCommentCount':
          return 1;
        case 'isForbiddenPage':
          return false;
        case 'waitForStableTree':
          return 1;
        case 'readPostAvailability':
          return livePostState;
        case 'dismissLoginModal':
          return 0;
        default:
          throw new Error(`unexpected evaluate: ${fn.name}`);
      }
    });
    chromium.connect.mockResolvedValue(makeBrowserMock(page));

    const scraper = new RedditScraper('ws://browserless:3000');
    const result = await scraper.fetchPostComments('webdev', 'postabc');

    expect(result).toHaveLength(1);
    expect(result[0].body).toBe(longBody);
  });

  it('rejects a tiny render of a large thread while below the word target', async () => {
    const page = makePageMock();
    page.evaluate.mockImplementation((fn: () => unknown) => {
      if (fn.name === 'readExpectedCommentCount') return 1_648;
      if (fn.name === 'readPostAvailability') return livePostState;
      return 0;
    });
    chromium.connect.mockResolvedValue(makeBrowserMock(page));
    collectComments.mockResolvedValue({
      comments: Array.from({ length: 25 }, (_, i) => ({
        id: `c${i}`,
        body: 'short comment',
        author: 'a',
        score: 1,
        parent_id: 'postabc',
        created_utc: 1,
      })),
      renderedCount: 25,
      expandedCount: 0,
    });

    const scraper = new RedditScraper('ws://browserless:3000');

    await expect(
      scraper.fetchPostComments('webdev', 'postabc'),
    ).rejects.toThrow(/rendered only 25 of 1648 comments/);
  });

  it('fails when reddit redirects to a different thread', async () => {
    const page = makePageMock();
    page.url.mockReturnValue(
      'https://www.reddit.com/r/Screenwriting/comments/abc123/other/',
    );
    chromium.connect.mockResolvedValue(makeBrowserMock(page));

    const scraper = new RedditScraper('ws://browserless:3000');

    await expect(
      scraper.fetchPostComments('webdev', 'postabc'),
    ).rejects.toThrow(/redirected/i);
  });

  it('fails loudly when the page is forbidden', async () => {
    const page = makePageMock();
    page.evaluate.mockImplementation((fn: (doc?: Document) => unknown) => {
      if (fn.name === 'isForbiddenPage') {
        return fn(
          new JSDOM('<div id="shreddit-forbidden"></div>').window.document,
        );
      }
      throw new Error(`unexpected evaluate: ${fn.name}`);
    });
    chromium.connect.mockResolvedValue(makeBrowserMock(page));

    const scraper = new RedditScraper('ws://browserless:3000');

    await expect(
      scraper.fetchPostComments('webdev', 'postabc'),
    ).rejects.toThrow(/forbidden/i);
  });

  it('does not retry an evaluate timeout', async () => {
    const actual = jest.requireActual<typeof import('./comment-collection')>(
      './comment-collection',
    );
    collectComments.mockImplementation(actual.collectComments);

    const page = makePageMock();
    page.evaluate.mockImplementation((fn: () => unknown) => {
      if (fn.name === 'isForbiddenPage') return false;
      if (fn.name === 'readExpectedCommentCount') return 0;
      return Promise.reject(new Error('evaluate timed out after 10000 ms'));
    });
    chromium.connect.mockResolvedValue(makeBrowserMock(page));

    const scraper = new RedditScraper('ws://browserless:3000');
    await expect(
      scraper.fetchPostComments('webdev', 'postabc'),
    ).rejects.toThrow(/timed out/);

    expect(page.evaluate).toHaveBeenCalledTimes(4);
  });

  it('merges a continuation page and drops the duplicate linked comment', async () => {
    const actual = jest.requireActual<typeof import('./comment-collection')>(
      './comment-collection',
    );
    collectComments.mockImplementation(actual.collectComments);

    const mainHtml =
      '<shreddit-comment thingid="t1_owner" author="alice" score="10" created="2026-11-13T00:00:00.000000+0000" depth="0"><div slot="comment">owner</div></shreddit-comment>';
    const continuationHtml =
      '<shreddit-comment thingid="t1_owner" author="alice" score="10" created="2026-11-13T00:00:00.000000+0000" depth="0"><div slot="comment">owner</div>' +
      '<div id="comment-children"><shreddit-comment thingid="t1_child" author="bob" score="3" created="2026-11-13T00:00:00.000000+0000" depth="1"><div slot="comment">deep reply</div></shreddit-comment></div></shreddit-comment>';

    const mainPage = makePageMock();
    mainPage.evaluate.mockImplementation((fn: () => unknown) => {
      switch (fn.name) {
        case 'readCommentCount':
          return 2;
        case 'readCommentWordCount':
          return 0;
        case 'readExpectedCommentCount':
          return 0;
        case 'readCommentTree':
          return { html: mainHtml, count: 1 };
        case 'clickMoreReplies':
          return false;
        case 'findVisibleContinuationLinks':
          return [];
        case 'dismissLoginModal':
          return 0;
        case 'findContinuationLinks':
          return [
            {
              href: '/r/webdev/comments/postabc/comment/owner/?force-legacy-sct=1',
              ownerId: 't1_owner',
            },
          ];
        case 'isForbiddenPage':
          return false;
        case 'clickMoreRepliesBatch':
          return 0;
        case 'waitForStableTree':
          return 2;
        case 'readPostAvailability':
          return livePostState;
        case 'waitForCommentGrowth':
          return false;
        default:
          if (fn.name === 'findVisibleContinuationLinks') return [];
          if (fn.name === 'dismissLoginModal') return 0;
          throw new Error(`unexpected evaluate: ${fn.name}`);
      }
    });

    const continuationPage = makePageMock();
    continuationPage.evaluate.mockImplementation((fn: () => unknown) => {
      switch (fn.name) {
        case 'readCommentCount':
          return 2;
        case 'readCommentWordCount':
          return 0;
        case 'readExpectedCommentCount':
          return 0;
        case 'readCommentTree':
          return { html: continuationHtml, count: 2 };
        case 'clickMoreReplies':
          return false;
        case 'findVisibleContinuationLinks':
          return [];
        case 'dismissLoginModal':
          return 0;
        case 'findContinuationLinks':
          return [];
        case 'isForbiddenPage':
          return false;
        case 'clickMoreRepliesBatch':
          return 0;
        case 'waitForStableTree':
          return 2;
        case 'readPostAvailability':
          return livePostState;
        case 'waitForCommentGrowth':
          return false;
        default:
          if (fn.name === 'findVisibleContinuationLinks') return [];
          if (fn.name === 'dismissLoginModal') return 0;
          throw new Error(`unexpected evaluate: ${fn.name}`);
      }
    });

    const context = {
      newPage: jest.fn().mockResolvedValue(continuationPage),
      close: jest.fn().mockResolvedValue(undefined),
    };
    mainPage.context.mockReturnValue(context);
    chromium.connect.mockResolvedValue(makeBrowserMock(mainPage));

    const scraper = new RedditScraper('ws://browserless:3000');
    const comments = await scraper.fetchPostComments('webdev', 'postabc', {
      settleMs: 0,
      commentSort: 'controversial',
    });

    expect(comments.map((c) => c.id)).toEqual(['owner', 'child']);
    expect(comments[1].parent_id).toBe('owner');
    expect(mainPage.goto).toHaveBeenCalledTimes(1);
    expect(context.newPage).toHaveBeenCalledTimes(1);
    expect(continuationPage.goto).toHaveBeenCalledWith(
      'https://www.reddit.com/r/webdev/comments/postabc/comment/owner/?force-legacy-sct=1&sort=controversial',
      expect.anything(),
    );
    expect(continuationPage.close).toHaveBeenCalled();
  });

  it('uses the requested sort for visible continuation links', async () => {
    const page = makePageMock();
    const continuationPage = makePageMock();
    const context = {
      newPage: jest.fn().mockResolvedValue(continuationPage),
      close: jest.fn().mockResolvedValue(undefined),
    };
    page.context.mockReturnValue(context);
    page.evaluate.mockImplementation((fn: () => unknown) => {
      if (fn.name === 'findVisibleContinuationLinks') {
        return [
          {
            href: '/r/webdev/comments/postabc/comment/owner/?force-legacy-sct=1',
            ownerId: 't1_owner',
          },
        ];
      }
      if (fn.name === 'readPostAvailability') return livePostState;
      return 0;
    });
    continuationPage.evaluate.mockResolvedValue(0);
    chromium.connect.mockResolvedValue(makeBrowserMock(page));
    collectComments
      .mockResolvedValueOnce({
        comments: [
          {
            id: 'owner',
            body: 'short',
            author: 'alice',
            score: 10,
            parent_id: 'postabc',
            created_utc: 1,
          },
        ],
        renderedCount: 1,
        expandedCount: 0,
      })
      .mockResolvedValueOnce({
        comments: [
          {
            id: 'child',
            body: 'deep reply',
            author: 'bob',
            score: 3,
            parent_id: 'owner',
            created_utc: 1,
          },
        ],
        renderedCount: 1,
        expandedCount: 0,
      });

    const scraper = new RedditScraper('ws://browserless:3000');
    const comments = await scraper.fetchPostComments('webdev', 'postabc', {
      settleMs: 0,
      commentSort: 'controversial',
    });

    expect(comments.map((c) => c.id)).toEqual(['owner', 'child']);
    expect(continuationPage.goto).toHaveBeenCalledWith(
      'https://www.reddit.com/r/webdev/comments/postabc/comment/owner/?force-legacy-sct=1&sort=controversial',
      expect.anything(),
    );
  });

  it('waits for a stable tree with a three second cap', async () => {
    const page = makePageMock();
    chromium.connect.mockResolvedValue(makeBrowserMock(page));
    collectComments.mockResolvedValue(collected);

    const scraper = new RedditScraper('ws://browserless:3000');
    await scraper.fetchPostComments('webdev', 'postabc', { settleMs: 0 });

    expect(page.evaluate).toHaveBeenCalledWith(waitForStableTree, {
      quietMs: 250,
      maxMs: 3000,
    });
  });

  it('logs one info line with rendered, expanded and returned counts', async () => {
    const page = makePageMock();
    chromium.connect.mockResolvedValue(makeBrowserMock(page));
    collectComments.mockResolvedValue(collected);
    const logger = makeFakeLogger() as unknown as { info: jest.Mock };

    const scraper = new RedditScraper(
      'ws://browserless:3000',
      logger as unknown as pino.Logger,
    );
    await scraper.fetchPostComments('webdev', 'postabc', { settleMs: 0 });

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        renderedCount: 2,
        expandedCount: 1,
        returnedCount: 1,
        continuationMs: 0,
      }),
      'comments collected',
    );

    const calls = logger.info.mock.calls as unknown as [
      Record<string, unknown>,
      string,
    ][];
    const logged = calls.find(([fields]) => fields.renderedCount === 2);
    expect(typeof logged?.[0].ms).toBe('number');
    expect(typeof logged?.[0].loadMs).toBe('number');
    expect(typeof logged?.[0].expansionMs).toBe('number');
    expect(logged?.[0].continuationMs).toBe(0);
  });

  it('parses the rendered tree through the real collector without a .json request', async () => {
    const actual = jest.requireActual<typeof import('./comment-collection')>(
      './comment-collection',
    );
    collectComments.mockImplementation(actual.collectComments);

    const treeHtml = `
      <shreddit-comment thingid="t1_a" author="alice" score="10"
        created="2026-11-13T00:00:00.000000+0000" depth="0">
        <div slot="comment">top comment</div>
        <div id="comment-children">
          <shreddit-comment thingid="t1_b" author="bob" score="3"
            created="2026-11-13T00:00:00.000000+0000" depth="1">
            <div slot="comment">reply</div>
          </shreddit-comment>
        </div>
      </shreddit-comment>`;

    const page = makePageMock();
    page.evaluate.mockImplementation((fn: () => unknown) => {
      switch (fn.name) {
        case 'readCommentCount':
          return 2;
        case 'readCommentWordCount':
          return 0;
        case 'readExpectedCommentCount':
          return 0;
        case 'readCommentTree':
          return { html: treeHtml, count: 2 };
        case 'clickMoreReplies':
          return false;
        case 'findVisibleContinuationLinks':
          return [];
        case 'dismissLoginModal':
          return 0;
        case 'findContinuationLinks':
          return [];
        case 'isForbiddenPage':
          return false;
        case 'clickMoreRepliesBatch':
          return 0;
        case 'waitForStableTree':
          return 2;
        case 'readPostAvailability':
          return livePostState;
        case 'waitForCommentGrowth':
          return false;
        default:
          if (fn.name === 'findVisibleContinuationLinks') return [];
          if (fn.name === 'dismissLoginModal') return 0;
          throw new Error(`unexpected evaluate: ${fn.name}`);
      }
    });
    chromium.connect.mockResolvedValue(makeBrowserMock(page));

    const scraper = new RedditScraper('ws://browserless:3000');
    const comments = await scraper.fetchPostComments('webdev', 'postabc', {
      settleMs: 0,
    });

    expect(comments).toEqual([
      {
        id: 'a',
        body: 'top comment',
        author: 'alice',
        score: 10,
        parent_id: 'postabc',
        created_utc: 1794528000,
      },
      {
        id: 'b',
        body: 'reply',
        author: 'bob',
        score: 3,
        parent_id: 'a',
        created_utc: 1794528000,
      },
    ]);

    expect(page.goto).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(page.evaluate.mock.calls)).not.toContain('.json');
  });
});

describe('RedditScraper dead-connection recovery', () => {
  beforeEach(() => {
    chromium.connect.mockReset();
  });

  it('reconnects and retries when the browser session is killed mid-operation', async () => {
    const deadPage = makePageMock();
    deadPage.evaluate.mockRejectedValue(
      new Error('Target page, context or browser has been closed'),
    );
    const livePage = makePageMock();
    livePage.evaluate.mockImplementation((fn: () => unknown) => {
      switch (fn.name) {
        case 'readPostFeed':
          return {
            html: '<shreddit-post id="t3_abc" post-title="T" author="u1" score="5" created-timestamp="2026-11-13T00:00:00.000000+0000"></shreddit-post>',
            count: 1,
            valid: true,
          };
        case 'scrollForMorePosts':
          return 1;
        case 'waitForPostGrowth':
          return false;
        default:
          if (fn.name === 'findVisibleContinuationLinks') return [];
          if (fn.name === 'dismissLoginModal') return 0;
          throw new Error(`unexpected evaluate: ${fn.name}`);
      }
    });
    chromium.connect
      .mockResolvedValueOnce(makeBrowserMock(deadPage))
      .mockResolvedValueOnce(makeBrowserMock(livePage));

    const scraper = new RedditScraper('ws://browserless:3000');
    const result = await scraper.fetchTopPosts('webdev', {});

    expect(result).toEqual({
      posts: [
        {
          id: 'abc',
          title: 'T',
          selftext: '',
          author: 'u1',
          score: 5,
          created_utc: 1794528000,
          url: null,
          kind: 'unknown',
          link_url: null,
          image_urls: [],
        },
      ],
      after: null,
      isInvalid: false,
    });
    expect(chromium.connect).toHaveBeenCalledTimes(2);
  });
});

describe('RedditScraper logging', () => {
  beforeEach(() => {
    chromium.connect.mockReset();
  });

  it('warns once when a dead browser session forces a reconnect', async () => {
    const deadPage = makePageMock();
    deadPage.evaluate.mockRejectedValue(
      new Error('Target page, context or browser has been closed'),
    );
    const livePage = makePageMock();
    livePage.evaluate.mockResolvedValue({
      html: '',
      count: 0,
      valid: true,
    });
    chromium.connect
      .mockResolvedValueOnce(makeBrowserMock(deadPage))
      .mockResolvedValueOnce(makeBrowserMock(livePage));
    const logger = makeFakeLogger();

    const scraper = new RedditScraper('ws://browserless:3000', logger);
    await scraper.fetchTopPosts('webdev', {});

    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});

describe('forbidden thread through the route', () => {
  it('answers 502 when the rendered page is forbidden', async () => {
    const page = makePageMock();
    page.evaluate.mockImplementation((fn: (doc?: Document) => unknown) => {
      if (fn.name === 'isForbiddenPage') {
        return fn(
          new JSDOM('<form><input type="password"></form>').window.document,
        );
      }
      throw new Error(`unexpected evaluate: ${fn.name}`);
    });
    chromium.connect.mockResolvedValue(makeBrowserMock(page));

    const scraper = new RedditScraper(
      'ws://browserless:3000',
      pino({ level: 'silent' }),
    );
    const app = createApp(scraper, new Pacer({ minDelayMs: 0, maxDelayMs: 0 }));

    const res = await request(app).get('/comments/webdev/postabc');

    expect(res.status).toBe(502);
    expect(res.body).toEqual({ error: 'reddit returned a forbidden page' });
  });
});

describe('RedditScraper embedded comment source', () => {
  const longComment = {
    id: 'c1',
    body: 'word '.repeat(3_100),
    author: 'a1',
    score: 10,
    parent_id: 'postabc',
    created_utc: 1_760_000_000,
  };

  beforeEach(() => {
    process.env.REDDIT_EMBED_COMMENTS = 'true';
    chromium.connect.mockReset();
  });

  afterEach(() => {
    process.env.REDDIT_EMBED_COMMENTS = 'false';
  });

  it('uses the embed response only after the browser post gate passes', async () => {
    const embedFetcher = jest.fn().mockResolvedValue({
      comments: [longComment],
      remaining: 80,
    });
    const page = makePageMock();
    chromium.connect.mockResolvedValue(makeBrowserMock(page));
    const scraper = new RedditScraper(
      'ws://browserless:3000',
      makeFakeLogger(),
      embedFetcher,
    );

    const result = await scraper.fetchPostComments('webdev', 'postabc', {
      commentSort: 'controversial',
    });

    expect(result).toEqual([longComment]);
    expect(embedFetcher).toHaveBeenCalledWith(
      'webdev',
      'postabc',
      expect.objectContaining({ cap: 3_000, commentSort: 'controversial' }),
    );
    expect(chromium.connect).toHaveBeenCalled();
  });

  it('falls back to the browser when the embed request fails', async () => {
    const embedFetcher = jest.fn().mockRejectedValue(new Error('HTTP 429'));
    const scraper = new RedditScraper(
      'ws://browserless:3000',
      makeFakeLogger(),
      embedFetcher,
    );
    const page = makePageMock();
    chromium.connect.mockResolvedValue(makeBrowserMock(page));
    const { collectComments } = jest.requireMock<{
      collectComments: jest.Mock;
    }>('./comment-collection');
    collectComments.mockResolvedValue({
      comments: [longComment],
      renderedCount: 1,
      expandedCount: 1,
    });

    const result = await scraper.fetchPostComments('webdev', 'postabc', {
      commentSort: 'controversial',
    });

    expect(result).toEqual([longComment]);
    expect(embedFetcher).toHaveBeenCalled();
    expect(chromium.connect).toHaveBeenCalled();
    expect(page.goto).toHaveBeenCalledWith(
      'https://www.reddit.com/r/webdev/comments/postabc/?sort=controversial',
      expect.anything(),
    );
  });

  it('falls back to the browser when the embed has too few words', async () => {
    const shortComment = { ...longComment, body: 'too short' };
    const embedFetcher = jest.fn().mockResolvedValue({
      comments: [shortComment],
      remaining: 80,
    });
    const scraper = new RedditScraper(
      'ws://browserless:3000',
      makeFakeLogger(),
      embedFetcher,
    );
    const page = makePageMock();
    chromium.connect.mockResolvedValue(makeBrowserMock(page));
    const { collectComments } = jest.requireMock<{
      collectComments: jest.Mock;
    }>('./comment-collection');
    collectComments.mockResolvedValue({
      comments: [longComment],
      renderedCount: 1,
      expandedCount: 1,
    });

    const result = await scraper.fetchPostComments('webdev', 'postabc');

    expect(result).toEqual([longComment]);
    expect(embedFetcher).toHaveBeenCalled();
    expect(chromium.connect).toHaveBeenCalled();
  });

  it('discards embed comments when the thread has the real Reddit-filters removed banner', async () => {
    const embedFetcher = jest.fn().mockResolvedValue({
      comments: [longComment],
      remaining: 80,
    });
    const page = makePageMock();
    page.evaluate.mockImplementation((fn: () => unknown) => {
      if (fn.name === 'isForbiddenPage') return false;
      if (fn.name === 'waitForStableTree') return 0;
      if (fn.name === 'readPostAvailability') {
        return {
          present: true,
          author: 'Acrobatic-Worth-3224',
          title:
            'I Will Create Stunning AI-Generated Headshots for LinkedIn, CV, Instagram & More',
          selftext: '',
          removedBanner: 'Sorry, this post was removed by Reddit’s filters.',
        };
      }
      throw new Error(`unexpected evaluate: ${fn.name}`);
    });
    chromium.connect.mockResolvedValue(makeBrowserMock(page));
    const scraper = new RedditScraper(
      'ws://browserless:3000',
      makeFakeLogger(),
      embedFetcher,
    );

    const result = await scraper.fetchPostComments('webdev', 'postabc');

    expect(result).toEqual([]);
    expect(embedFetcher).toHaveBeenCalled();
    expect(chromium.connect).toHaveBeenCalled();
  });
});
