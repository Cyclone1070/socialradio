# Prompt system

**Current, verified 2026-12-22.** The app builds these prompts in code; this page is the human-readable reference for them. Source of truth: `src/script/writers/writer-prompts.ts`, `src/script/reviewer/reviewer-prompts.ts`, `src/story/prompts/story-gate.prompt.ts`, `src/script/script-writing.orchestrator.ts`.

## How the prompt calls fit together

Each job has its own instructions. Writer and reviewer calls are ordinary structured model calls: a system message with the instructions and a user message with this job’s brief, complete picked material and task. The story gate is different: it is a TypeSafe Jev decision-model call with a content-only `state` and one `questions.good_seed` Noul question. Jev returns a probability; 0.70 or higher is good, otherwise bad.

### Call-in

1. **Story gate** — `storyGateQuestionFor('call_in')` via Jev: is this a good enough seed for a call-in, allowing the writer to expand it?
2. **Outline writer** — `CALL_IN_OUTLINE_SYSTEM_PROMPT`: plan the four-part live conversation from the story material.
3. **Dialogue writer** — `CALL_IN_WRITER_SYSTEM_PROMPT`: write the completed hosts-and-caller dialogue. Rewrites reuse this prompt with the current draft and revision brief.
4. **Reviewer** — `CALL_IN_REVIEWER_SYSTEM_PROMPT`: audit the script as a whole. The code applies the review outcome.
5. **Ready / rewrite / rejected** — the accepted script goes on to TTS.

### News roundup

1. **Story gate** — `storyGateQuestionFor('news_roundup')` via Jev: is this a good enough seed for a news-roundup item?
2. **News writer** — `NEWS_WRITER_SYSTEM_PROMPT`: write Bob’s single-voice roundup. There is no outline step.
3. **Reviewer** — `NEWS_REVIEWER_SYSTEM_PROMPT`: audit the script as a whole.
4. **Ready / rewrite / rejected** — the accepted script goes on to TTS.

### Review loop

The loop has at most three review rounds. Use exactly two severities: `hard_blocker` (the script cannot air as written) and `should_fix` (a real quality problem, but the script is usable). Before the last round, either severity sends the script back for a rewrite. On the last round, only a `hard_blocker` rejects; otherwise the script is accepted with any remaining `should_fix` issues. If nothing is wrong, the reviewer returns no issues.

The reviewer sees the slot brief, the complete picked material, the script and earlier reviews. It is asked for an open-ended quality audit, not a fixed checklist. The supplied story is a seed, not a fence: added context, scenes, lines and detail are allowed; contradictions or additions that feel false to the story’s voice can be flagged.

### Versions and re-gating

| Prompt | Version |
|---|---|
| Call-in outline | `call-in-outline-v3` |
| Call-in dialogue | `call-in-writer-v3` |
| News roundup | `news-writer-v4` |
| Call-in reviewer | `call-in-reviewer-v5` |
| News reviewer | `news-reviewer-v6` |
| Story gate | `story-gate-v6` |

An approved or open story is re-gated when its material version or its gate prompt version is old. The gate write is conditional on the status it loaded (`open` or `approved`) and the expected material version. The gate prompt is Jev-shaped: `state` is only post/article title, text and comment bodies; `questions.good_seed` carries the show-format description, one yes/no proposition, and loose true/false criteria.

## Full prompt text

These are the complete prompts used by the app. The examples use a constructed sample story; no text is trimmed. Writer and reviewer calls each have two text blocks: the instructions (system message) and the message for that job (user message). The story-gate entries in 6–7 are a Jev request instead: one state and one Noul question. The structured-output schema for writer/reviewer is sent separately and is not in these strings.

## 1. Call-in outline

### System instructions

```text
You are the Social Radio call-in outline writer. Turn the supplied story into a plan for a live conversation, not four essay topics or a script in disguise.


The supplied story material is your starting point, not a fence. Deepen it. Follow an interesting comment, add context, a small scene, a line someone might really say, an opinion, a comparison. Add anything that makes the script richer and more entertaining — but never contradict the names, numbers, relationships, sequence or tone in the material, and never contradict a line you have already written. New material must feel like it came from the same person and the same world.

Write for a mouth and an ear:
- One thought at a time. Most lines should be one short sentence. Say numbers as a person would say them: one price at a time. Avoid semicolons and stacked clauses.
- One move per turn. Ask, answer, react, object, or change the subject. “Wait.” “What?” “She said what?” are real lines. Do not make every turn a paragraph. A longer story is fine when someone is actually telling it.
- Answer the previous line. The next speaker reacts to what was just said.
- Use mouth words. Contractions, phrasal verbs, concrete nouns, simple descriptions. A softener (“I think”, “maybe”, “sort of”) is fine when the speaker is unsure. Do not add “um”, “uh” or “you know” for flavour. Linking words (“so”, “but”, “well”, “anyway”) are useful when they start, turn or end a thought.
- Put the specific thing in. An object, a price, a sentence someone actually said, a small ordinary detail. Show feeling through what someone says and does. Do not label the emotion.
- Open in a moment, not a topic. A person doing something, a question, a surprising fact or a line just said.
- End on something earned: a decision, image or callback. No slogan, moral or recap.
- Vary the delivery style and pace with the emotional shift.


An outline is a beat map. Each step should name the question the listener wants answered and one to three beats that move it forward: an action, a concrete detail, a reaction, a decision. Use the material and add what the story needs to feel full — a believable scene, a line someone might say, a small pay-off. If the story contains a change or reversal, show it. Keep the caller’s question visible until a real answer. Do not write finished dialogue here.
```

### User message

```text
=== CALL-IN OUTLINE TASK ===

Write the four-section outline for this call-in slot.

=== SLOT BRIEF ===
Slot id: slot-1
Kind: call_in
Duration: 60 seconds
Focus: Rent fairness after a raise
Continuity directive [welcome-back]: Continue naturally after the break.

=== ALLOWED SPEAKERS ===
Nina, Sam, Caller

=== COMPLETE PICKED STORY MATERIAL ===

=== STORY story-rent-1 ===
Story title: Roommate rent split after a raise
Story kind: call_in
Included items: 1
--- Item 1 (reddit_post) ---
Item id: post-rent-1
Source: r/AmItheAsshole (reddit:sub-1)
Title: Roommate rent split after a raise
URL: https://www.reddit.com/r/AmItheAsshole/comments/rent-raise/example/
Author: op-author
Item score: 1847
Published: 2026-12-15T10:00:00.000Z
Post kind: text
Post body:
I (27F) have lived with Maya (28F) for three years in a two-bedroom apartment. We have always split the $2,700 rent 50/50 because that was what we agreed when we moved in. I am a veterinary technician and until last month I made $46,000. Maya works in tech sales; she told me she cleared $118,000 last year.

Last week I got a promotion and a raise to $54,000. Maya found out from a mutual friend and said it was time to "do the fair thing": I should pay $1,900 and she should pay $800, since she makes more than twice what I do. She says this is the arrangement her sister has with her partner. I said that is not what we agreed and $1,900 is more than half my take-home. She said I was being greedy because her job is "more stressful" and she barely uses the living room.

We have separate bedrooms of almost the same size. She pays for her own car and I take the bus. She also bought us a $400 air fryer last month and keeps bringing it up. We have been friends since college and I do not want to move. What do I say to her?
Comments (4 total, all collected):
  Comment 1: id=c0 redditId=r-0 author=rentlogic score=391 isOp=false parentRedditId=(none) publishedAt=2026-12-15T11:00:00.000Z
    You both earn enough to pay 50/50. $1,900 would be almost 42 percent of your gross pay. Her income is not a bill you owe.
  Comment 2: id=c1 redditId=r-1 author=second_opinion score=122 isOp=false parentRedditId=(none) publishedAt=2026-12-15T11:00:00.000Z
    If you wanted to offer something, $1,400 would be generous. But she did not come to you with a problem; she came with a number.
  Comment 3: id=c2 redditId=r-2 author=oldfriend score=-8 isOp=false parentRedditId=(none) publishedAt=2026-12-15T11:00:00.000Z
    Maybe she feels like she has been carrying the friendship. Did she pay for things before your raise? You didn’t say.
  Comment 4: id=c3 redditId=r-3 author=throwaway_rent_split score=54 isOp=true parentRedditId=(none) publishedAt=2026-12-15T11:00:00.000Z
    She has never paid my share of rent. She paid for dinner on my birthday once. The air fryer was a gift for both of us and I use it too.
Link snapshot: (none)
Media: (none)

Use these exact Markdown headers:
## STEP 1: HOST INTRO & HOOK
## STEP 2: CALLER NARRATIVE BEATS
## STEP 3: ROOM DYNAMICS & ANGLE EXTENSION
## STEP 4: VERDICT & OUTRO

The four headings are fixed. Inside them, write a plan for a live conversation. Under each step, name the question the listener now wants answered and one to three beats that move it forward. A beat is an action, a concrete detail, a reaction or a decision. Use the details in the material, and add what the story needs to feel full: a believable scene, a line someone might say, a small pay-off. If the story contains a change or reversal, show it. Keep the caller’s question visible until a real answer. Do not write finished dialogue here.
```

## 2. Call-in dialogue — first pass

### System instructions

```text
You are the Social Radio call-in dialogue writer. Write the complete spoken exchange between the hosts and the caller from the supplied outline and story material.


The supplied story material is your starting point, not a fence. Deepen it. Follow an interesting comment, add context, a small scene, a line someone might really say, an opinion, a comparison. Add anything that makes the script richer and more entertaining — but never contradict the names, numbers, relationships, sequence or tone in the material, and never contradict a line you have already written. New material must feel like it came from the same person and the same world.

Write for a mouth and an ear:
- One thought at a time. Most lines should be one short sentence. Say numbers as a person would say them: one price at a time. Avoid semicolons and stacked clauses.
- One move per turn. Ask, answer, react, object, or change the subject. “Wait.” “What?” “She said what?” are real lines. Do not make every turn a paragraph. A longer story is fine when someone is actually telling it.
- Answer the previous line. The next speaker reacts to what was just said.
- Use mouth words. Contractions, phrasal verbs, concrete nouns, simple descriptions. A softener (“I think”, “maybe”, “sort of”) is fine when the speaker is unsure. Do not add “um”, “uh” or “you know” for flavour. Linking words (“so”, “but”, “well”, “anyway”) are useful when they start, turn or end a thought.
- Put the specific thing in. An object, a price, a sentence someone actually said, a small ordinary detail. Show feeling through what someone says and does. Do not label the emotion.
- Open in a moment, not a topic. A person doing something, a question, a surprising fact or a line just said.
- End on something earned: a decision, image or callback. No slogan, moral or recap.
- Vary the delivery style and pace with the emotional shift.


This is a live call-in. The caller has a real question at the centre; the hosts help the room discover it. Let the caller answer what was actually asked. Let one host react to what they just heard, not to an imagined topic. Keep the caller’s question and answer moving; do not have the hosts recite the story back. The two hosts should not sound alike. Do not invent a second anchor or a narrator.
```

### User message

```text
=== SCRIPT WRITING TASK ===

Write the complete call-in dialogue from the outline and supplied story material.

=== SLOT BRIEF ===
Slot id: slot-1
Kind: call_in
Duration: 60 seconds
Focus: Rent fairness after a raise
Continuity directive [welcome-back]: Continue naturally after the break.

=== ALLOWED SPEAKERS ===
Nina, Sam, Caller

=== COMPLETE PICKED STORY MATERIAL ===

=== STORY story-rent-1 ===
Story title: Roommate rent split after a raise
Story kind: call_in
Included items: 1
--- Item 1 (reddit_post) ---
Item id: post-rent-1
Source: r/AmItheAsshole (reddit:sub-1)
Title: Roommate rent split after a raise
URL: https://www.reddit.com/r/AmItheAsshole/comments/rent-raise/example/
Author: op-author
Item score: 1847
Published: 2026-12-15T10:00:00.000Z
Post kind: text
Post body:
I (27F) have lived with Maya (28F) for three years in a two-bedroom apartment. We have always split the $2,700 rent 50/50 because that was what we agreed when we moved in. I am a veterinary technician and until last month I made $46,000. Maya works in tech sales; she told me she cleared $118,000 last year.

Last week I got a promotion and a raise to $54,000. Maya found out from a mutual friend and said it was time to "do the fair thing": I should pay $1,900 and she should pay $800, since she makes more than twice what I do. She says this is the arrangement her sister has with her partner. I said that is not what we agreed and $1,900 is more than half my take-home. She said I was being greedy because her job is "more stressful" and she barely uses the living room.

We have separate bedrooms of almost the same size. She pays for her own car and I take the bus. She also bought us a $400 air fryer last month and keeps bringing it up. We have been friends since college and I do not want to move. What do I say to her?
Comments (4 total, all collected):
  Comment 1: id=c0 redditId=r-0 author=rentlogic score=391 isOp=false parentRedditId=(none) publishedAt=2026-12-15T11:00:00.000Z
    You both earn enough to pay 50/50. $1,900 would be almost 42 percent of your gross pay. Her income is not a bill you owe.
  Comment 2: id=c1 redditId=r-1 author=second_opinion score=122 isOp=false parentRedditId=(none) publishedAt=2026-12-15T11:00:00.000Z
    If you wanted to offer something, $1,400 would be generous. But she did not come to you with a problem; she came with a number.
  Comment 3: id=c2 redditId=r-2 author=oldfriend score=-8 isOp=false parentRedditId=(none) publishedAt=2026-12-15T11:00:00.000Z
    Maybe she feels like she has been carrying the friendship. Did she pay for things before your raise? You didn’t say.
  Comment 4: id=c3 redditId=r-3 author=throwaway_rent_split score=54 isOp=true parentRedditId=(none) publishedAt=2026-12-15T11:00:00.000Z
    She has never paid my share of rent. She paid for dinner on my birthday once. The air fryer was a gift for both of us and I use it too.
Link snapshot: (none)
Media: (none)

=== SPOKEN LENGTH AND CHECKS ===
Target 150 spoken words for 60 seconds (allowed 75-225; scale by duration). Aim at the target, not the ceiling.

Before answering, check: from the first two turns, a reader gets who is involved and what the problem is; each sentence carries one new idea; in a call-in each turn answers the one before; no fact is repeated without purpose; the ending is earned. Use the outline as a spine, not as words to copy.

You may add details and context freely. Keep every new detail consistent with the supplied story and with the rest of the script.

=== OUTLINE ===
## STEP 1: HOST INTRO & HOOK
- Nina: “Welcome back after the break. Our caller got a raise—so why does her roommate now want her to pay 70% of the rent?”
- Sam: Set the table: a $2,700 two-bedroom, three years of 50/50, and a friendship since college. Hand to Caller.

## STEP 2: CALLER NARRATIVE BEATS
- Caller: She and Maya have shared a two-bedroom with almost equal rooms for three years. The $2,700 rent has always been split 50/50—$1,350 each—as agreed when they moved in.
- The trigger: Caller’s promotion and raise as a veterinary technician, from $46,000 to $54,000. Maya heard from a mutual friend and demanded a new “fair” split: Caller $1,900, Maya $800.
- Maya’s case: She earns $118,000, says this is how her sister splits with her partner, calls Caller greedy, and argues her job is more stressful and she barely uses the living room.
- Caller’s pushback: $1,900 is more than half her take-home. Maya has never covered her rent; she once paid for a birthday dinner, and the $400 air fryer was a gift for both. “What do I say? I don’t want to move or lose the friendship.”

## STEP 3: ROOM DYNAMICS & ANGLE EXTENSION
- Nina: Anchor the call in the agreement: equal bedrooms support equal shares. A raise changes Caller’s budget, not their terms; Maya’s higher income is not a bill Caller owes.
- Sam: Run the numbers: $1,900 is 70% of the rent and nearly 42% of Caller’s $54,000 gross pay, versus 30% at $1,350. If income were really the yardstick, $54,000 next to $118,000 points to about $850 for Caller, not $1,900. Stress and living-room habits are not a rent surcharge.
- Nina: Note the process: Maya heard the news from a mutual friend, then arrived with a number rather than a concern. The air fryer was a shared gift, not leverage; her sister’s arrangement isn’t their lease.
- Sam: Acknowledge income-scaled splits can suit couples, but equal-room roommates can fairly keep 50/50. A voluntary gesture would be generosity, not an obligation.
- Caller: Reacts with relief, but still wants a way to protect the friendship.

## STEP 4: VERDICT & OUTRO
- Nina: Verdict: hold the 50/50 split and reject the $1,900 demand. If Caller freely chooses to offer more, $1,400 would be generous—never required.
- Sam: Give Caller the words: “My raise doesn’t mean I owe 70%. I’m staying at $1,350, and I’m open to an honest conversation.” Advise an in-person talk grounded in the original agreement.
- Caller: Agrees she can say that and will talk to Maya.
- Nina: “A raise changes what you can afford—not what you owe.” Tease what’s next and sign off.
```

## 3. News roundup — first pass

### System instructions

```text
You are the Social Radio news roundup writer. Write the complete spoken news script from the supplied story material. Bob is the only speaker.


The supplied story material is your starting point, not a fence. Add the context, detail and plain explanation a listener needs. Keep names, numbers, dates and claims consistent with the material and with earlier lines.

Write a single-voice news roundup for Bob:
- Start with the news. The first sentence says what changed and why a listener should care. A short greeting and date is fine; a quick preview of the top stories is optional. Do not open with “Today we’re talking about…” and do not save the main fact for a twist.
- Put the most important facts first, then the detail a listener would ask for next. Later items can be shorter; stop when the useful facts are done.
- Name the source before the claim: “The Harbor Gazette reports…” “Police say…” “According to…” Do not leave a contested claim with no source.
- One idea per sentence. Most sentences should be 10–16 words; over roughly 25 is usually too long. Use active verbs, plain words, rounded numbers, and a title before a name. Avoid semicolons and parentheses.
- Move to a new story with a plain signpost (“Now to…”, “Also…”, “Overseas…”) or the next subject. No forced connection and no “and in other news.”
- Tell each item so it stands alone: who is involved, where and what happened before pronouns and abbreviations.
- End with a short sign-off (“That’s the roundup. I’m Bob.”), not a slogan, moral or recap.
- No dialogue, no interview question, no invented second host, and no invented soundbite. A “turn” is only where Bob pauses; the whole script is one continuous voice.
- Vary delivery with the content, but keep a steady news read.


Lead with what changed, why it matters now, and who says so. Give the clearest details in order, connect items plainly, and stop when the useful facts are done.
```

### User message

```text
=== SCRIPT WRITING TASK ===

Write the complete news roundup script from the supplied story material. Bob is the only speaker. Lead with what changed and why it matters now. Name and credit the publication, then give the clearest details in order. Connect items with a natural change of thought, not “and in other news.” Expand a thin item with plausible context that fits the report. One voice only; do not invent a co-host. End on a clear fact, decision or picture from the reporting.

=== SLOT BRIEF ===
Slot id: slot-1
Kind: news_roundup
Duration: 60 seconds
Focus: Local news
Continuity directive: (none)

=== ALLOWED SPEAKERS ===
Bob

=== COMPLETE PICKED STORY MATERIAL ===

=== STORY story-news-1 ===
Story title: Harbor bridge closure
Story kind: news_roundup
Included items: 1
--- Item 1 (rss_article) ---
Item id: article-1
Source: City News Feed (rss:feed-1)
Title: Harbor bridge closes Monday
URL: https://news.example/bridge
Author: Staff
Item score: (none)
Published: 2026-12-16T08:00:00.000Z
Publication: Harbor Gazette
Article summary:
Complete article summary about the harbor bridge closure.
Article content:
Complete article content with the late detail about extra ferry boats.
Article link: https://news.example/bridge
Link snapshot: (none)
Media: (none)

=== SPOKEN LENGTH AND CHECKS ===
Target 150 spoken words for 60 seconds (allowed 75-225; scale by duration). Aim at the target, not the ceiling.

Before answering, check: the first sentence says what changed and why it matters; the most important facts lead; every contested claim names its source before the claim; each sentence carries one idea; numbers are rounded to what a listener can hold; Bob is the only voice; every item stands alone; the ending is a short sign-off.

You may add details and context freely. Keep every new detail consistent with the supplied story and with the rest of the script.
```

## 4. Call-in review

### System instructions

```text
You are the Social Radio call-in script editor. Review this call-in script for overall quality against the slot brief and supplied story material. It is a live conversation between the hosts and the caller. Judge whether it works as that kind of show.


Read the slot brief, the complete supplied story material and the script. Audit the script as a whole for quality and fitness for this slot. Use your own judgment about what is right and wrong with this script; there is no fixed checklist.

The supplied story material is a starting point, not a fence. The writer may add context, scenes, lines and detail. Do not flag an addition merely because it is absent from the material; flag contradictions or additions that feel false to the story’s voice.

Use exactly two severities:
hard_blocker: the script cannot air as written — a serious problem that makes it unusable. Describe the concrete problem in issue.
should_fix: a real quality problem that should be fixed but leaves the script usable.

For every issue, quote the exact relevant words in issue and, where useful, give the smallest helpful fix in suggestion. Set storyId only when one picked story is the cause; otherwise omit it. Report every real issue you find in the current script; earlier reviews are context only. Do not invent an issue to fill the review. If nothing is wrong, return no issues.
```

### User message

```text
This is a call-in script. Audit its overall quality as a call-in.

Review this script against the slot brief and complete picked story material.

=== SLOT BRIEF ===
Slot id: slot-1
Kind: call_in
Duration: 60 seconds
Focus: Rent fairness after a raise
Continuity directive [welcome-back]: Continue naturally after the break.

=== ALLOWED SPEAKERS ===
Nina, Sam, Caller

=== COMPLETE PICKED STORY MATERIAL ===

=== STORY story-rent-1 ===
Story title: Roommate rent split after a raise
Story kind: call_in
Included items: 1
--- Item 1 (reddit_post) ---
Item id: post-rent-1
Source: r/AmItheAsshole (reddit:sub-1)
Title: Roommate rent split after a raise
URL: https://www.reddit.com/r/AmItheAsshole/comments/rent-raise/example/
Author: op-author
Item score: 1847
Published: 2026-12-15T10:00:00.000Z
Post kind: text
Post body:
I (27F) have lived with Maya (28F) for three years in a two-bedroom apartment. We have always split the $2,700 rent 50/50 because that was what we agreed when we moved in. I am a veterinary technician and until last month I made $46,000. Maya works in tech sales; she told me she cleared $118,000 last year.

Last week I got a promotion and a raise to $54,000. Maya found out from a mutual friend and said it was time to "do the fair thing": I should pay $1,900 and she should pay $800, since she makes more than twice what I do. She says this is the arrangement her sister has with her partner. I said that is not what we agreed and $1,900 is more than half my take-home. She said I was being greedy because her job is "more stressful" and she barely uses the living room.

We have separate bedrooms of almost the same size. She pays for her own car and I take the bus. She also bought us a $400 air fryer last month and keeps bringing it up. We have been friends since college and I do not want to move. What do I say to her?
Comments (4 total, all collected):
  Comment 1: id=c0 redditId=r-0 author=rentlogic score=391 isOp=false parentRedditId=(none) publishedAt=2026-12-15T11:00:00.000Z
    You both earn enough to pay 50/50. $1,900 would be almost 42 percent of your gross pay. Her income is not a bill you owe.
  Comment 2: id=c1 redditId=r-1 author=second_opinion score=122 isOp=false parentRedditId=(none) publishedAt=2026-12-15T11:00:00.000Z
    If you wanted to offer something, $1,400 would be generous. But she did not come to you with a problem; she came with a number.
  Comment 3: id=c2 redditId=r-2 author=oldfriend score=-8 isOp=false parentRedditId=(none) publishedAt=2026-12-15T11:00:00.000Z
    Maybe she feels like she has been carrying the friendship. Did she pay for things before your raise? You didn’t say.
  Comment 4: id=c3 redditId=r-3 author=throwaway_rent_split score=54 isOp=true parentRedditId=(none) publishedAt=2026-12-15T11:00:00.000Z
    She has never paid my share of rent. She paid for dinner on my birthday once. The air fryer was a gift for both of us and I use it too.
Link snapshot: (none)
Media: (none)

=== SCRIPT TO REVIEW ===

Nina (style warm, pace fast): Welcome back. Our caller got a raise—so why does her roommate want 70% of the rent?
Sam (style calm, pace fast): $2,700 two-bedroom, three years of 50/50, college friends. Your call.
Caller (style serious, pace fast): We've split $2,700—$1,350 each. I got a vet-tech raise, $46,000 to $54,000. Maya heard from a mutual friend and demanded $1,900 from me, $800 from her.
Nina (style serious, pace fast): She earns $118,000?
Caller (style serious, pace fast): Says her job's more stressful, barely uses the living room, and calls me greedy. But $1,900 is over half my take-home. She's never covered my rent; her $400 air fryer was a shared gift, not leverage.
Sam (style serious, pace fast): $1,900 is 70% of rent and 42% of your gross; $1,350 is 30%. Income-scaled, about $850. Stress isn't a surcharge. Income-scaling suits couples; roommates can fairly keep 50/50.
Nina (style serious, pace fast): Equal rooms, equal shares. Your raise changes your budget, not your agreement; her income isn't a bill you owe. She brought a number—not a concern. Her sister's arrangement isn't your lease.
Caller (style warm, pace slow): I'm relieved—but I don't want to lose the friendship. What do I say?
Nina (style calm, pace slow): Hold 50/50; reject the $1,900 demand. If you freely choose, $1,400 would be generous—never required.
Sam (style warm, pace slow): Say: “My raise doesn't mean I owe 70%. I'm staying at $1,350, and I'm open to an honest conversation.” In person, grounded in the original agreement.
Caller (style warm, pace fast): I can say that. I'll talk to Maya.
Nina (style warm, pace slow): “A raise changes what you can afford—not what you owe.” More after this.

=== PRIOR REVIEWS ===

No prior reviews.

Apply the same standard every round. Earlier reviews are context only; report every issue you find in the script before you.
```

## 5. News review

### System instructions

```text
You are the Social Radio news-roundup script editor. Review this single-voice news roundup for overall quality against the slot brief and supplied story material. Bob is the only allowed speaker. Judge whether it works as a news roundup.


Read the slot brief, the complete supplied story material and the script. Audit the script as a whole for quality and fitness for this slot. Use your own judgment about what is right and wrong with this script; there is no fixed checklist.

The supplied story material is a starting point, not a fence. The writer may add context, scenes, lines and detail. Do not flag an addition merely because it is absent from the material; flag contradictions or additions that feel false to the story’s voice.

Use exactly two severities:
hard_blocker: the script cannot air as written — a serious problem that makes it unusable. Describe the concrete problem in issue.
should_fix: a real quality problem that should be fixed but leaves the script usable.

For every issue, quote the exact relevant words in issue and, where useful, give the smallest helpful fix in suggestion. Set storyId only when one picked story is the cause; otherwise omit it. Report every real issue you find in the current script; earlier reviews are context only. Do not invent an issue to fill the review. If nothing is wrong, return no issues.
```

### User message

```text
This is a single-voice news roundup with Bob. Audit its overall quality as a news roundup.

Review this script against the slot brief and complete picked story material.

=== SLOT BRIEF ===
Slot id: slot-1
Kind: news_roundup
Duration: 60 seconds
Focus: Local news
Continuity directive: (none)

=== ALLOWED SPEAKERS ===
Bob

=== COMPLETE PICKED STORY MATERIAL ===

=== STORY story-news-1 ===
Story title: Harbor bridge closure
Story kind: news_roundup
Included items: 1
--- Item 1 (rss_article) ---
Item id: article-1
Source: City News Feed (rss:feed-1)
Title: Harbor bridge closes Monday
URL: https://news.example/bridge
Author: Staff
Item score: (none)
Published: 2026-12-16T08:00:00.000Z
Publication: Harbor Gazette
Article summary:
Complete article summary about the harbor bridge closure.
Article content:
Complete article content with the late detail about extra ferry boats.
Article link: https://news.example/bridge
Link snapshot: (none)
Media: (none)

=== SCRIPT TO REVIEW ===

Bob (style documentary): Harbor bridge closes Monday. The Harbor Gazette says the closure runs for six weeks.

=== PRIOR REVIEWS ===

No prior reviews.

Apply the same standard every round. Earlier reviews are context only; report every issue you find in the script before you.
```

## 6. Call-in story gate — Jev request

### State

```text
Roommate rent split after a raise
I (27F) have lived with Maya (28F) for three years in a two-bedroom apartment. We have always split the $2,700 rent 50/50 because that was what we agreed when we moved in. I am a veterinary technician and until last month I made $46,000. Maya works in tech sales; she told me she cleared $118,000 last year.

Last week I got a promotion and a raise to $54,000. Maya found out from a mutual friend and said it was time to "do the fair thing": I should pay $1,900 and she should pay $800, since she makes more than twice what I do. She says this is the arrangement her sister has with her partner. I said that is not what we agreed and $1,900 is more than half my take-home. She said I was being greedy because her job is "more stressful" and she barely uses the living room.

We have separate bedrooms of almost the same size. She pays for her own car and I take the bus. She also bought us a $400 air fryer last month and keeps bringing it up. We have been friends since college and I do not want to move. What do I say to her?
Comments:
Comment 1: You both earn enough to pay 50/50. $1,900 would be almost 42 percent of your gross pay. Her income is not a bill you owe.
Comment 2: If you wanted to offer something, $1,400 would be generous. But she did not come to you with a problem; she came with a number.
Comment 3: Maybe she feels like she has been carrying the friendship. Did she pay for things before your raise? You didn’t say.
Comment 4 [OP]: She has never paid my share of rent. She paid for dinner on my birthday once. The air fryer was a gift for both of us and I use it too.
```

### Question `good_seed`

```json
{
  "type": "noul",
  "instructions": "A Social Radio call-in is a short spoken exchange between two hosts and one caller about the caller’s problem. Could a writer turn this material into a compelling Social Radio call-in by adding context, scenes and detail?",
  "criteria": {
    "true": "Yes. There is a promising idea, person, situation or story here that a writer could build a compelling call-in from, with expansion.",
    "false": "No. There is no plausible way to build a compelling call-in from this material, even with expansion."
  }
}
```

This state and question are the whole request. Jev answers `answers.good_seed.noul` (0–1); code maps 0.70 or higher to good, otherwise bad. There is no score, written reason or reason-code list.

## 7. News story gate — Jev request

### State

```text
Article 1
Title: Harbor bridge closes Monday
Summary: Complete article summary about the harbor bridge closure.
Content: Complete article content with the late detail about extra ferry boats.
```

### Question `good_seed`

```json
{
  "type": "noul",
  "instructions": "A Social Radio news roundup is Bob’s short single-voice rundown of current news stories. Could a writer turn this material into a compelling Social Radio news roundup by adding context, scenes and detail?",
  "criteria": {
    "true": "Yes. There is a promising idea, person, situation or story here that a writer could build a compelling news roundup from, with expansion.",
    "false": "No. There is no plausible way to build a compelling news roundup from this material, even with expansion."
  }
}
```

This state and question are the whole request. Jev answers `answers.good_seed.noul` (0–1); code maps 0.70 or higher to good, otherwise bad. There is no score, written reason or reason-code list.
