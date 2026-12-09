# Reddit ingestion

The fetcher is a root-level sidecar. Its detailed, code-adjacent documentation is
[../reddit-fetcher/README.md](../reddit-fetcher/README.md); this page records the
contract and the decisions that matter to the app.

Last verified: **2026-12-09**.

## Default path: rendered browser DOM

`reddit-fetcher` opens the rendered thread in browserless and expands the comment
tree in place. It does **not** use Reddit's anonymous `.json` endpoints, which
return 403.

The collector:

- reads `shreddit-comment` elements from the rendered DOM;
- clicks "more replies" in batches of at most 32;
- waits for the rendered count to grow (2-second growth timeout);
- stops after two stable rounds, the cap, or the deadline;
- may open bounded continuation pages in a separate page, never by navigating the
  primary thread;
- parses parentage from the nearest ancestor comment, not from a depth attribute;
- deduplicates by comment id, sorts by score then creation time, and caps at 500.

The default hard cap is 500 comments. The fetcher reads a soft cap from
`REDDIT_COMMENT_SOFT_CAP` (default 250): when the collected comments already clear
the 2,500-word guard, collection stops; if they do not, it resumes to the hard cap.
This is implemented in `comment-collection.ts` and `scraper.ts`.

## Experimental path: server-rendered embed

`REDDIT_EMBED_COMMENTS=true` makes the fetcher try
`/r/<sub>/comments/<id>/.embed?limit=500` before opening Chromium. The embed is
one request and avoids a full browser render, but it is a legacy surface with
relative timestamps and can change without notice.

It is **default false** and is not the source of truth. The fetcher falls back to
the browser when the embed fails or returns fewer than 2,500 words. The parser
lives in `embed-comments.ts`.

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
| `GET /comments/:subreddit/:postId` | Expanded comment tree |
| `GET /exists/:subreddit` | `{ valid: boolean }` |

The app-facing scrape flow is durable: admin and background requests enqueue a
`scrape_job` row; `scrape-worker` claims it, calls the fetcher, retries with
backoff, and records the result. The HTTP request does not wait for the walk.

## Verification

- Unit tests: `reddit-fetcher/src/*.spec.ts`.
- Live regression: `reddit-fetcher/scripts/regression.mjs` compares comment and
  word counts against a checked-in baseline.
- Contract probe: `deployment/tests/contracts/reddit-contract.ts`.
- The 20-post smoke is `cd reddit-fetcher && npm run smoke:sub -- AskReddit`; the
  fetcher README has the current baseline and time gates.

## Known limits

- Anonymous scraping has no Reddit credentials and no SLA.
- Datacenter IPs are blocked or rate-limited; the pacer is not a proxy plan.
- The embed path's timestamps are approximate; the browser path is preferred.
- A dead browser can invalidate later calls; the session retries once through its
  reconnect policy.

Historical implementation notes and QA numbers are in
[archive/reddit-scraping-history-2026-11.md](archive/reddit-scraping-history-2026-11.md).
Do not use that file for current behaviour.
