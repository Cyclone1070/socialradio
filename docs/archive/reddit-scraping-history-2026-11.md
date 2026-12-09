# Reddit scraping history (2026-11)

**Status: historical. Superseded by [../reddit.md](../reddit.md).**

This file keeps the reasoning and the QA lessons from the comment-extraction work;
it is not a description of today's behaviour.

## Why the old path failed

Reddit's anonymous `.json` endpoints returned 403, and plain HTTP returned an empty
shell that the client renders. The only working read path was a rendered page. The
old scraper opened the page and then called `.json`, which always failed.

## What was built

- A rendered-DOM collector that reads `shreddit-comment` elements.
- Inline expansion of "more replies" in batches (32), with a 2 s growth timeout and
  two stable rounds before stopping.
- Bounded continuation pages in a separate page, never by navigating the primary
  thread.
- Parent derivation from the nearest ancestor comment; children reparented to the
  post when a parent is dropped or capped.
- Dedupe by id, score/created ordering, hard cap 500.
- A soft cap (250) that stops early only when the 2,500-word guard is already met.
- A pacer: 500–1000 ms per request, same-subreddit serialization, concurrency 5.
- A partial-render guard: a thread advertising hundreds of comments but exposing
  only a tiny fraction is retried on a fresh context.
- An experimental server-rendered embed path (`REDDIT_EMBED_COMMENTS=true`), with
  browser fallback when it returns too few words.

## QA lessons worth keeping

- The 20-post smoke is the realistic gate, not a single-thread microbenchmark. The
  soft-cap path cut wall time from roughly 15–18 minutes to 6–7 minutes with all 20
  posts valid.
- Keep the 2 s growth timeout; 1.2 s lost a comment.
- Do not add a fixed post-click sleep; growth is event-driven and the tree is
  re-read.
- Do not abort image/font/media requests; Reddit stops rendering comments.
- Do not raise the click batch above 32; large batches slow hydration.
- Do not run two full comment scrapes through one browserless instance on one host;
  page evaluations time out.
- The embed's timestamps are relative and approximate. The rendered browser path is
  the default and the source of truth.

## Why the docs were replaced

The old spec/plan/findings files described the work at different points in time and
contradicted each other about whether the embed path existed. The current contract
and the code-adjacent README are the only sources to use.
