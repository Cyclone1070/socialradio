# Script format

The shipped script path is a code-owned writer/reviewer loop. `ScriptService`
(`src/script/script.service.ts`) is a thin facade over
`ScriptWritingOrchestrator` (`src/script/script-writing.orchestrator.ts`). The
orchestrator builds prompts, applies hard validation and the pure review policy,
and owns limits and error classification. Validation is the authority for what
may air.

Last verified: **2026-12-21**.

## One definition per record

`src/script/types/script.schema.ts` is the defining file. Every record type below is
`z.infer` of its schema; `src/script/types/script.types.ts` only re-exports them and
adds the outcome, rejection and error unions. Unknown fields are rejected.

```ts
interface Script {
  slotId: string;
  kind: 'call_in' | 'news_roundup';
  storyIds: string[]; // at least one
  outline: string | null; // call-in: text; news: null
  turns: ScriptTurn[];
}

interface ScriptTurn {
  speaker: string;
  text: string;
  delivery: { style: TurnStyle; pace?: TurnPace };
}

interface WriterScriptReply { turns: ScriptTurn[] } // at least one turn
interface WriterOutlineReply { outline: string }
```

Every script has at least `MIN_SCRIPT_TURNS` (5) turns. A turn's `text` is the
spoken line, including official inline vocal tags from `VOCAL_TAGS`. Style and
optional pace are a required `delivery` object; `TURN_STYLES` and `TURN_PACES`
are enums in the schema. There is no free-text direction, voice, language, seed
or story id on a writer turn. The tag vocabulary and turn enums are not repeated
in prompt prose: the JSON schema supplied with the request is the list.

The writer reply schemas (`writerScriptSchema`, `writerOutlineSchema`) are strict.
A reply that does not parse is a format failure; there is no transcript, fenced
JSON or object-inside-prose scraping. `buildScriptFromReply` adds the slot id,
kind and picked story ids, then checks the request-dependent rules below.
`describeScriptInvariantProblems` holds the request-independent part shared with
stored-script reads.

## Request and outcome

```ts
interface ScriptRequest {
  slot: { id: string; kind: 'call_in' | 'news_roundup'; durationSeconds: number; focus?: string };
  stories: StoryMaterial[];
  continuityDirective?: string;
}

type ScriptOutcome =
  | { kind: 'ready'; script: Script; remainingIssues: ScriptReviewIssue[] }
  | { kind: 'rejected'; rejection: ScriptRejection };

interface ScriptRejection {
  cause: 'hard_validation' | 'review_hard_blocker';
  reason: string;
  slotId: string;
  storyIds: string[];
  storyId?: string;
}

class ScriptRunError extends Error {
  category: 'provider' | 'reviewer_format' | 'guardrail';
  cause?: unknown; // the underlying error, if any
}
class ScriptRequestError extends Error {}
```

`ScriptContract.writeScript(request)` returns a `ScriptOutcome`. A rejection is a
content verdict and never reaches audio. `ScriptRunError` means the run could not
finish (provider outage, malformed reviewer reply, or a token/time guardrail);
callers must not treat it as a rejection. `ScriptRequestError` means the caller
passed an impossible request. `ScriptRejection.storyId` is set only when the final
review's hard blockers name exactly one picked story; otherwise all picked
stories carry the rejection.

## Cast

Cast is determined by slot kind and checked by `allowedSpeakersForRequest` and
`requiredSpeakersForRequest` in `src/script/script-validator.ts`. `call_in` uses
Nina, Sam and Caller and requires all three. `news_roundup` uses Bob only, who is
required. Speaker names are matched case-insensitively and canonicalised before
validation. The field reporter was removed from the MVP code; no Reporter value
is allowed.

## Material the writer and reviewer see

`formatStoryMaterials` in `src/script/script-prompt-material.ts` serialises only
the `ScriptRequest.stories` picks (never other stories), together with the slot
brief and continuity directive. For each picked story it includes:

- every included item's title, source, URL, author, score and publication time;
- the complete stored Reddit post body and **all** collected comments, or the
  complete RSS summary/content/publication/link;
- the stored link-snapshot text and failure/truncation metadata;
- the ordered stored media records (id, position, kind, source URL, stored path,
  SHA-256, dimensions, fetch status).

There are no excerpts, top-comment subsets, model-written digests or unrelated
stories in the prompt. Stored material is text plus image metadata/references.
Separately, `storyImagePaths` and `ModelImageLoader` read stored raster bytes.
The writer and reviewer receive them as image content only through routes
marked `capabilities.vision: true` in `config/config.json`. Routes without that
capability, and every route for the text-only story gate, are never given
images.

The system prompt does not carry the duration-derived word target; `buildScriptPrompt` adds the target/range in its user message. The structured request carries the response schema. Allowed speakers are supplied as data. Prompt instructions say material is a seed and may be expanded while staying consistent.

## Writer prompts and independent calls

`src/script/writers/writer-prompts.ts` exports separate `CALL_IN_OUTLINE_SYSTEM_PROMPT`, `CALL_IN_WRITER_SYSTEM_PROMPT` and `NEWS_WRITER_SYSTEM_PROMPT`, plus `CALL_IN_WRITER_PROMPT_VERSION` = `call-in-writer-v3`, `NEWS_WRITER_PROMPT_VERSION` = `news-writer-v4`, `buildOutlinePrompt` and the shared builder `buildScriptPrompt` (the builder chooses system prompt and task by kind).

- **Call-in**: `buildOutlinePrompt` asks for the four `STEP 1`–`STEP 4` sections.
  Its structured answer is `WriterOutlineReply`. `describeOutlineProblem` checks
  those headers. The dialogue prompt then receives that outline and the material.
- **News**: one writer pass; there is no outline.
- **Rewrite**: the same script prompt and schema as the first dialogue, plus the
  current draft and a readable revision brief from `formatRevisionBrief`.
- Hard-validation repairs include the problem text and the rejected reply in a
  short repair note.

Each prompt is an independent call through the injected `ScriptModel` interface
(`src/infrastructure/llm/script-model.ts`), implemented by
`AiSdkScriptModel` (`src/infrastructure/llm/ai-sdk-script-model.ts`) with the
Vercel AI SDK. There is no hidden writer transcript carried between prompts.
The writer role resolves an ordered route list from `config/config.json`; a
provider entry names an AI SDK package/factory, so changing providers is a
config change. Each candidate's model is dynamically loaded by
`ModelProviderLoader`; `runModelFallback` tries the list in order. The adapter
sends the Zod schema through `Output.object` and returns its parsed value and
token usage. A schema-invalid answer is a `ScriptModelFormatError`; it stops
that call and is handled by the existing validation-repair path. Provider
calls set AI SDK `maxRetries` to 0 so route order owns retries. See
[architecture.md](architecture.md#model-provider-boundary).

## Reviewer and the code-owned loop

Reviewer calls use the same `ScriptModel` interface with role `reviewer` and
its own ordered route list in `config/config.json`. Each review
prompt is an independent structured call. It sees the slot brief, the same
complete picked material, the current script and prior reviews rendered by
`formatReviewHistory`; it never sees hidden writer reasoning, gate verdicts or a
requirement to match its earlier opinion. The prompt says to apply the same
standard every round.

The reviewer answer is `src/script/reviewer/review.schema.ts`
(`REVIEW_SCHEMA_VERSION` = `script-review-v3`): an object with `issues` only,
each having `severity` (`hard_blocker`, `should_fix`), `issue`,
optional `suggestion` and optional `storyId`. There is no top-level verdict,
score or blocking category. `unknownStoryIds` rejects a story id that is not one
of the picks before any policy decision; malformed or out-of-set reviewer output
raises `ScriptRunError` with category `reviewer_format`. It is not a rejection and
gets no repair round.

`decideAfterReview(review, round, maxRounds = 3)` in
`src/script/script-review-policy.ts` is pure and has the whole consequence:

- Before the final round, any `hard_blocker` or `should_fix` means rewrite; no issues means accept with an empty list.
- On the final round a `hard_blocker` means `review_hard_blocker` rejection;
  otherwise accept and return all remaining issues.
- There is no score, no best-draft selection and no stall comparison.
  `maxReviewRounds` is three.

`ScriptWritingOrchestrator` runs: call-in outline or one news draft → hard
validation → review → rewrite → review. Hard validation runs on every writer
draft (initial and rewritten). A failed draft gets one repair attempt, so at
most `maxHardValidationAttempts` = 2 attempts per generation; exhaustion is a
`hard_validation` rejection. A call-in rewrite keeps its outline. The outcome
`remainingIssues` is returned and logged; no reviewer findings are stored on a
segment.

Each call is bounded by `maxTotalTokens` = 250,000 (provider usage; fallback
`ceil(chars / 4)`), `maxWallClockMs` = 10 minutes and
`maxHardValidationAttempts` = 2. Crossing a token or clock guardrail throws
`ScriptRunError` with category `guardrail`; it is not a content rejection.
Provider failures likewise throw `ScriptRunError` with category `provider`. The
old budget/round exhaustion and stall rejection labels are gone.

## Hard validation

`buildScriptFromReply` in `src/script/script-validator.ts` rejects a draft when:

- the request is invalid: no picked stories, duplicate story ids, a story kind
  that does not match the slot kind, or a non-positive duration;
- the call-in outline is empty or missing any `STEP 1`–`STEP 4` header, or a news
  script has an outline;
- there are fewer than 5 turns, a turn is empty, or its speaker is outside the
  cast or a required speaker is missing;
- a news roundup does not name the publication or source for every picked story;
- the spoken word count is outside the duration budget: 150 words per minute,
  target `round(durationSeconds / 60 * 150)`, accepted range 50%–150% of that
  target (`SPOKEN_WORDS_PER_MINUTE`, `WORD_BUDGET_MIN_RATIO`,
  `WORD_BUDGET_MAX_RATIO`). Vocal tags are removed before counting;
- the opening contradicts the continuity directive computed by `continuityFor` /
  `buildDirective` in `src/channel/continuity.ts` (`open-the-show`,
  `welcome-back`, `pick-up-the-thread`), checked by `describeOpeningProblem` in
  `src/script/opening.ts`.

Vocal-tag scanning is boundary-aware: multi-word official tags are matched whole
before counting; unknown tags, wrong case, a tag glued to a letter/digit and
stray or unclosed angle brackets are problems. A failed draft gets the single
repair attempt described above.

## Stored script

The accepted script is one versioned JSON document in `segment.script`.
`src/script/script-document.ts` is the only codec:

```ts
const SCRIPT_DOCUMENT_VERSION = 2;
type StoredScript = Script & { version: typeof SCRIPT_DOCUMENT_VERSION };
encodeScript(script) -> StoredScript
decodeStoredScript(value) -> StoredScript // or InvalidStoredScriptError
```

The shape is the same discriminated union plus the literal version. Decode
re-applies the request-independent invariants (cast, all required speakers,
tags, minimum turns and the per-kind outline rule) as well as schema shape;
word budget, credits and opening continuity depend on the original request and
stay at creation time. `TalkSegment.script` is `StoredScript | null`: its setter
and getter go through the codec, so an old bare array shape has no compatibility
read and a malformed row throws at the boundary instead of reaching audio.
`BlockSegmentSpec.script` carries that document (not separate turns and
outline), and the queue/filler/continuity read the outline through it. The
baseline migration and snapshot no longer have a `segment.outline` column.
There is no data backfill: this is a clean baseline.

## Story gate — Jev decision model

`StoryGateService` asks TypeSafe Jev (a System One decision model, not an LLM)
whether a story is a strong seed. The request is Jev's shape: one `state` (only
the post/article title, its text and all comment bodies, with reply indentation and
OP marks) and one `questions.good_seed` Noul question with `instructions` and
`true` / `false` criteria. There is no prose response.
`AiSdkGateDecisionClient` sends this through the configured Vercel AI Gateway
decision route as a Boolean question and returns its probability.

`parseGateDecision` turns that probability into the only gate outcome we need:
`good` at or above 0.7, otherwise `bad`. There is no score, written reason or
reason-code list. Those fields no longer exist in the schema. The gate does not send images; it is text-only.

The gate is the `story_gate` role in `config/config.json`, with an ordered
`routes` list of decision-modality providers (for example direct TypeSafe Jev,
then Jev through the Vercel AI Gateway). `AiSdkGateDecisionClient` calls AI SDK
`experimental_decide` with a boolean version of the same question. Provider
credentials are named by each provider entry's `apiKeyEnvs`.

## Voice delivery boundary

A turn's `delivery` flows unchanged into `VoiceContract.synthesizeScript(script,
outputPath)`; there is no reporter cast argument. `voice-service` keeps its own
zod-3 strict wire schema and a mirror of the turn enums/tags; the contract test
loads both lists and posts accepted and rejected samples. Inside the voice
service each spoken turn becomes a `SpeechTurnPlan` in one
`SpeechRenderJob` (`voice-service/src/speech-renderer.ts`, built by
`buildSpeechJob` in `voice-service/src/speech-plan.ts`): its validated text
(retaining tags), fully resolved `RenderVoice`, literal language `en`, style and
optional pace, and a deterministic `seedForTurn` from the accepted script content
and original turn position. The turn id is `turn-<original index>`. The job has no
speaker name, channel, story or script document. See
[tts/provider-boundary.md](tts/provider-boundary.md).

## Related

- [architecture.md](architecture.md) — where the script slice sits.
- [content-pipeline-low-level-design.md](content-pipeline-low-level-design.md) — the writer/reviewer design and implementation status.
- [../src/script/script-writing.orchestrator.spec.ts](../src/script/script-writing.orchestrator.spec.ts) — loop, limits and error classification tests.
- [../src/script/script-validator.spec.ts](../src/script/script-validator.spec.ts) — validation tests.
- [../src/script/script-document.spec.ts](../src/script/script-document.spec.ts) — codec tests.
- [../src/infrastructure/llm/script-model.ts](../src/infrastructure/llm/script-model.ts) — the script model interface.
- [../src/infrastructure/llm/ai-sdk-script-model.ts](../src/infrastructure/llm/ai-sdk-script-model.ts) — the Vercel AI SDK implementation.
