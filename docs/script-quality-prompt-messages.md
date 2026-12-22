# Full prompt messages — generated from the real builders

_Generated 2026-12-22. Source: the real prompt builder functions; input: the synthetic blind-control story in [script-quality-blind-control.json](script-quality-blind-control.json). This is not factual reporting. No text below is trimmed._

One model call gets two text blocks: the **system instructions** (the job and its rules) and the **user message** (today’s slot, story, task and state). The response schema is sent separately by the structured-output API; it is not in these strings.

## What the user message can contain

- **Always:** the task, `=== SLOT BRIEF ===`, `=== ALLOWED SPEAKERS ===`, and `=== COMPLETE PICKED STORY MATERIAL ===` (full post/article, every comment, link snapshot and media metadata).
- **Call-in outline:** the four exact step labels and their instructions, after the story. Optional: a repair note.
- **Call-in dialogue:** `=== SPOKEN LENGTH AND CHECKS ===`, then the outline.
- **News script:** the same length/check block, but no outline.
- **Rewrite:** `=== CURRENT DRAFT ===` and `=== REVISION BRIEF ===` instead of only the first-pass outline/task. A rejected answer adds a repair note beginning “Your previous answer was rejected:”.
- **Reviewer:** the kind-specific opening line, slot/story material, `=== SCRIPT TO REVIEW ===`, `=== PRIOR REVIEWS ===`, and the closing reminder.
- **Story gate:** the story material and the gate prompt; no slot brief, because it runs before a slot writer call.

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
Target 150 spoken words for 60 seconds (allowed 75-225; scale by duration). Aim at the target, not the ceiling. Use the outline as a spine, not as words to copy.

Before answering, check: from the first two turns, a reader gets who is involved and what the problem is; each sentence carries one new idea; in a call-in each turn answers the one before, and in a news roundup each line builds on the last; no fact is repeated without purpose; the ending is earned.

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


Lead with what changed and why it matters now. Name and credit the publication, then give the clearest details in order. Use short spoken sentences and concrete details; connect items with a natural change of thought, not “and in other news.” Expand a thin item with plausible context that fits the report. One voice only: do not invent a co-host. Do not repeat the same fact or end with “that’s the news.” End on a clear fact, decision or picture from the reporting.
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
Target 150 spoken words for 60 seconds (allowed 75-225; scale by duration). Aim at the target, not the ceiling. Use the outline as a spine, not as words to copy.

Before answering, check: from the first two turns, a reader gets who is involved and what the problem is; each sentence carries one new idea; in a call-in each turn answers the one before, and in a news roundup each line builds on the last; no fact is repeated without purpose; the ending is earned.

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

This is a single-voice news roundup with Bob as the only allowed speaker. Lead with what changed and why it matters now; check the publication credit and that each item follows clearly from the last. Do not ask for a second host.


The story material is a starting point. A writer may add plausible details, context, lines, comparisons and small scenes. Do not flag an addition merely because it is not in the material. Flag it when it contradicts the material or another line, changes a name, number or relationship, or feels false to the story’s voice.

Use exactly three severities:
hard_blocker: cannot air as written — a contradiction of a supplied fact or an earlier line, the wrong cast, or a listener cannot understand the central problem from one hearing.
should_fix: a real craft failure — a topic-announcement opening; a weak first ten seconds; in a call-in, hosts taking turns giving essays or two identical voices; characters labelling their feelings or the theme; a line that is written prose with a name attached; too many numbers to follow; a fact repeated; a slogan where the ending should land; a detail that does nothing; an addition that is bland or off-tone.
nitpick: a small optional improvement only.

For every issue, quote the exact words from the script in issue, and give the smallest useful suggestion in suggestion. Set storyId only when one picked story is the cause; otherwise omit it. Do not invent an error to fill the review. Report every genuine issue, regardless of prior rounds.

Check the text for one-pass listening: a turn should do one thing; the next line should answer it; short reactions are welcome; a sentence should carry one new idea rather than several; softeners and linking words are fine when real; no fake “um/uh”; nobody dominates a multi-person exchange.


Opening check: from turns 1–2 alone, what changed and why should a listener care? Ending check: what exact decision, picture or fact from the reporting does the last line leave? If only a topic label is left, the ending needs work.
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
