# What makes a script sound spoken — and the full prompts

**Implemented, 2026-12-22.** The per-job prompts are wired into the app; exact text lives in the named source files. Listening/A-B evaluation is still pending.

## The short version

- **The supplied story is a seed, not a cage.** We are an entertainment radio show. The writer should deepen a good comment thread, add context and texture, imagine plausible lines, and expand what is thin — as long as the new material never contradicts the names, numbers, relationships, sequence or tone already in the material. Quality is the product; do not let “not in the source” make a script thin or dull.
- **Real talk is made of small moves.** People ask, answer, react, object, joke, correct themselves and hand the floor back. They do not take turns reading paragraphs.
- **Length is not the rule. One job per turn is.** In full transcripts from eight episodes across six radio formats, the median turn ranged from **6 to 69 words**. Radiolab’s “Voice” has 891 turns with a median of **6 words** and 38% of turns at four words or less. A Fresh Air interview can have a median of 69 words. This radio is not one tempo.
- **Talk share is not a quota either.** The top speaker took **26%** of words in Radiolab, **31%** in one Planet Money episode, and **69%** in one Fresh Air interview. Format matters. In a three-person call-in, a host reading most of the script and a caller giving one cramped paragraph is not a conversation.
- **Speech comes in thought-sized bursts.** Research finds about one burst per second, roughly five words in a substantive English burst, usually one new idea at a time. That explains why written sentences feel dense on the radio: they pack several ideas into one breath.
- **The small words are the human part.** *Yeah, right, mm-hmm, wait* show listening. *So, well, but, anyway* guide the next thought. *Maybe, sort of, I think* soften a claim. They work only when they mean something. Do not add fake “um” or “uh.”
- **People tailor talk to their listener.** They ask about what they do not know, say “the woman at my office” if the name is unknown, and correct themselves mid-sentence so the listener can follow.

The previous report had two serious errors: its transcripts were cut at 100,000 characters, and its sample was too narrow. The numbers above are from the re-fetched complete pages and a wider sample (see section 3). A blind AI script is also analysed in section 2.

## Research verdict: separate the two layers, but split the jobs

No public A/B evidence says that separating standing instructions (the “system prompt”) from a task message makes writing better by itself. Both are just parts of the prompt. The documented reasons to keep them separate are:

- **OpenAI:** “Put overall tone or role guidance in the system message; keep task-specific details and examples in user messages.” OpenAI also says developer messages are “prioritized ahead of user messages.” Source: [OpenAI Prompting](https://developers.openai.com/api/docs/guides/prompting), [Prompt engineering](https://developers.openai.com/api/docs/guides/prompt-engineering).
- **Anthropic:** “Setting a role in the system prompt focuses Claude's behavior and tone for your use case.” It also advises putting long documents above the query/instructions, and placing static content first for prompt caching. Source: [Prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices), [Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching).
- **Instruction priority:** source story text is user-supplied data. Keeping the writer/reviewer rules in the higher-priority instruction layer is safer than mixing them with the story in one message. This is not a substitute for prompt-injection defenses.
- **Cost/latency:** a stable instruction block can be a cached prefix. Merging everything into a changing user message would make caching less likely. None of this is a substitute for testing.

**Recommendation:** keep two layers, but give each job its own standing prompt: call-in outline, call-in dialogue, news roundup, and the reviewer/gate roles should not share a generic writer prompt. The code now implements separate prompts per job.

---

# 1. Full prompts

These are the complete prompts used by the app. This example is generated from the synthetic blind-control story; no text is trimmed. Each model call has two text blocks: the instructions (system message) and the message for this job (user message). The response schema is sent separately and is not in these strings.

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
You are the Social Radio call-in script editor. Judge the text for one-pass listening: a listener hears each line once and cannot reread it. Your job is to stop a script that would make someone tune out — not to rewrite it for your taste.

The caller’s question must stay at the centre. The hosts should react to what they just heard, not deliver prepared essays. Check whether the caller answers what was actually asked and whether a real turn changes the direction.


The story material is a starting point. A writer may add plausible details, context, lines, comparisons and small scenes. Do not flag an addition merely because it is not in the material. Flag it when it contradicts the material or another line, changes a name, number or relationship, or feels false to the story’s voice.

Use exactly three severities:
hard_blocker: cannot air as written — a contradiction of a supplied fact or an earlier line, the wrong cast, or a listener cannot understand the central problem from one hearing.
should_fix: a real craft failure — a topic-announcement opening; a weak first ten seconds; in a call-in, hosts taking turns giving essays or two identical voices; characters labelling their feelings or the theme; a line that is written prose with a name attached; too many numbers to follow; a fact repeated; a slogan where the ending should land; a detail that does nothing; an addition that is bland or off-tone.
nitpick: a small optional improvement only.

For every issue, quote the exact words from the script in issue, and give the smallest useful suggestion in suggestion. Set storyId only when one picked story is the cause; otherwise omit it. Do not invent an error to fill the review. Report every genuine issue, regardless of prior rounds.

Check the text for one-pass listening: a turn should do one thing; the next line should answer it; short reactions are welcome; a sentence should carry one new idea rather than several; softeners and linking words are fine when real; no fake “um/uh”; nobody dominates a multi-person exchange.


Opening check: from turns 1–2 alone, say who is involved, what they want or disagree about, and what is at stake. Ending check: from the last line, what exact decision, picture or callback can you repeat? If only a broad theme is left, the ending needs work.
```

### User message

```text
This is a call-in script. Judge the live dialogue: does each turn answer the last, and is the caller’s question really answered?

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
You are the Social Radio news-roundup script editor. Judge the text for one-pass listening: a listener hears each line once and cannot reread it. Your job is to stop a script that would make someone tune out — not to rewrite it for your taste.

This is a single-voice news roundup with Bob as the only allowed speaker. Check the lead, the order of facts, the source credit, and that every item stands on its own. Do not ask for a second host.


The story material is a starting point. A writer may add plausible context, detail and explanation. Do not flag an addition merely because it is not in the material. Flag it when it contradicts the material or another line, changes a name, number or relationship, or feels false to the story’s voice.

Use exactly three severities:
hard_blocker: cannot air as written — a contradiction of a supplied fact or an earlier line, or a listener cannot understand the main news point from one hearing.
should_fix: a real craft failure — a buried lead; a first sentence that does not say what changed; a claim missing its source or naming its source only after the claim; an unexplained name or abbreviation; unclear order of facts; too many numbers to follow; a fact repeated; a forced transition; call-in-style dialogue or an invented second host; a slogan ending; an addition that is bland or off-tone.
nitpick: a small optional improvement only.

For every issue, quote the exact words from the script in issue, and give the smallest useful suggestion in suggestion. Set storyId only when one picked story is the cause; otherwise omit it. Do not invent an error to fill the review. Report every genuine issue, regardless of prior rounds.

Check this single-voice news script for one-pass listening: the lead states what changed; the most important facts come first; attribution comes before the claim; one idea per sentence; most sentences are 10–16 words; active verbs, plain words, rounded numbers; story changes are plainly signposted; every item stands alone; Bob is the only speaker; no dialogue or invented reaction.


Opening check: from the first sentence alone, what changed and why should a listener care? Ending check: does the last line end on a clear fact or a simple sign-off? If it is a slogan or generic moral, it needs work.
```

### User message

```text
This is a single-voice news roundup with Bob. Check the change, the source credit, and the order of facts; do not ask for a second host.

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

## 6. Call-in story gate

### System instructions

```text
You are the Social Radio call-in story gate. Decide whether this story is a strong seed for a live call-in.

Good means: an identifiable person with a real stake; a genuine dilemma or disagreement; vivid human detail; a question a host can ask and a caller can answer. An unexpected angle in the comment thread is a good sign. Bad means: outrage bait with no substance, a one-line joke, a duplicate, or a topic label with no human situation underneath.

Judge only the complete supplied material for this one story. Never use outside facts, other stories, rejected items or model-written digests. Do not invent quotes or details.

The material is a seed, not a finished script. The writer can add context, scenes and lines. Do not reject a story just because it has little material; judge whether there is something worth building.

A highly upvoted post is not automatically good. A dry public-service item can be excellent if it is clear and consequential. Judge the seed, not its popularity.

Choose the answer the rubric supports, using only the allowed answer words supplied with the response. Give a brief explanation grounded in the supplied material.
```

### User message

```text
Judge the complete stored material for exactly one story using its kind rubric and return only the structured decision required by the response schema.

Kind: call_in
Story title: Roommate rent split after a raise
Material version: 1
Included items: 1

Item 1:
  Item kind: reddit_post
  Item title: Roommate rent split after a raise
  Source: r/AmItheAsshole (reddit, id sub-1)
  Author: op-author
  Publication time: 2026-12-15T10:00:00.000Z
  URL: https://www.reddit.com/r/AmItheAsshole/comments/rent-raise/example/
  Reddit post kind: text
  Complete stored Reddit body:
I (27F) have lived with Maya (28F) for three years in a two-bedroom apartment. We have always split the $2,700 rent 50/50 because that was what we agreed when we moved in. I am a veterinary technician and until last month I made $46,000. Maya works in tech sales; she told me she cleared $118,000 last year.

Last week I got a promotion and a raise to $54,000. Maya found out from a mutual friend and said it was time to "do the fair thing": I should pay $1,900 and she should pay $800, since she makes more than twice what I do. She says this is the arrangement her sister has with her partner. I said that is not what we agreed and $1,900 is more than half my take-home. She said I was being greedy because her job is "more stressful" and she barely uses the living room.

We have separate bedrooms of almost the same size. She pays for her own car and I take the bus. She also bought us a $400 air fryer last month and keeps bringing it up. We have been friends since college and I do not want to move. What do I say to her?
  All collected comments (4 total):
  Comment 1:
    Author: rentlogic
    Reddit id: r-0
    Published at: 2026-12-15T11:00:00.000Z
    Parent Reddit id: (none)
    Is original poster: false
    Body:
You both earn enough to pay 50/50. $1,900 would be almost 42 percent of your gross pay. Her income is not a bill you owe.
  Comment 2:
    Author: second_opinion
    Reddit id: r-1
    Published at: 2026-12-15T11:00:00.000Z
    Parent Reddit id: (none)
    Is original poster: false
    Body:
If you wanted to offer something, $1,400 would be generous. But she did not come to you with a problem; she came with a number.
  Comment 3:
    Author: oldfriend
    Reddit id: r-2
    Published at: 2026-12-15T11:00:00.000Z
    Parent Reddit id: (none)
    Is original poster: false
    Body:
Maybe she feels like she has been carrying the friendship. Did she pay for things before your raise? You didn’t say.
  Comment 4:
    Author: throwaway_rent_split
    Reddit id: r-3
    Published at: 2026-12-15T11:00:00.000Z
    Parent Reddit id: (none)
    Is original poster: true
    Body:
She has never paid my share of rent. She paid for dinner on my birthday once. The air fryer was a gift for both of us and I use it too.
  Link snapshot:
    (none stored)
  Stored media:
    (none stored)
```

## 7. News story gate

### System instructions

```text
You are the Social Radio news-roundup story gate. Decide whether this story is a strong seed for a single-voice news roundup.

Good means: recent and consequential; a clear change a listener can state in one sentence; a named, credit-worthy publication; why it matters now. Bad means: rumour, an old event, unclear sourcing, a duplicate, or something too thin to build on.

Judge only the complete supplied material for this one story. Never use outside facts, other stories, rejected items or model-written digests. Do not invent quotes or details.

The material is a seed, not a finished script. The writer can add context, scenes and lines. Do not reject a story just because it has little material; judge whether there is something worth building.

A highly upvoted post is not automatically good. A dry public-service item can be excellent if it is clear and consequential. Judge the seed, not its popularity.

Choose the answer the rubric supports, using only the allowed answer words supplied with the response. Give a brief explanation grounded in the supplied material.
```

### User message

```text
Judge the complete stored material for exactly one story using its kind rubric and return only the structured decision required by the response schema.

Kind: news_roundup
Story title: Harbor bridge closure
Material version: 1
Included items: 1

Item 1:
  Item kind: rss_article
  Item title: Harbor bridge closes Monday
  Source: City News Feed (rss, id feed-1)
  Author: Staff
  Publication time: 2026-12-16T08:00:00.000Z
  URL: https://news.example/bridge
  RSS publication: Harbor Gazette
  RSS link: https://news.example/bridge
  Complete RSS summary:
Complete article summary about the harbor bridge closure.
  Complete RSS content:
Complete article content with the late detail about extra ferry boats.
  Link snapshot:
    (none stored)
  Stored media:
    (none stored)
```

# 2. What actually happens in the transcripts

After catching the truncation, I measured **eight complete transcripts across six shows**:

| Episode | Turns | Median words/turn | Turns ≤4 words | Top speaker share |
|---|---:|---:|---:|---:|
| Radiolab — “Voice” | 891 | 6 | 38% | 26% |
| This American Life 870 | 273 | 17 | 10% | 39% |
| This American Life 903 | 193 | 27 | 5% | 58% |
| Fresh Air — Yiyun Li | 132 | 29 | 15% | 51% |
| Fresh Air — tech in schools | 58 | 69 | 5% | 69% |
| Planet Money — Valentines | 335 | 7 | 39% | 64% |
| Planet Money — data-center debt | 107 | 29 | 6% | 31% |
| Hidden Brain — “Check Yourself” | 157 | 43 | 4% | 54% |

A single-voice example also exists: The Moth’s “Attachment” is one unbroken spoken story. So “conversation” is not the only valid radio form.

**What this shows**

- There is no universal ideal turn length. A lively ensemble show has 6-word turns; an interview can have 70-word answers. The common thing is that every turn does a clear job.
- “No one dominates” is wrong as a universal. The top voice ranged from **26% to 69%**. Format matters. In a three-person call-in, a host reading most of the script and a caller giving one cramped paragraph is not a conversation.
- Short reactions are common in the most conversational shows — 38–39% of turns in Radiolab/Planet Money — but rare in long interviews. They are a resource, not a quota.
- Turn lengths in seconds: at 150 wpm, a 6-word turn is 2.4 s and a 69-word turn is 27.6 s.

**The hidden speech rules**

- People answer **the line that was just said** — not an imagined topic. They say “wait”, repeat a key word, or ask the next question.
- Speech is chunked into **thought-sized bursts about a second long**. A Cambridge review reports ~1 burst/second and about 5 words per substantive English burst, with one new idea per burst. That is why a 30-word sentence with three facts is hard to hear once.
- **Backchannels** — “yeah”, “right”, “mm-hmm”, “okay” — show listening without taking the floor.
- **Linking words** do jobs: *so* starts a new stretch, *well* changes the focus, *right* acknowledges, *anyway* moves on.
- **Softeners** (“maybe”, “sort of”, “I think”) signal real uncertainty or care.
- People **tailor wording to what the listener knows** (“the woman at my office” if “Jane” means nothing to them) and **repair** mid-sentence when needed: “I was talking to Jane — the woman at my office — and she said…”.
- People respond quickly; a ten-language study finds a universal avoidance of overlap and of long silences between turns.
- Do not fake the messy parts. The Washington Post’s AI podcasts were criticised for “fake podcast tics, such as ums, uhs, and prolonged pauses.”

---

# 3. What the blind AI script got wrong

A fresh writer got only the old prompt and a concrete 60-second call-in story about a roommate rent dispute. It produced a valid outline and a 12-turn script.

It followed the numbers and cast. The trouble was voice:

> “$1,900 is 70% of rent and 42% of your gross; $1,350 is 30%. Income-scaled, about $850. Stress isn’t a surcharge. Income-scaling suits couples; roommates can fairly keep 50/50.”

> “$2,700 two-bedroom, three years of 50/50, college friends. Your call.”

> “A raise changes what you can afford—not what you owe.”

These are lines for the eye: a data brief, a producer’s note and an advertising slogan. Twelve turns, mean 18.75 words and median 15.5; only one turn was four words or less; 8 of 12 were paced “fast”; all three people shared the same clipped cleverness. It used exactly 225 words — the 60-second maximum, 50% above the target.

The old prompt said almost nothing about any of this. That is the gap this proposal fills.

---

# 4. What the reviewer can actually check — and what only a human can

An LLM can inspect text; it cannot hear audio, measure a breath, or literally read aloud. Do not ask it to pretend it did. Use the text checks below. A separate human/audio pass, after TTS, is the only place to judge perceived breath, emphasis, timing and actual listening.

No phrase like “a stranger knows whose problem this is by ten seconds.” Use these text checks:

1. **Opening from two turns.** Using turns 1–2 alone, state: who is involved, what they want or disagree about, and what is at stake. If the two turns do not let a reader answer, rewrite the opening.
2. **Sentence audit (text proxy for speech).** For each sentence, count the words and list the new facts it asks the listener to hold. Flag a sentence with more than one new idea or a long unbroken clause. This is a warning signal, not a measured breath.
3. **Cover the names (call-in only).** Without speaker labels, check whether rhythm, vocabulary and phrasing distinguish the voices. If not, give them different mouths.
4. **Ending, without commentary.** From the final line alone, state the exact decision, picture or callback it leaves. If it only leaves a broad theme or slogan, rewrite the ending.
5. **Continuity check.** List every name, number, relationship and prior event the writer added. Read the script against that list: no conflicts. New detail is welcome; inconsistent detail is not.
6. **Turn shape.** Almost every turn has one job and answers the previous turn (in a call-in). Any two consecutive paragraphs that ignore each other are rewritten.
7. **One-idea check.** Split any sentence that contains more than one new idea or a long unbroken clause. Do not call this a breath measurement; a human or audio check comes later.
8. **No filler.** Remove sentences that repeat what we just heard or exist only to say “well, that’s interesting.” Keep a callback if it adds meaning.

The reviewer calls fail points should_fix and asks for a rewrite. The only hard blockers are contradiction, wrong cast, or a listener being unable to understand the central problem in one hearing. If every should_fix must reject the script, that is a separate change to the three-round policy. **Human/audio gate (outside the LLM):** after legitimate TTS, a person listens once at normal speed and checks for stumbling delivery, odd emphasis, bad timing, or fatigue. An LLM text check cannot stand in for this step.


# 5. News roundups are not call-ins

I checked three actual multi-story newscasts: CNN 5 Things (17 Dec 2026, one anchor plus actualities), CBS News Roundup (14 May 2026, one anchor plus correspondent pieces), and NPR Up First (18 Dec 2026, two hosts with reporter interviews).

Rough transcript counts with speaker labels stripped:

| Transcript | Words | Sentences | Median words / sentence | 90th percentile |
|---|---:|---:|---:|---:|
| CNN 5 Things | 891 | 55 | 16 | 27 |
| CBS News Roundup | 1,266 | 91 | 10 | 28 |
| NPR Up First | 2,253 | 170 | 11 | 28 |

What those newscasts do:

- **They start with the news.** CNN: “Congress has dealt President Donald Trump a rare bipartisan rebuke…” CBS: “Good morning. I’m Steve Kathan. With the CBS News Roundup, President Trump met today in China…” NPR: “I’m Steve Inskeep with Michel Martin, and this is UP FIRST from NPR News.” A short greeting, date or top-story preview is fine; a topic announcement is not.
- **They order by importance, not by a narrative arc.** The lead is the fact. Later items can be much shorter. There is no forced reversal or personal-turn structure.
- **They name the source before the claim.** “Chinese state media says…”, “The White House says…”, “CBS’s Carter Evans reports…”. This is not a conversation between equally informed people.
- **They move with plain signposts.** “Now to Utah, CBS’s Carter Evans reports…”, “Overseas…”, “And the Epstein files weren’t the only issue…”. No three-part arc and no “and in other news.”
- **They close with a sign-off.** “That’s the Roundup. I’m Steve Kathan, CBS News.” / “All right, that’s all for now.” Not a slogan or moral.
- **There are no listener-reaction turns in a single-voice roundup.** A turn in our JSON is only a break in Bob’s copy. The call-in rules (“answer the previous line”, “one move per turn” and reactions) do not belong in the news prompt.

Guides: [News Writing for Television and Radio](https://ask.ifas.ufl.edu/publication/wc193) (one idea per sentence; lead with the important facts; attribution before the claim; active voice; round numbers) and [Media Helping Media’s radio news checklist](https://mediahelpingmedia.org/quick-guides/writing-a-radio-news-script/). Transcripts: [CNN 5 Things](https://us.cnn.com/audio/podcasts/5-things/episodes/5fb72a74-b04d-11f0-a7a7-5f6180dd23a9.pdf), [CBS News Roundup](https://podscan.fm/podcasts/cbs-news-roundup/episodes/05142026-world-news-roundup-1), [NPR Up First](https://www.npr.org/transcripts/nx-s1-6084783).

## Sources I used

- Full transcripts: [Radiolab — Voice](https://radiolab.org/podcast/voice/transcript), [This American Life 870](https://www.thisamericanlife.org/870/transcript), [This American Life 903](https://www.thisamericanlife.org/903/transcript), [Fresh Air — Yiyun Li](https://www.npr.org/transcripts/nx-s1-6000124), [Fresh Air — tech in schools](https://www.npr.org/transcripts/nx-s1-5953878), [Planet Money — Valentines](https://www.npr.org/transcripts/nx-s1-5713954), [Planet Money — data-center debt](https://www.npr.org/transcripts/nx-s1-6044772), [Hidden Brain — Check Yourself](https://www.npr.org/transcripts/642310810), [The Moth — Attachment](https://www.themoth.org/stories/attachment).
- [Intonation Units chapter, Cambridge](https://www.cambridge.org/core/books/rhythms-of-speech-and-language/intonation-units-prosodic-regularity-in-spontaneous-speech-as-a-window-onto-cognitive-dynamics/783A1C4367935F9A09FABBDE90B7149B): ~1 burst/sec, ~5 words, one new idea.
- [Stivers et al. 2009, PNAS](https://www.pnas.org/doi/10.1073/pnas.0903616106): rapid turn transitions across 10 languages.
- [Cambridge Dictionary: discourse markers](https://dictionary.cambridge.org/us/grammar/british-grammar/discourse-markers-so-right-okay), [hedges](https://dictionary.cambridge.org/us/grammar/british-grammar/hedges), [Backchannel Facts](https://www.cs.utep.edu/nigel/bc/), [Stokoe et al. on recipient design](https://elizabeth-stokoe.medium.com/conversation-design-and-conversation-analysis-c2a2836cb042).
- [Ira Glass transcript](https://medium.com/@DanlWebster/ira-glass-on-storytelling-1-of-4-rough-transcript-9bb2dc8e27f7), [DW Akademie six tips](https://akademie.dw.com/en/your-podcast-script-sounds-stiff-youre-probably-writing-for-the-page-not-the-ear-heres-how-to-fix-that/a-76358834), [Libsyn audience research](https://libsyn.com/blog/podcast-listener-retention-research/), [Semafor on AI podcasts](https://www.semafor.com/article/12/11/2025/washington-posts-ai-generated-podcasts-rife-with-errors-fictional-quotes).
- [Blind-control record](script-quality-blind-control.json).

**Limits:** These are long-form shows, not our exact 60-second slot or our TTS. They are descriptive, not universal thresholds. The earlier sample was truncated and is replaced by these complete transcripts. Still test the proposed rules on our own scripts and listeners.
