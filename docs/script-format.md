# Script format

The show is a three-voice call-in segment. The implementation and prompts live in
`src/script/script.service.ts`; the validator there is the authority.

Last verified: **2026-12-09**.

## Cast

| Speaker | Role | Validation |
|---|---|---|
| `Dave` | Lead host; pragmatic, direct, delivers the verdict | `ALLOWED_SPEAKERS` |
| `Sarah` | Co-host; empathetic, analytical, pushes back | `ALLOWED_SPEAKERS` |
| `Caller` | Reddit OP; tells the story and answers questions | `ALLOWED_SPEAKERS` |

The earlier four-host room with Mike and Jenny was never built. Do not add those
names to docs or prompts.

## Four-stage outline

Stage 1 produces a Markdown outline with exactly these sections:

1. **Host intro and hook** — lead-in, hook angle, caller name/location, line
   number. The delivery order is varied; generic greetings are forbidden.
2. **Caller narrative beats** — 3–4 bullets for the caller's story.
3. **Room dynamics and angle extension** — Dave's take, Sarah's take, and how the
   room interacts; extends the post with creative metaphors and active caller
   back-and-forth.
4. **Verdict and outro** — combined advice and a natural sign-off to the caller.

The prompt requires the outline to stay under 250 words; the validator checks the
four STEP headers, not the word count.

## Dialogue rules

Stage 2 turns the outline into a script:

- The prompt aims for **8–14 turns** and approximately 200–350 spoken words. The
  hard validation floor is **5 turns**; there is no maximum-turn check.
- Each turn is prompted at 1–3 sentences and must start with `Dave:`, `Sarah:`, or
  `Caller:`.
- The caller stays active: reacts, clarifies, and pushes back.
- The hosts may use Reddit comment stances as opinions, but must not read comments
  aloud as a list.
- **No fake radio jargon.** The prompt explicitly forbids "Line 2 clear",
  "Line dropped", and similar cues. A natural sign-off is the ending.
- **Known gap:** the prompt still asks Dave and Sarah for a quick final reaction
  before "transitioning naturally to what's next" (line 100 of
  `script.service.ts`). The station owns the break, so this can produce a
  double hand-off. The desired state is that the scene ends on its own story; see
  [operations/roadmap.md](operations/roadmap.md) item 1.4. Do not document the
  desired state as if it already ships.
- Stage directions in brackets are stripped by the voice service before speech.

## Hook generation

The shipped approach is dynamic: Stage 1 invents a hook for each story and varies
the order of the three required slots (hook, caller/location, line). There is no
preset archetype rotation in the code. The old ten-archetype table was a fallback
idea, not an implementation; do not treat it as current.

## Examples are illustrative

The examples in the prompt and this doc are style guides, not fixtures. The model
may produce a different caller name, city, line number, or comic angle. Tests
assert structure and validation, not exact prose.

## What validation rejects

The service rejects or retries when:

- a speaker is not `Dave`, `Sarah`, or `Caller` (aliases like `Host`, `Guest`, and
  `OP` are normalized first);
- the script has fewer than 5 turns;
- Stage 1 is missing any of the `STEP 1`–`STEP 4` headers, or returns empty text;
- Stage 2 is empty, unparseable, or its opening contradicts the continuity
  directive.

Provider/stream errors are **not** caught by this service; they propagate after the
SDK's own retries. The service retries Stage 1 and Stage 2 up to twice for content
problems, not for outages.

The exact checks and retry budget are in `src/script/script.service.ts` and
`src/script/script.service.spec.ts`.

## Related

- [architecture.md](architecture.md) — where the script slice sits.
- [../src/script/opening.ts](../src/script/opening.ts) — continuity-case parsing.
- [../src/script/script.service.spec.ts](../src/script/script.service.spec.ts) — the
  tests that pin the format.
