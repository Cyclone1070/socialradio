# Script format

The shipped script path is a code-owned Pi writer/reviewer loop. `ScriptService`
(`src/script/script.service.ts`) is a thin facade over
`ScriptWritingOrchestrator` (`src/script/script-writing.orchestrator.ts`), which
builds the prompts from the picked story material, runs the hard validator and
owns the loop, limits and stop rules. The validator is the authority for what
may air.

Last verified: **2026-12-18**.

## Cast

Cast is determined by slot kind and enforced by `allowedSpeakersForRequest` and
`requiredSpeakersForRequest` in `src/script/script-validator.ts`.

| Slot kind | Cast | When allowed |
|---|---|---|
| `call_in` | `Nina` (host), `Sam` (co-host), `Caller` | Always; all three speakers are required (`CALL_IN_CAST`). |
| `news_roundup` | `Bob` (anchor), optionally `Reporter` (field reporter) | `Reporter` is allowed only when the slot sets `allowFieldReporter` **and** a picked `reporterStoryId` is supplied (`NEWS_CAST`). Otherwise the cast is `Bob` only (`NEWS_BASE_CAST`). |

No other speaker names are allowed. Speaker names are matched case-insensitively
and canonicalised before validation. `Reporter` is required when a reporter story
is picked, and the reporter covers that story. Cast names stay logical here; the
voice-service maps them to voices.

## Request and output shapes

The contracts live in `src/script/types/script.types.ts`; the story material they
carry comes from `src/story/types/story.types.ts`.

```ts
interface ScriptRequest {
  slot: {
    id: string;
    kind: 'call_in' | 'news_roundup';
    durationSeconds: number;
    focus?: string;
    allowFieldReporter: boolean;
  };
  stories: StoryMaterial[];
  reporterStoryId?: string;
  continuityDirective?: string;
}

interface ScriptData {
  slotId: string;
  kind: 'call_in' | 'news_roundup';
  storyIds: string[];
  reporterStoryId?: string;
  turns: Array<{ speaker: string; text: string }>;
  outline?: string;
}

interface ScriptRejection {
  reason: string;
  slotId?: string;
  storyIds: string[];
  storyId?: string; // set when the final news review names one picked story
}

type ScriptOutcome =
  | { kind: 'ready'; script: ScriptData }
  | { kind: 'rejected'; rejection: ScriptRejection };
```

`ScriptContract.writeScript(request)` (`src/script/script.contract.ts`) returns
`ScriptOutcome`. A `ScriptData` carries the picked story ids, the slot id/kind,
the turns and (for call-in) the outline. A rejection never reaches audio.

## Material the writer and reviewer see

`formatStoryMaterials` in `src/script/script-prompt-material.ts` serialises only
the `ScriptRequest.stories` picks (never other stories) with the slot brief,
duration-derived word budget, focus, reporter setting, reporter story id and the
continuity directive. For each picked story it includes:

- every included item's title, source, URL, author, score and publication time;
- the complete stored Reddit post body and **all** collected comments, or the
  complete RSS summary/content/publication/link;
- the stored link-snapshot text and failure/truncation metadata;
- the ordered stored media records (id, position, kind, source URL, stored path,
  SHA-256, dimensions, fetch status).

There are no excerpts, top-comment subsets, model-written digests or unrelated
stories in the prompt. The stored material is rendered as text with image
metadata/references. Separately, `storyImagePaths` and `ModelImageLoader` read
stored raster bytes; the Pi writer and reviewer receive them as image content
when their configured model's catalog metadata lists `image` input (text-only
models receive text only). The gate uses the same loader when
`GATE_LLM_IMAGE_INPUT=true` confirms its model accepts images; those
image-bearing calls use `@ai-sdk/openai-compatible`, while text-only calls keep
the DeepSeek adapter. The caller supplies
the material in the request; `ScriptRequest` is the only story input.

## Writer input and structured output

`PiScriptWriter` (`src/script/writers/pi-script-writer.ts`) opens one tool-less
Pi writer session per slot attempt using `resolvePiModelConfig` from
`src/script/pi-model-config.ts`: `PI_WRITER_PROVIDER` and `PI_WRITER_MODEL` are
required, with no silent default. Missing configuration raises an error rather
than falling back to a model. The Pi session runs under
`@earendil-works/pi-agent-core`/`@earendil-works/pi-ai` embedded in the backend,
with no tools, filesystem, shell, network or database access.
`PiAgentRuntime.openSession` constructs the agent with `tools: []`.

The prompt text and version constants are in
`src/script/writers/writer-prompts.ts` (`CALL_IN_WRITER_PROMPT_VERSION` =
`call-in-writer-v1`, `NEWS_WRITER_PROMPT_VERSION` = `news-writer-v1`).

- **Call-in** — the same writer agent first writes a four-section Markdown outline
  (`STEP 1` host intro/hook, `STEP 2` caller narrative beats, `STEP 3` room
  dynamics and angle extension, `STEP 4` verdict/outro, under 250 words) via
  `buildCallInOutlinePrompt`, then writes the dialogue via
  `buildCallInDialoguePrompt` using that outline and the material. This is not a
  separate service or model; `parseOutlineOutput` and `describeOutlineProblem`
  check the answer and the four headers.
- **News roundup** — one writer pass via `buildNewsScriptPrompt`, with Bob and
  (when picked) Reporter. Prompt rules include crediting every picked story.
- Prompts require JSON shaped as
  `{"turns":[{"speaker":"Nina","text":"..."}]}` (a `storyIds` array is accepted
  when the writer supplies it). `parseWriterScriptOutput` in
  `src/script/script-parser.ts` accepts JSON objects/arrays, fenced JSON or
  transcript lines, rejects malformed/empty output, and enforces the allowed
  speakers' names and non-empty turn text.

Conversation rules stated in the prompts: use only picked story material, never
invent facts/quotes/story ids, follow the continuity directive, use the locked
cast, stay within the duration word budget, English only, no stage directions or
fake radio jargon, and end on a natural sign-off with no hand-off to a station
break. The channel owns the break.

## Validation and rewrite loop

The code-owned loop in `ScriptWritingOrchestrator` is: writer → hard validator →
reviewer → rewrite while blocking issues remain. The reviewer is a separate,
tool-less Pi agent (`PiScriptReviewer`, `src/script/reviewer/pi-script-reviewer.ts`)
with its own prompt (`REVIEWER_PROMPT_VERSION` = `reviewer-v1` in
`src/script/reviewer/reviewer-prompts.ts`) and its own required
`PI_REVIEWER_PROVIDER`/`PI_REVIEWER_MODEL` configuration. It sees the slot brief,
the same complete picked material, the full script and its own prior reviews; it
does not see the writer's hidden reasoning or outline, or gate/match scores.
Reviewer sessions are separate from the writer session.

The reviewer must return JSON matching `scriptReviewSchema`
(`src/script/reviewer/review.schema.ts`, `REVIEW_SCHEMA_VERSION` =
`script-review-v1`): `verdict` (`satisfied`|`needs_revision`), `score` 0–100
and `issues` with `severity` (`blocking`|`non_blocking`), `issue`, optional
`suggestion` and optional `storyId`. The schema rejects a `satisfied` verdict with
blocking issues and a `needs_revision` verdict with none. Invalid reviewer JSON or
schema output returns a rejection (`reviewer_output_invalid`) and is not treated
as a provider outage.

Rules for the loop:

- Hard validation runs before each review. On failure, the writer gets a repair
  note with the rejected output, up to `maxHardValidationAttempts` = **2**
  attempts total for that generation. After two failures the attempt ends in a
  `hard_validation_failed` rejection.
- On a `needs_revision` review with blocking issues, the writer is asked to
  rewrite the complete script via `buildRewritePrompt`; the updated draft is
  validated and reviewed again. A call-in rewrite keeps its existing outline.
- Stop when the reviewer returns `satisfied` (hard validation has already passed)
  and return the current hard-valid draft as `ready`. Stop as a rejection when
  progress stalls (the same blocking issues remain, or the review score does not
  improve) and label it `stalled_progress`.
- Locked limits per slot script attempt: at most **3 reviewer verdicts** (the
  initial review plus up to two rewrites), **250,000** total writer+reviewer
  input+output tokens counted from provider-reported usage (fallback
  `ceil(chars / 4)`), and **10 minutes** wall-clock. Hard-validation repair calls
  count against both budgets. Exhaustion returns a rejection logged with
  `review_rounds_exhausted` or `budget_exhausted`.
- The best hard-valid draft and its reviewer score are retained for audit in the
  loop's failure/review logs (`bestDraft`); it is not aired unless it receives a
  satisfied review. There is no invented fallback script: a rejected or failed
  script leaves the slot to the station filler, and limits are failures, not
  normal completions.

## Hard validation

`validateScript` in `src/script/script-validator.ts` rejects a draft when:

- the request itself is invalid: no picked stories, duplicate story ids, a story
  kind that does not match the slot kind, a non-positive duration, a
  `reporterStoryId` on a non-news slot, a reporter story that is not one of the
  picks, or a slot that does not allow a field reporter;
- the call-in outline is empty or missing any `STEP 1`–`STEP 4` header;
- there are fewer than **5 turns** (`MIN_SCRIPT_TURNS`), or a turn's text is
  empty;
- a speaker is not in the allowed cast for the slot/reporter setting, or a
  required speaker is missing (including Reporter when a reporter story is
  picked);
- a news roundup does not name the publication or source for every picked story
  in the dialogue (credit check; a story with no publication/source to credit is
  rejected);
- the spoken word count falls outside the duration budget: **150 words per
  minute** (`SPOKEN_WORDS_PER_MINUTE`), target
  `round(durationSeconds / 60 * 150)`, accepted range **50%–150%** of the target
  (`WORD_BUDGET_MIN_RATIO`, `WORD_BUDGET_MAX_RATIO`). Words are counted by
  whitespace-splitting each turn's text;
- the opening contradicts the continuity directive. The channel computes the
  directive from the queue tail (`continuityFor`/`buildDirective` in
  `src/channel/continuity.ts`): `open-the-show`, `welcome-back` or
  `pick-up-the-thread`. `describeOpeningProblem` in `src/script/opening.ts`
  rejects an opening that says "welcome back" when it should open the show or pick
  up a thread, and one that greets as a fresh show after a break;
- the writer claims a `storyId` that was not picked when it supplies one.

The parser also rejects unknown speakers and malformed or empty output during hard
validation, which triggers the same repair attempt.

## Provider outage vs script rejection

A Pi writer or reviewer provider call that throws is logged as
`provider_outage` and **rethrown** by `writeScript`; it is not a
`ScriptRejection`. The slot filler catches it, releases the block's story holds
and stops the run, leaving the story approved for a later attempt. A content
failure (hard validation, reviewer loop limit, invalid reviewer output or request
error) returns `ScriptRejection`. The slot filler calls
`StoryContract.parkAfterScriptRejection`: each rejection increments the story's
`scriptRejectionCount`; the second rejection across picks parks it as
`writer_rejected` without re-gating. For a multi-story news rejection the writer
may name one picked story (`ScriptRejection.storyId`); otherwise all picked
stories carry the rejection and the same cap applies.

## Examples are illustrative

Examples in the prompts and in this document are style guides, not fixtures. The
model may choose different wording, caller details or a different comic angle.
Tests assert structure and validation, not exact prose.

## Related

- [architecture.md](architecture.md) — where the script slice sits.
- [content-pipeline-low-level-design.md](content-pipeline-low-level-design.md) — the writer/reviewer design and implementation status.
- [../src/script/script-writing.orchestrator.spec.ts](../src/script/script-writing.orchestrator.spec.ts) — loop, limits and rejection tests.
- [../src/script/script-validator.spec.ts](../src/script/script-validator.spec.ts) — validation tests.
- [../src/script/pi-model-config.ts](../src/script/pi-model-config.ts) — required Pi provider/model configuration.
