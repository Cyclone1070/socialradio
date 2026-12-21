# Content pipeline: locked decisions

Status: **locked design; implemented in code (slices 0–3, plus the accepted script-contract v2 and reporter removal) with validation gaps.** Decision record updated **2026-12-21**.

**Script contract v2 — 2026-12-20.** The accepted rework is in code: strict turn/output schemas, structured answers from an injected script-model interface per prompt, issue-only review with three code-owned rounds, stored script document version 2, per-turn voice delivery with deterministic seeds, and full removal of the field-reporter path. There is no reporter field, Reporter speaker, reporter story choice or reporter voice in the MVP code; the field reporter remains a v2 idea only.

Companion pages: [interactive high-level design](content-pipeline.html) · [low-level design and implementation status](content-pipeline-low-level-design.md) · [docs map](README.md).
This page is the source of truth for what was decided. The low-level design carries schemas, files, status and verification detail; code is the authority.

**Implementation status (2026-12-21).** Sources, line-up, RSS collection, post media/link capture, grouping, the typed gate, story lifecycle, the AI SDK writer/reviewer loop and the channel cutover are in the codebase (slices 0–3; see the low-level design). `npm run gate` is green (128 suites / 1,257 tests + CLI 7 suites / 43 tests). The locked decisions below have not changed; in particular there is still no embeddings, reranker, extra match-decision model or LLM close-call stage and no human match review. Exact, perceptual-hash, local OCR-text and local-feature image matching are implemented in grouping: capture decodes stored PNG/JPEG bytes into a 64-bit dHash persisted as nullable `post_media.perceptual_hash`, runs local `tesseract` to persist nullable normalized `post_media.ocr_text` / `post_media.ocr_confidence` (8 MP input cap, 2,000-char cap, 5 s timeout, 0.6 confidence floor), and extracts OpenCV.js ORB descriptors persisted as nullable `post_media.local_features` (npm `@techstark/opencv-js@5.0.0-release.1`, 4 MB input / 8 MP / 500 features / 65,536-char payload caps, 5 s WASM-init timeout; GIF/WebP, corrupt or unavailable extraction stays null and never fails capture). Grouping compares fingerprints, then OCR token sets, then verified local-feature similarity in gallery order after exact and text evidence under grouping version `v4` (OCR: confidence ≥ 0.6, ≥ 20 normalized chars, ≥ 3 tokens, token Jaccard ≥ 0.6; local features: 0.75 both-direction ratio test, deterministic rotation/uniform-scale/translation verification at 3 px tolerance, ≥ 12 inliers; both use the gallery overlap threshold). OCR limitations: English `eng` model only, no rotation/local-feature verification of unreadable text or semantic matching, repeated short/generic boilerplate above the floor can still match. Local-feature limitations: orientation-preserving similarity only (no reflection or perspective), texture-poor/very small regions can fall below the inlier floor, extraction is synchronous and bounded by caps, and legacy rows remain null with no backfill. Remaining gap: the locked TTS engine is not wired into `voice-service`; model image input is implemented behind explicit role vision settings and the explicit `GATE_LLM_IMAGE_INPUT` gate flag (Tier 1 verifies stored image bytes reach all three roles against the mock), `story_match` is a reusable evidence cache that persists positive winners and complete negative method outcomes under the grouping version, and the Tier 1 Docker suites/mocks are migrated to the line-up/story/writer/RSS contracts. The regenerated baseline migration carries the local-feature payload field, and the full Tier 1 stack is green with grouping version `v4` and the OCR-enabled runner image (against deterministic providers it replays placeholder audio).

## Product shape

- Generation is on demand; collection and story preparation run in the background, not on a 24/7 schedule.
- There are exactly two slot kinds: `call-in` (Reddit sources only) and `news_roundup` (RSS feeds only). No user-defined segment kinds in v1.
- One grouping pass serves both kinds; Reddit posts and RSS articles are never mixed in a story.
- News has no story stockpile: one fresh RSS article is enough for a roundup.
- Sources are watched origins collected once globally; the same source can feed several slots.
- Stories are raw source material, not literal scripts. The writer synthesizes the segment.
- A story is approved once per material version, held under the channel buffer claim, and aired once transactionally.
- No AI picker and no 20-story shortlist. Code picks from eligible stories using weighted score/freshness and anti-repeat rules.

## Line-up and loop

- A loop is 4 × 15-minute talk slots: 3 call-ins and 1 news roundup.
- A news roundup takes up to 2 RSS stories. There is no field reporter: that path was removed from the MVP code on 2026-12-20 and is a v2 idea only.
- A fill block is 2 talk slots (~30 minutes); each block is followed by a break: 1 break liner + 1 music track, plus a jingle when talk returns.
- Per loop: 4 talk segments, 2 music tracks, 2 break liners, 2 jingles, 0 ads.
- Loop order is shuffled once per loop and persisted; reshuffle at line-up save and loop end only. Reroll a repeated kind order when another exists; never reshuffle mid-loop.
- A fill block never crosses a loop boundary; the next loop's order is committed atomically with the block that ends the previous loop.
- Story holds are scoped to the channel buffer claim; there is no hold timer or settle timer. Quality gating runs at the end of each grouping pass.
- Aired stories are matched for a 72h cooldown; matches are suppressed; after cooldown fresh material can form a new story.

## Collection and comments

- Reddit comments are stored exhaustively (text, author, parent, score); collection stops at 3,000 words (~15 minutes of speech), with safety ceilings and time budgets.
- There is no 250-comment cap; the word target, not a count, ends collection.
- Per-source comment order is `top` (default) or `controversial`; the order belongs to the source and applies to future scrapes.
- Full stored post/article text and all collected comments are given to the quality gate, writers, reviewer, and grouping models. No excerpts, top-comment subsets, or AI-written digests are substituted.
- Scraper must reject removed/deleted post content; deleted authors remain allowed.
- Scraper gap (closed in the implementation): the fetcher now captures post format, media/gallery URLs and the link target, and the backend stores media and link snapshots. In the 790-post live sample that motivated this, 12 gate-valid posts had empty selftext and were invisible to grouping without those fields. See [reddit.md](reddit.md), `reddit-fetcher/src/posts.ts` (`parseTopPosts`) and `src/content/reddit-material.service.ts` (`RedditMaterialService.prepareForPost`).
- Collection and prep dedupe the same Reddit post ID, the same canonical article across feeds, and exact item/link identities before story grouping.

## Media, links, and content types

- Images and galleries are valid material. Store the ordered image list, source URLs, image bytes/files, and content hashes; gallery order is preserved.
- Exact image bytes use SHA-256. Galleries match on image set/sequence hashes, never by hashing one concatenated blob.
- Reddit link posts and Reddit-thread links are allowed; canonical URL and Reddit target post ID are stored. RSS articles keep using their feed fields for v1.
- Reddit external-link targets and resolvable Reddit-thread targets are fetched once during collection/prep by a code-owned, read-only fetcher under the RSS safety envelope: http(s) only, private/link-local/non-global addresses rejected, 15s timeout, 2MB decompressed cap, at most 3 manual redirects with revalidation. Link snapshots are static, deterministic extraction — no headless browser, hosted reader service, LLM or vision model. HTML is parsed with scripts disabled and main content extracted with Mozilla Readability (Defuddle fallback); PDFs use bounded unpdf text extraction; plain text is normalized; JS-only, unsupported, empty or failed pages record a failure status. Raw HTML is never stored or passed to models. The snapshot stores title, readable main text (max 20,000 chars, truncation flagged), site/author/time metadata, at most 5 relevant image references/captions, failure code and content hash. The existing browserless Reddit fetcher remains only for Reddit collection, not arbitrary link snapshots. Full RSS article-page scraping is not v1.
- Writers and reviewers never fetch URLs live and have no web or filesystem tools.
- Video-only posts (native Reddit video, YouTube/video-only links) are excluded in v1 until a preprocessing step exists for transcript/captions plus keyframes/thumbnails.

## Grouping pipeline (locked 2026-12-17)

- Grouping is a shared pipeline, not a single similarity score. It applies the same rule to Reddit posts and to RSS articles separately, per channel.
- Candidate scope: same kind, same channel, open/approved stories within the 72h lookback plus drafts from the same pass; already-seen raw items are not new material.
- Stage 1 — exact identity: normalized full-text/content hash, canonical URL or Reddit target post ID, explicit links/crosspost parent, exact image hash or identical gallery set. A clear exact match auto-joins.
- Stage 2 — near-duplicate text: k-shingles → MinHash + LSH and SimHash with Hamming distance for copies, small edits, and reordered text. Candidate retrieval is verified against a calibrated threshold.
- Stage 3 — image matching: exact hash first; perceptual hashes (pHash/dHash/PDQ) for recompressed/resized copies; normalized OCR text for screenshots; SIFT/ORB local features for crops/rotations. These propose and verify image matches; partial gallery matches use a calibrated overlap threshold.
- Match policy: auto-join only the best high-confidence match. Pairs below the confidence threshold stay ungrouped. V1 has no semantic embedding stage, reranker, extra match-decision model, LLM close-call judge or human match-review loop (see Deferred grouping options below).
- Never merge stories transitively on weak scores. An item attaches to its best verified story or stays separate; no connected-components clustering through weak edges.
- Exact duplicate items are suppressed against aired/held stories and remembered for the 72h cooldown; the same matching stack runs on the item against covered stories.
- Shingle and image features are similarity evidence only; they never replace the stored source text. No AI-written summary or digest is inserted into prompts.
- Old lexical title+first-300 Jaccard thresholds (0.35/0.20) are removed from grouping. Shingle sizes, MinHash/SimHash parameters, image model/feature settings, and thresholds are calibrated constants; they are not yet locked numerical values.
- Accepted limitation (2026-12-17): the pipeline is a high-confidence matcher, not guaranteed same-event coverage. Reworded same-story posts — including same-author updates and different-author cross-community coverage — that fall below the calibrated thresholds stay separate. Near-duplicate matching catches copies and small edits, not paraphrases. Loose title-only overlap is not a safe auto-join shortcut.

## Quality gate and lifecycle

- The quality gate runs once per material version at the end of a pass; initial pass score is 60, with deterministic prechecks first and provider/format errors leaving the story open with backoff.
- The gate is a typed decision call through a backend decision adapter, not a generic prose LLM call. It returns a discriminated `StoryGateDecision` (`good` | `bad`) with score, reason and that verdict’s reason codes. `parseGateDecision` owns the score boundary (60) and the code vocabularies. There is no reporter suitability field. The implementation uses the official `@ai-sdk/deepseek` provider; anything that changes the prompt contract, schemas, stored fields or story logic needs a new decision record.
- The gate receives full stored text plus all collected comments; it also receives stored images only when `GATE_LLM_IMAGE_INPUT=true` and an explicit vision model that the selected provider adapter allows is configured (`GATE_LLM_VISION_MODEL`, falling back to `LLM_VISION_MODEL`). Gate results and prompt/schema versions are stored per material version. Writer/reviewer images require an explicit role vision model (`WRITER_LLM_VISION_MODEL` / `REVIEWER_LLM_VISION_MODEL`) from the same allowlist.
- Gate failure parks the story as `gate_failed`; precheck failure parks it as `precheck_failed`; stale stories park as `stale`.
- After two script rejections across picks, a story parks as `writer_rejected` (no re-gating). A script rejection is a writer-loop failure, not a provider outage.
- No production database: disposable schema, one freshly generated migration, no stacked migrations or backfills.
- API-only: no new browser UI for line-up, sources, or stories.
- The story-match human review loop is removed: no sampling, `review_status`/review fields, `match_rejected`, or `/admin/story-matches` endpoints.

## LLM and agent architecture

- All model calls sit behind backend adapters. `LlmService` selects a registered `LlmProvider` adapter for the typed gate (built-in: official `@ai-sdk/deepseek`), and `AiSdkScriptModel` implements the script-owned `ScriptModel` interface for the writer and reviewer. Grouping makes no model calls in v1; it is deterministic hashing/locality matching plus local OCR/feature extraction, with no LLM, embeddings, reranker or decision model.
- Writer and reviewer use the injected `ScriptModel` interface (`src/infrastructure/llm/script-model.ts`), implemented by `AiSdkScriptModel` on the Vercel AI SDK. A call passes a system prompt, user prompt, Zod schema and optional images, and returns a typed value plus token usage. Every writer/reviewer prompt is an independent structured call; no transcript carries between prompts. There are no model tools: they have no filesystem, shell, web or database access. The database and code own durable state.
- Writer gets only the slot brief (kind, length, focus), the picked stories’ complete material, the continuity directive and, for call-in, its outline. The structured schema owns the response shape and per-turn `delivery` (style and optional pace); prompts do not repeat the JSON schema or word-budget target. No reporter settings or reporter stories exist. Call-in keeps outline → dialogue; news is one pass.
- Reviewer is a separate role with its own prompt and model settings. It sees the slot brief, the same full story material, the full script, and its prior review issues — not the writer’s hidden reasoning/outline or gate scores. It returns `script-review-v2`: issues only, each with `hard_blocker` / `should_fix` / `nitpick`, issue text and optional suggestion/storyId. There is no score or verdict.
- The reviewer loop is code-owned: hard validator → reviewer → rewrite. `decideAfterReview` is pure: before the last round, any hard or should-fix issue means rewrite; nitpicks only means accept with `remainingIssues`; on the last round a hard blocker means `review_hard_blocker` rejection and otherwise the script is accepted with all remaining issues. There is no score, no stalled-progress comparison and no best-draft selection.
- Locked reviewer-loop limits per slot script attempt (writer + reviewer, excluding TTS): at most 3 review rounds (initial review plus up to two rewrites), 250,000 total input+output tokens counted from provider usage (fallback `ceil(chars / 4)`), and 10 minutes wall-clock. Hard-validation repairs allow up to two attempts per generation and count against both limits. Crossing a limit throws `ScriptRunError` with category `guardrail`; provider failures use category `provider`, malformed reviewer output category `reviewer_format`, and only content decisions become `ScriptRejection` (`hard_validation` or `review_hard_blocker`).
- No agent controls scheduling, picking, retries, holds, or state transitions. Prompts and schemas are versioned and outputs parsed/validated in code.
- Image input is explicit. Writer/reviewer images use `WRITER_LLM_VISION_MODEL` / `REVIEWER_LLM_VISION_MODEL` (falling back to `LLM_VISION_MODEL`); without one the role is text-only and does not load images. The gate requires `GATE_LLM_IMAGE_INPUT=true` and a vision model allowed by the selected provider adapter (`GATE_LLM_VISION_MODEL` or fallback `LLM_VISION_MODEL`); an image call without one fails closed and never attaches images to the text model. Tier 1 verifies stored PNG bytes reach gate, writer and reviewer against the mock. OCR text matching (`src/content/ocr.ts`, `src/story/grouping/ocr-evidence.ts`) and local-feature matching (`src/content/local-features.ts`, `src/content/local-feature-matching.ts`, `src/story/grouping/local-feature-evidence.ts`) are implemented with the limitations noted above; TTS remains open.

## Explicitly not in v1

- **Field reporter — removed from the MVP code (2026-12-20).** No reporter question, reporter story choice, Reporter speaker, reporter voice or reporter continuity exists in the code. It remains a possible v2 feature only.
- User-defined slot kinds; a browser admin UI; 24/7 automatic generation.
- Semantic embedding grouping, rerankers, extra match-decision models and LLM close-call matching; human match-review workflow; vector-specific infrastructure as a requirement. Deferred-option evidence and the revisit trigger are recorded below.
- Video download, transcription, and keyframe extraction (video-only posts excluded); full RSS article-page scraping; automatic scraping beyond the code-owned link snapshot; headless-browser rendering or hosted reader services for arbitrary links (JS-only/paywalled pages record a failure snapshot).

## Deferred grouping options — evidence and triggers

V1 grouping is deliberately deterministic and makes no semantic embedding or LLM calls: exact identity, near-duplicate wording and image matching. Semantic embeddings, rerankers and extra match-decision models are deferred out of v1, not rejected forever. Revisit one only if live-channel evidence shows a material rate of missed stories or false joins; adding one requires a new locked decision, an explicit cost budget and an evaluation on target-domain labeled pairs. The notes below record what was already tried so future work does not repeat the same bench from scratch.

### What v1 leaves ungrouped

- **Reworded same-story posts.** Near-duplicate shingles need shared wording. Same-author updates and different-author posts about the same event with different wording stay separate. This is the accepted limitation, not a tuning bug.
- **Borderline pairs.** Pairs with shared topic or entities but a different event, or the same event with low wording overlap, get no second-stage adjudication. Lowering thresholds produces false joins; raising them misses reworded matches. V1 leaves the uncertain tail separate.
- Matching is the only place these options would sit. They do not affect the quality gate or the writer and reviewer.

### Semantic embeddings (deferred)

**Problem they would solve:** retrieval of reworded stories when lexical overlap is too low for shingle/MinHash/SimHash matching. A standard embedding model would embed full stored material (title + post/article + collected comments) and retrieve same-kind, same-channel candidates inside the lookback by cosine; only pairs above a high-confidence calibrated threshold would join. An author-gated variant could be limited to same-author updates.

**Evidence from the 2026-12-17 bench (directional; not locked calibration):**

- **Corpus:** 790 posts from eight relationship/venting communities: AITAH, AmIOverreacting, AmItheAsshole, TrueOffMyChest, offmychest, relationship_advice, venting and JUSTNOMIL. Final reconciliation had 1,183 labeled pairs inside the 72h window: 11 same-story, 1,168 different and 4 unclear. This is a non-tech-event sample; do not read its rates as production coverage. Labels were blind-audited with DSH subagents; no external API labels. The bench was built incrementally, so earlier threshold counts were measured against the then-current labeled set.
- **Models:** local CPU q8 via Transformers.js — `Xenova/all-MiniLM-L6-v2` (mean pooling) and `Xenova/bge-small-en-v1.5` (CLS pooling), 384 dimensions; chunks of 480 tokens with 64 overlap, chunk vectors normalized, mean-averaged and renormalized. The bench embedded post text only; there were no comments in that corpus, and the proposed design would also embed collected comments, making it slower.
- **What embedding added:** same-author + non-deleted, author-gated MiniLM with post cosine ≥ .50 selected 9 labeled pairs, all audited same (9/11 recall, 0 false joins in the labeled candidate set). Lowering to .43 caught one more true pair (`1yklijw/1yldoq4`) but added a false join (`1yllerv/1ylxn2t`). Its incremental gain over lexical rules was roughly 4–5 same-author rewrites, not different-author event coverage.
- **Generic/cross-account embedding had no safe threshold in this sample:** MiniLM OR gate (title ≥ .55 or post ≥ .75) selected 567 pairs: 6 true and 561 false; top-1 cosine 5 true/282 false; mutual-best 4 true/75 false. The one audited cross-account positive (`1yj3p52/1yja86i`) scored title .574/post .578, but title ≥ .574 selected 236 pairs with 5 true/231 false. Author-gated embedding covers same-author updates, not different-author event grouping.
- **Lexical controls on the same bench:** full-text word 3-shingles at Jaccard ≥ .05 selected 3 true pairs (3/11 recall); body 3-shingles at ≥ .04 also selected 3 true pairs; strict title token Jaccard ≥ .55 OR body 3-shingles ≥ .04 selected 4 true pairs with no false. A TF-IDF post 1–2-gram baseline at ≥ .18 selected 5 true pairs, all true. Loose title-only matching was noisy: title token Jaccard ≥ .30 selected 45 pairs (3 true, 40 different, 2 unclear); title 3-shingles ≥ .20 selected 11 pairs (2 true, 9 different). Do not treat loose title-only overlap as an auto-join shortcut.
- **Metric caveat:** an earlier 3/3 result reported as title Jaccard ≥ .20 was actually `title300` (title + first 300 characters of body), not pure title. Pure title token/shingle matching was noisy as shown above, and the removed old 0.35/0.20 title+first-300 thresholds are not a baseline to revive.
- **Real cross-subreddit spot checks:** the same-author OpenAI theft-report crosspost ([r/technology 1waoiai](https://www.reddit.com/r/technology/comments/1waoiai/) vs [r/codex 1waoys2](https://www.reddit.com/r/codex/comments/1waoys2/)) has title token Jaccard .583 and title 3-shingle .267; strict title matching catches it, while body matching cannot because the r/technology post is a link post with no body. Different authors covering the GPT-6 Astra launch 16 hours apart ([r/technology 1w6moso](https://www.reddit.com/r/technology/comments/1w6moso/) vs [r/artificial 1w77d8e](https://www.reddit.com/r/artificial/comments/1w77d8e/)) have zero title/body wording overlap; near-duplicate misses them, and no embedding threshold was validated for that case. These records were fetched from the Arctic Shift API after direct Reddit fetches failed; the API can be slow, so pace requests and fetch known IDs.
- **Cost:** in earlier local CPU testing, MiniLM embedded roughly 2.3 full posts/second and BGE roughly 1.2 posts/second, before comments and without a deployment-host measurement. Hashing/shingling is negligible by comparison. A hosted embedding model would add API cost; storing vectors adds storage if persisted.

**Verdict:** defer. It adds some same-author rewritten-update recall but did not reliably solve the different-author same-event case, and it is the expensive grouping layer. If revisited, test on target-domain labeled pairs (including comments if they would be embedded), decide whether author is a gate or a feature, and set thresholds from that evaluation.

### Reranker / extra match-decision model (deferred)

**Problem it would solve:** adjudicating the ambiguous middle that hard thresholds cannot separate — pairs that share theme or entity names but describe different events, and pairs that describe the same event with too little wording or embedding similarity. A cross-encoder reranker could re-score candidate pairs before joining; a learned match-decision model or an LLM close-call judge could classify only those borderline pairs. It needs a higher-recall candidate generator first; it only reorders or decides supplied pairs.

**What was investigated:** a local reranker benchmark scaffold was started during the grouping review and then abandoned before adoption; its local scratch files were deleted and it was never installed on EliteDesk. No reranker score, threshold or measured win was adopted. Reranking would add a per-candidate cross-encoder pass and another model/threshold lifecycle to calibrate; a model or LLM judge would add prompt/schema/versioning, per-call cost and latency, and a labeled close-call audit set. The v1 no-LLM-judge rule is deliberate.

**Verdict:** defer. There is no measured gain that justifies the cost or complexity. Revisit only if live-channel evidence shows recurring material misses or false joins; first collect and blind-label real borderline pairs, then compare a reranker or match-decision model against the current deterministic stack on held-out pairs and add it only with a clear win and cost budget.

### Revisit protocol

1. Gather concrete missed-story and false-join cases from live channels; quantify how often they occur before proposing a new layer.
2. Build target-domain labeled pairs for the relevant kind/channel scope; blind-label with DSH subagents rather than external APIs, and keep tuning pairs separate from reported evaluation pairs.
3. Evaluate embeddings and/or reranking against the deterministic baseline on the same pairs, including precision, recall, false joins and full compute/cost on the deployment host.
4. Record the result in this section and make a new locked decision. Do not silently add a model stage, and do not revisit the removed old title+first-300 thresholds.

## Open calibration items

- Shingle sizes and MinHash/SimHash parameters; image hash/feature/OCR settings.
- Similarity thresholds per material kind, derived from labeled fixtures/observation.
- Quality-gate precheck/minimum-material constants, freshness windows, and grouping/cooldown lookbacks except the locked 72h cooldown.
- Image support details for the selected gate decision model and writer/reviewer models.
- Revisit triggers and target-domain labeled fixtures for the deferred embedding/reranker options — only if live-channel misses justify reopening grouping.
