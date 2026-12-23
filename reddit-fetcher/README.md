# reddit-fetcher

Small HTTP service that returns Reddit posts and comments for the socialradio
backend. The default path renders pages in browserless and reads the DOM; an
experimental server-rendered embed path is available behind
`REDDIT_EMBED_COMMENTS=true`. Reddit blocks anonymous `.json`, so neither path
uses it.

## Endpoints

| Route | Returns |
| --- | --- |
| `GET /top-posts/:subreddit?limit=N` | Rendered weekly top posts; `after` is always `null` |
| `GET /comments/:subreddit/:postId` | Rendered comment tree, expanded in the requested order toward the 3,000-word target |
| `GET /exists/:subreddit` | `{ valid: boolean }` from the rendered community shell |

`GET /comments/:subreddit/:postId` accepts an optional
`commentSort=top|controversial` query (default `top`). An unknown value returns 400
before a browser opens. The main thread, continuation links, and the optional embed
all carry the selected order.

## Deleted and removed posts

`parseTopPosts` drops content-removed `shreddit-post` entries before returning
them, and `fetchPostComments` checks the rendered thread post before collecting
comments. Missing post elements, removal titles or notice selftext, and the real
`[slot="post-removed-banner"]` element (for example
`Sorry, this post was removed by Reddit’s filters.`) fail closed; the endpoint
returns `[]`, which the app rejects with its word guard. A deleted or missing
author, including Reddit’s `is-author-deleted` attribute, is not a removal
signal. See `src/post-gate.ts` and `readPostAvailability` in `src/dom.ts`. The
optional `REDDIT_EMBED_COMMENTS=true` path does not read post-level removal state
itself; its comments are returned only after the rendered thread post gate
passes.

## Post payload

Each item returned by `GET /top-posts/:subreddit` is a `RedditPostData`
(`src/types.ts`). In addition to the existing `id`, `title`, `selftext`,
`author`, `score` and `created_utc`, `parseTopPosts` reads these fields from the
rendered feed markup (no `.json` request, extra Reddit request or media
download):

| Field | Shape | Meaning |
| --- | --- | --- |
| `url` | `string` or `null` | Absolute Reddit thread URL resolved from `shreddit-post[permalink]` (or `data-permalink`/a Reddit post link anchor); `null` if the markup has none |
| `kind` | `RedditPostKind` | One of `text`, `image`, `gallery`, `link`, `reddit_link`, `video` or `unknown` from `shreddit-post[post-type]` and the DOM; `reddit_link` covers crossposts and link posts whose target is a Reddit thread; unsupported declared types (for example `poll`) are `unknown` |
| `link_url` | `string` or `null` | Absolute target from `content-href` (or the outbound-link anchor) for `link` and `reddit_link`; `null` otherwise, including image/gallery media URLs, non-http(s) values and video posts |
| `image_urls` | `string[]` | Ordered source image URLs for `image` (one) and `gallery` (one per page, preserving gallery page order by `page-N` slot); `[]` otherwise |

The `url`, `kind`, `link_url` and `image_urls` fields are optional on
`RedditPostData` so existing payload consumers and mocks keep compiling, but the
parser always emits all four. `image_urls` chooses the original `i.redd.it` URL
when it is present, otherwise the largest `srcset`/`src` source, and ignores
header/community icons and avatars. Video posts record only the `video` kind and
carry no media or link URLs; video-only posts are skipped downstream. Comments
keep their existing `author`, `score`, `parent_id` and `created_utc` fields with
no URL or media fields.

## Environment

| Variable | Purpose |
| --- | --- |
| `BROWSERLESS_WS_URL` | Playwright WebSocket endpoint, e.g. `ws://localhost:4000/playwright?timeout=300000` |
| `PORT` | HTTP port (defaults to 3000) |
| `LOG_LEVEL` | Pino level (defaults to `info`) |
| `REDDIT_EMBED_COMMENTS` | `true` tries the experimental embed before Chromium; default `false`. Its comments still require the rendered thread post gate. |
| `REDDIT_CONTEXT_QUOTA_MIN` | Rotate a browser context when Reddit's remaining quota is at or below this value (default 40). |
| `REDDIT_CONTEXT_QUOTA_FLOOR` | Quota value that marks the current context exhausted (default 10). |
| `REDDIT_CONTEXT_MAX_PAGES` | No more than this many pages per browser context before rotation (default 18). |

## Commands

```
npm run build    # tsc to dist/
npm run start    # node dist/server.js
npm test         # jest
npm run gate     # prettier + eslint + tsc + jest
```

## Layout

| File | Responsibility |
| --- | --- |
| `src/browser-session.ts` | Browserless connection, per-subreddit context cache, reconnect policy, `evaluateSafely` |
| `src/scraper.ts` | Top posts, existence, comments in the requested order (`top` default or `controversial`); continuation orchestration |
| `src/app.ts`, `src/server.ts` | Express routes and process startup |
| `src/pacer.ts` | Per-key (subreddit) serialization plus a global concurrency cap and random delay |
| `src/dom.ts` | Page scripts injected with `page.evaluate`; must stay import-free (ESLint enforces it) |
| `src/comments.ts` | Comment parsing, reparenting, cap and dedupe |
| `src/comment-collection.ts` | Expansion loop: batch clicks, growth waits, word target, deadline |
| `src/embed-comments.ts` | Experimental server-rendered embed fetch, selected-order URL, parser |
| `src/posts.ts` | `shreddit-post` parser; drops deleted/removed posts |
| `src/post-gate.ts` | Pure deleted/removed post predicate shared by feed and thread gate |
| `src/continuation-budget.ts` | Pure time-budget planning for continuation pages |
| `src/timeout.ts` | `withTimeout` helper |
| `src/types.ts` | Public post/comment shapes (including post material fields), post-kind list and comment-order constants |
| `src/fixtures/post-feed.fixtures.ts` | Rendered-feed fixtures for text, image, gallery, link, Reddit-link, video and unknown posts |

Tests are colocated (`*.spec.ts`); the repository's architecture spec enforces the
one-spec-per-implementation naming.

## Probes

These talk to the live service and require a fresh build (`scripts/preflight.mjs`
refuses to run against a stale `dist/`):

```
node scripts/route-probe.mjs <subreddit> <postId>
node scripts/live-qa.mjs <subreddit> <postId>
node scripts/verify-text.mjs <subreddit> <postId>
```

The shared contract probe lives at `deployment/tests/contracts/reddit-contract.ts`
in the repository root and exercises all three endpoints.

## Live regression harness

`scripts/regression.mjs` exercises the built HTTP API against fixed posts and
compares correctness plus wall time with `scripts/regression-baseline.json`.

```bash
# with browserless and the fetcher running on :3013
FETCHER_URL=http://127.0.0.1:3013 npm run regression:record
FETCHER_URL=http://127.0.0.1:3013 npm run regression:check
```

The check fails on any non-200/429, invalid or duplicate comments, broken
parents, less than 90% of baseline comments or words, or a catastrophic
slowdown. The checked-in baseline is the rendered path (embed disabled), recorded
on 2026-11-25 under the old 250-comment soft cap. Re-record it with
`npm run regression:record` after changing collection rules such as the
3,000-word target or comment ordering; its comment counts and times no longer
describe current runs. `npm run smoke:sub -- AskReddit` additionally walks the real listing
and requires 20 valid posts; it is the end-to-end 20-save smoke rather than a
four-post microbenchmark. The time gate is deliberately loose (`REGRESSION_TIME_CEILING=2.5`
and `REGRESSION_ABSOLUTE_MAX_MS=90000`) because Reddit's render time is the
dominant variable; use the logged phase profile and `live-qa.mjs` for
algorithmic latency comparisons.

`scripts/live-qa.mjs` also accepts `LIVE_QA_MIN_COMMENTS`,
`LIVE_QA_MIN_WORDS`, `LIVE_QA_MAX_MS`, and `--manual`; it exits non-zero on
any 429 or failed gate.

## Comment target and safety limits

Comments are read in the order requested for the source: Top by default, or
Controversial when configured. The main thread, continuation links, and the
optional embed carry the selected order (`commentsUrl` in `src/scraper.ts`;
`fetchEmbeddedComments` in `src/embed-comments.ts`), so the comments Reddit ranks
for that order load and expand first. The final set is sorted by score descending,
then creation time, then id (`finalizeComments` in `src/comments.ts`), so any cap
slice keeps the highest-scored collected comments. Controversial changes which
comments are collected; it does not change that score-first final order or add a
content filter.

Expansion stops as soon as the rendered comment bodies reach 3,000 words
(`DEFAULT_COMMENT_WORD_GOAL` in `src/comment-collection.ts`, counted in the page by
`readCommentWordCount` in `src/dom.ts`). The app keeps a post only at 3,000+ comment
words (`MIN_COMMENT_WORDS` in `src/content/scraper.service.ts`), so the target
matches the validity guard; there is no separate 250-comment early stop. Expanding
the tree is headless Playwright work and costs time and rate-limit budget, so
collection should stop once there is enough material. A 3,000-comment safety
ceiling (`DEFAULT_COMMENT_CAP`), the smaller continuation-page caps, and the time
budgets stop pathological low-word threads. There is no soft-cap resume pass.

The rendered path is also guarded against partial renders: a thread advertising
hundreds of comments but exposing only 25 with no controls is retried once on a
fresh context rather than being returned as a short thread. This check is skipped
when the collected comments already meet the word target, since a short top-comment
render can be legitimate. A page that stops growing while controls remain, a
JS-challenge interstitial, and a browserless request timeout are all retried once
through the reconnect policy.

## Comment source: server-rendered embed

`REDDIT_EMBED_COMMENTS` (default `false`; experimental) fetches Reddit's public
`/r/<sub>/comments/<id>/.embed?limit=500&sort=<commentSort>` view before opening
Chromium, using the source's order (Top by default). It is server-rendered and
costs one rate-limit unit per post. The parser extracts the same public fields
(id, body, author, score, parent, relative timestamp), strips image-preview URLs,
dedupes, applies the cap (default 3,000; the preview request itself is limited to
Reddit's 500 comments), and falls back to Chromium when the embed request fails or
returns fewer than 3,000 words. Because the embed has no post-level removal
state, even a sufficient embed still opens the thread page to run the
deleted/removed post gate; only then are its comments returned, so it saves
comment expansion rather than the post-gate browser check.

Caveats: the embed's timestamps are relative (`6 days ago`), so `created_utc`
is approximate; the embed is a Reddit legacy surface and can change without
notice. The rendered browser path is the default and the source of truth. The embed
path is disabled unless explicitly enabled because it is undocumented and the
official embed is preview-only.

## Safe settings discovered by live testing

- Keep `GROWTH_TIMEOUT_MS = 2000`: lowering it to 1200 lost a comment.
- Keep the 3,000-word target in sync with the app's `MIN_COMMENT_WORDS` guard, and
  carry the source's requested order to main, continuation, and embed URLs
  (`commentsUrl` in `src/scraper.ts`). Do not hard-code `top`: a Controversial
  source must not fall back to Top on continuation or embed pages. The 3,000-comment
  ceiling is a backstop for low-word threads; do not reintroduce a 250-comment early
  stop.
- Do not add a fixed post-click sleep; growth is event-driven and the final
  tree is re-read.
- Do not abort image/font/media requests: Reddit stopped rendering comments.
- Do not raise `CLICK_BATCH` above 32: large batches slowed hydration.
- Do not run two full comment scrapes through one browserless instance on this
  host: page evaluations timed out.
- Keep the embed hard timeout: a stalled embed connection must fall back rather
  than hold the request for minutes.
