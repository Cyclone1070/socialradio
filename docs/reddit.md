# Reddit ingestion

The fetcher is a root-level sidecar. Its detailed, code-adjacent documentation is
[../reddit-fetcher/README.md](../reddit-fetcher/README.md); this page records the
contract and the decisions that matter to the app.

Last verified: **2026-12-23**.

## Default path: rendered browser DOM

`reddit-fetcher` opens the rendered thread in browserless and expands the comment
tree in place. It does **not** use Reddit's anonymous `.json` endpoints, which
return 403.

The collector:

- opens the thread in the source's comment order — **Top** by default, or
  **Controversial** when configured — including continuation links
  (`?sort=<order>`);
- reads `shreddit-comment` elements from the rendered DOM;
- clicks "more replies" in batches of at most 32;
- waits for the rendered count to grow (2-second growth timeout);
- stops once the rendered comment bodies contain at least 3,000 words
  (`DEFAULT_COMMENT_WORD_GOAL` in `reddit-fetcher/src/comment-collection.ts`), or
  after two stable rounds, the comment ceiling, or the deadline;
- may open bounded continuation pages in a separate page, never by navigating the
  primary thread;
- parses parentage from the nearest ancestor comment, not from a depth attribute;
- deduplicates by comment id, sorts by score then creation time, and applies the
  cap.

The word target matches the app's validity guard (`MIN_COMMENT_WORDS` in
`src/content/scraper.service.ts`, 3,000 words): collection stops once there is
enough comment material for the section, not at a fixed comment count. A
3,000-comment safety ceiling (`DEFAULT_COMMENT_CAP`), smaller caps on continuation
pages, and the time budgets stop pathological threads whose comments are too short
to reach the word target. Expanding a thread is headless Playwright work — slow and
rate-limited — so collection must not walk a huge thread once enough words are
present. With the default Top order, the score-first final order means the
collected comments, and any cap slice, favour the highest-scored material. A source
set to Controversial loads Reddit's controversial order instead, so collection
reaches the word target with the comments Reddit ranks as most split; the final
response is still deduplicated and sorted by score (`finalizeComments` in
`reddit-fetcher/src/comments.ts`), not by controversy. Implemented in
`reddit-fetcher/src/comment-collection.ts` and `reddit-fetcher/src/scraper.ts`.


## Browser context rotation

`reddit-fetcher/src/browser-session.ts` keeps one browser context per subreddit.
It closes an idle context after 10 minutes (`CONTEXT_IDLE_MS`), marks a context stale
when Reddit's `x-ratelimit-remaining` header is at or below
`REDDIT_CONTEXT_QUOTA_MIN` (default 40), and also rotates after
`REDDIT_CONTEXT_MAX_PAGES` pages in one context (default 18).
`REDDIT_CONTEXT_QUOTA_FLOOR` (default 10) is the exhaustion floor. These are
anti-429 heuristics, not a guarantee: Reddit can still rate-limit a fresh context.

## Post payload

`GET /top-posts/:subreddit` returns each post with the existing `author`,
`score` and `created_utc` plus material fields read from the rendered feed:
`url` (absolute post permalink), `kind` (`text`, `image`, `gallery`, `link`,
`reddit_link`, `video`, `unknown`), `link_url` (external or Reddit-thread target
for link/reddit-link posts; null otherwise) and `image_urls` (ordered image or
gallery source URLs, preserving gallery order; empty otherwise). These are
extracted from the existing DOM without an extra Reddit request or media
download. Video posts record only the `video` kind; comments keep `author`,
`score`, `parent_id` and `created_utc`.

The parser always emits these four fields (`parseTopPosts` in
`reddit-fetcher/src/posts.ts`); they stay optional on `RedditPostData` for older
payload consumers. The fixture-backed contract tests live in
`reddit-fetcher/src/posts.spec.ts`.

## Stored post material

The backend consumes those payload fields without asking Reddit for anything
else. `ScraperService` stores `author`, `url`, `kind` and the canonical
`link_url` on `post`, adds `author` to `comment`, and persists captured media in
`post_media`. `ContentService` exposes the same fields through `PostData` and
`CommentData`. The schema keeps `post.kind` to the fetcher enum and defaults a
missing value to `unknown`; old rows need no backfill because the database is
rebuilt from the baseline migration.

`RedditMaterialService.prepareForPost` decides what leaves the fetcher payload:

- `image`/`gallery` posts download each ordered `image_urls` entry through
  `PostMediaCaptureService` and `SafeHttpClient`. Image bytes are content-addressed
  as `reddit/images/<sha256>.<ext>` and stored through `StorageService`; each
  `post_media` row records its ordered position, source URL, dimensions, SHA-256
  and `fetch_status`. A failed download becomes a `failed` row instead of losing
  the post.
- `link` and `reddit_link` posts are fetched once into `post.link_snapshot` by
  `LinkSnapshotService` and `extractLinkContent`. HTML is parsed offline with
  `jsdom` (scripts and resources disabled) and `@mozilla/readability`, with a
  `defuddle/node` fallback; PDFs use `unpdf`. The snapshot keeps status, final
  URL, title, site/author/published time, compact text (20,000 characters,
  paragraph-boundary truncation and a `truncated` flag), at most five stored
  image references and failure code/content hash. Raw HTML is never stored.
  Missing targets, auth walls, empty extractions and fetch failures are stored
  as a failure snapshot and do not fail the scrape.
- `video` posts keep only `metadata_only` media/anchor metadata and never download
  video bytes. `text` and `unknown` posts add no media rows.

Both downloads run under the same read-only safe-fetch envelope as RSS: public
DNS validation with pinned addresses, manual redirects (at most 3), a 15-second
timeout and a 2 MB decompressed body cap. The bounds are exported from
`src/content/post-media-capture.service.ts` and
`src/content/link-snapshot.service.ts`; `MEDIA_*` and `LINK_*` environment
variables override them. Snapshot reuse is an in-process bounded cache.

## Deleted and removed posts

The scrapers fail closed on post content Reddit marks deleted or removed.
Deleted authors are allowed; only the post content is gated:

- `parseTopPosts` drops a post with a removal title (for example
  `[deleted by user]`), a removal-notice selftext, or the rendered
  `[slot="post-removed-banner"]` element (`reddit-fetcher/src/posts.ts`, `reddit-fetcher/src/post-gate.ts`).
  Real Reddit posts removed by filters keep their original title and author and
  carry that slot with `Sorry, this post was removed by Reddit’s filters.` An
  author of `[deleted]` / `is-author-deleted` is not a removal signal.
- Before comment collection, `readPostAvailability` (`reddit-fetcher/src/dom.ts`) returns the
  thread’s title, selftext, author, and removal-banner text. A missing post
  element, removal title/selftext, or non-empty `post-removed-banner` returns no
  comments; the app’s 3,000-word guard then refuses to store it.
- `ScraperService` repeats the title/selftext gate before fetching comments or
  writing (`redditPostRemovalReason` in `src/content/reddit-post-gate.ts`), so a
  stale fetcher cannot insert a content-removed post. The DOM-only removal
  banner is enforced by the fetcher.

This is a point-in-time gate: it cannot stop a post being deleted after it is
stored. The opt-in experimental embed path (`REDDIT_EMBED_COMMENTS=true`) does
not read post-level removal state itself; its comments are treated as a candidate
and returned only after the rendered thread post gate passes. It does not bypass
deletion protection.

## Per-source comment order

Each Reddit source (`Subreddit` row) has a `commentSort` setting: `top` by default,
or `controversial`. It is stored in the `comment_sort` column with a database check
 (`SubredditSchema` in `src/infrastructure/database/schemas/content.schema.ts`, in
 the single generated baseline migration under
 `src/infrastructure/database/migrations/`). The setting belongs to the source, so
 every channel watching that community shares it.

The order is applied when comments are fetched, not when they are read later:

- `GET /comments/:subreddit/:postId` accepts `?commentSort=top|controversial`
  (default `top`); an unknown value returns 400 before any browser work
  (`reddit-fetcher/src/app.ts`). The order is carried to continuation pages and to
  the optional `.embed` path.
- `ScraperService` passes the source's `commentSort` on every comment fetch
  (`src/content/scraper.service.ts`), and `RedditScraperService` sends it as a query
  parameter (`src/content/reddit-scraper.service.ts`).
- Changing the setting affects future scrapes only. Posts already stored are
  skipped by dedup, so they are not re-fetched under the new order.
- The final response is still deduplicated and sorted by score descending, then
  creation time, then id; comments are kept in full. The order changes which
  comments Reddit loads first and which fill the 3,000-word target, not the safety
  checks or the final sort. Controversial selects comments with strong up- and
  down-vote disagreement, not necessarily higher quality.

Admin endpoints (`ContentController` in `src/content/content.controller.ts`, admin
JWT):

- `GET /admin/feeds/subreddits` includes each source's `commentSort`.
- `PATCH /admin/feeds/subreddits/:subredditName` with
  `{"commentSort":"controversial"}` (or `"top"`) updates an existing source and
  returns `{"id", "name", "commentSort"}`. An unknown source is 404; a missing or
  unsupported `commentSort` fails validation with 400. Names are trimmed and
  lowercased. There is no admin UI yet, so this API is how the order is set.

```sh
curl -X PATCH "$BASE_URL/admin/feeds/subreddits/AskReddit" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"commentSort":"controversial"}'
```

## Experimental path: server-rendered embed

`REDDIT_EMBED_COMMENTS=true` makes the fetcher try
`/r/<sub>/comments/<id>/.embed?limit=500&sort=<commentSort>` before opening
Chromium, using the source's order (Top by default). The embed is one request,
but it is a legacy preview surface with relative timestamps and can change
without notice. It carries no post-level removal state, so its comments are only
returned after Chromium loads the thread and the deleted/removed post gate
passes; it saves comment expansion, not the post-gate page load.

It is **default false** and is not the source of truth. The request keeps Reddit's
legacy 500-comment preview limit, so the embed is only accepted when that preview
clears the 3,000-word target; on failure or a short result the fetcher falls back
to the browser. The parser lives in `reddit-fetcher/src/embed-comments.ts`.

## Pacer and deployment

Every fetcher request goes through one pacer:

- up to 5 concurrent requests;
- requests for the same subreddit are serialized;
- a random 500–1000 ms delay per request.

This is why there is exactly **one fetcher container** in the compose topology.
Scaling out means another (browserless + fetcher) pair with its own egress IP;
Reddit's limits are per IP. The app talks to the fetcher through
`REDDIT_FETCHER_URL`; the compose default timeout is 180 seconds.

## Endpoints

| Route | Returns |
|---|---|
| `GET /top-posts/:subreddit?limit=N` | Rendered weekly top posts |
| `GET /comments/:subreddit/:postId` | Expanded comment tree; optional `commentSort` query |
| `GET /exists/:subreddit` | `{ valid: boolean }` |

`GET /comments/:subreddit/:postId` accepts `?commentSort=top|controversial` (default
`top`); an unknown value returns 400 before any browser work.

The app-facing scrape flow is durable: admin and background requests enqueue a
`scrape_job` row; `scrape-worker` claims it, calls the fetcher, retries with
backoff, and records the result. The HTTP request does not wait for the walk.

## Verification

- Unit tests: `reddit-fetcher/src/*.spec.ts`.
- Live regression: `reddit-fetcher/scripts/regression.mjs` compares comment and
  word counts against a checked-in baseline. Re-record the baseline after changing
  collection rules; the checked-in numbers predate Top ordering, the 3,000-word
  target, and per-source comment order.
- Contract probe (Tier 2): `deployment/tests/contracts/reddit-contract.ts`
  drives a live fetcher against real Reddit. It checks a filters-removed thread
  that still has comments and a deleted-by-user thread with comments (both must
  return none), plus a live post whose author is deleted (must still return
  comments).
- The 20-post smoke is `cd reddit-fetcher && npm run smoke:sub -- AskReddit`; the
  fetcher README covers the baseline and time gates.

## Known limits

- Anonymous scraping has no Reddit credentials and no SLA.
- Comments are kept in full once collected, but a thread is not scraped
  exhaustively: collection stops at the 3,000-word target (or the safety ceiling
  and time budgets), so a huge thread is not walked indefinitely.
- Controversial is Reddit's high-disagreement order, not a quality signal, and no
  content filter sits between scraping and script generation (see
  [operations/roadmap.md](operations/roadmap.md) §2.2).
- Deleted/removed posts are rejected at scrape and comment-fetch time, but stored
  posts are not periodically revalidated. A post deleted on Reddit after storage
  remains in the database until retention purge.
- Datacenter IPs are blocked or rate-limited; the pacer is not a proxy plan.
- The embed path's timestamps are approximate; the browser path is preferred.
- A dead browser can invalidate later calls; the session retries once through its
  reconnect policy.

Historical implementation notes and QA numbers are in
[archive/reddit-scraping-history-2026-11.md](archive/reddit-scraping-history-2026-11.md).
Do not use that file for current behaviour.
