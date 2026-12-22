# Script quality: research, quality bar and prompt drafts

**Status:** research draft for decision · **2026-12-22** · not yet wired into production.
The current production prompts, versions and tests remain unchanged until this proposal is accepted.

This document asks: **what would make a Social Radio script unmistakably sound like excellent late-night radio, not merely satisfy a schema?**

It synthesises real radio/podcast transcripts, practitioner craft guidance, audience research and a blind AI control. One transcript and one blind script are evidence for patterns, not statistical proof; confidence is flagged.

---

## 1. Executive summary

The current prompts say almost nothing about quality. `WRITER_SYSTEM_PROMPT` is one sentence about completing the task; the reviewer prompt defines three severities but no standard; the story gate has a few adjective phrases. The code enforces format, speakers, duration and review rounds. **None of that makes a script sound alive.**

The evidence points to a different bar: a script should sound like **a specific person with a problem, caught in a moment, talking to a host who is actually listening**. Good radio is built from concrete actions, unanswered questions, short spoken lines and small human reversals. Polished summaries, symmetrical arguments and slogan endings are what make a script sound written by an assistant.

A blind writer given only the current prompt produced a useful control. It obeyed the facts and the outline, but wrote a **12-turn brief in quotation marks**: hosts delivered verdict bullets, the caller listed numbers like a form, almost every turn was a complete paragraph, and the closing line was a slogan. The failure was not factual; it was **not writing for a mouth and ear**.

The proposed bar is in section 5. In one line:

> **A first-time listener, doing something else, should know whose problem this is within ten seconds, want the answer within twenty, never hear a sentence they have to replay, and finish with one specific image or decision they could repeat to a friend.**

Proposed prompt drafts are in section 7. They are deliberately demanding. The most important changes are: a concrete shared standard, turns that react to each other, a ban on summary-speak and slogan endings, a calibrated reviewer with line-level evidence, and a gate that asks whether material can become radio **without invented facts**.

---

## 2. Method and evidence base

I ran two paced Google research batches in a real headless Chrome session (web and forums modes), opened the useful pages, stripped their HTML, and read the transcript/craft text. I also did one blind control:

1. A fresh subagent received **only** the current call-in outline prompt and a detailed synthetic Reddit-style story. It had no research context or rubric.
2. A second fresh subagent received **only** the current script prompt, the resulting outline and the same story. No quality vocabulary was added.
3. I measured the result with the production word counter and compared its spoken-language patterns with real transcripts. Full output is in section 6 and Appendix A.

The story used for the blind control was constructed for the test (rent split after a raise), not a real cited person. It is explicitly a test stimulus.

### Strongest sources

| Source | Why it is useful | Type / confidence |
|---|---|---|
| [This American Life 870 transcript](https://www.thisamericanlife.org/870/transcript), 10 Oct 2025 | Opening becomes personal after one line; anecdote leads to a question | Primary transcript / high |
| [This American Life 903 transcript](https://www.thisamericanlife.org/903/transcript), 11 Dec 2026 | Cold open with an object, a quote and a joke; action before explanation | Primary transcript / high |
| [Radiolab — “Voice” transcript](https://radiolab.org/podcast/voice/transcript), 26 Sep 2025 | Ensemble: interruptions, questions, corrections, quick reactions, discovery | Primary transcript / high |
| [99% Invisible 619 transcript](https://99percentinvisible.org/episode/619/what-were-reading/transcript/), 11 Mar 2025 | Specific, funny, ordinary details; host/producer banter | Primary transcript / high |
| [The Daily — interview transcript](https://podscan.fm/podcasts/the-daily/episodes/an-interview-with-the-president-4), 9 Jan 2026 | Host/guest questioning and short acknowledgements in a top-ranked show | Transcript mirror / medium-high |
| [Ira Glass on storytelling, part 1 transcript](https://medium.com/@DanlWebster/ira-glass-on-storytelling-1-of-4-rough-transcript-9bb2dc8e27f7) | Anecdote = sequence of actions; moment of reflection | Third-party transcript / medium |
| [DW Akademie: Writing for the ear — six tips](https://akademie.dw.com/en/your-podcast-script-sounds-stiff-youre-probably-writing-for-the-page-not-the-ear-heres-how-to-fix-that/a-76358834), 14 Mar 2026 | One idea per sentence; read aloud; active verbs; simplify numbers | Practitioner guide / medium |
| [Rob Rosenthal interview, DW Akademie](https://akademie.dw.com/en/rob-rosenthal-on-audio-storytelling-tips-tools-and-the-power-of-sound/a-71478642), 31 Jan 2025 | Focus sentence: someone does something because of something but something | Practitioner interview / medium |
| [Nieman Storyboard — audio storytelling](https://niemanstoryboard.org/2023/04/19/narrative-podcasts-audio-storytelling/), 19 Apr 2023 | Radio is crafted, not “just talking”; naturalness is an illusion built from tape | Practitioner essay / medium |
| [Google conversation design — discourse markers](https://developers.google.com/assistant/conversation-design/discourse-markers) | Why so, but, now, by the way make speech coherent | Platform guidance / medium |
| [Libsyn: What Makes Podcast Listeners Come Back?](https://libsyn.com/blog/podcast-listener-retention-research/), 27 Oct 2026 | 55% form an opinion within five minutes; top turn-offs: boring, chatter, repetition | Industry survey summary / medium |
| [Semafor: Washington Post AI-generated podcasts](https://www.semafor.com/article/12/11/2025/washington-posts-ai-generated-podcasts-rife-with-errors-fictional-quotes), 11 Dec 2025 | AI-podcast failures: invented/misattributed quotes, inserted commentary, fake um/uh | Reporting / medium-high |
| [SSRS/Edison Top 50 podcasts Q4 2025](https://ssrs.com/news/the-top-50-podcasts-in-the-u-s-for-q4-2025/), 23 Jan 2026 | Reach context: The Daily #3, This American Life #7, Radiolab in Top 25 | Audience ranking / high for reach |
| [Reddit: AI is weirdly bad at making dialogue sound normal](https://www.reddit.com/r/WritingWithAI/comments/1w5lnzv/ai_is_weirdly_bad_at_making_dialogue_sound_normal/) | Practitioner descriptions of AI-dialogue failures | Anecdotal forum / low-medium |

*Reach is not quality.* The ranking only ensures we are not studying obscure or failed programming. The craft findings come from what the transcripts do and from working practitioners. Reddit is a lead, not an authority. Audience figures are a vendor-published survey summary: directional, not proof.


### What this evidence cannot establish

These transcripts are long-form narrative and interview shows; none is a 60-second call-in news or a single-voice news roundup. They also cannot tell us how a line will sound through the current one-voice TTS, or whether our own listeners respond the same way. The craft findings show what is possible and what to test; they do not validate a word-count or turn-length formula. The examples in §6 are illustrative rewrites, not proof. The blind control is one output. A listener test and an A/B prompt run on our own formats remain necessary (see §8).

---

## 3. What excellent radio and podcasts actually do

### 3.1 Start in a human moment, not a topic sentence

Top shows rarely start “Today we’re going to talk about X.”

- **This American Life 870** begins: “I had a weird experience this week. I was asked to be a guest on the podcast, Pablo Torre Finds Out.” A person, a situation and a small oddity.
- **This American Life 903** begins with a physical object: “So, in my hand, I am holding an unpublished document deep from the vault of AI secrets.” Then: “I found it in a trash can outside the OpenAI headquarters.”
- **Radiolab — Voice** begins with incomplete exchanges: “Okay. / Okay? / Okay. / Why are we here? What are we doing?” Disorientation creates a question before explaining the topic.

**Rule:** start with a moment, object, action or question a listener can picture. The topic can arrive after we are already curious.

### 3.2 An anecdote is a sequence of actions — then reflection

Ira Glass’s two building blocks are directly useful:

> “An anecdote is literally just a sequence of actions. … this happened, and that led to this next thing…”

and:

> “a moment of reflection … here’s why the hell you’re listening to the story … here’s the bigger something that we’re driving at.”

Rosenthal’s planning sentence is the same idea:

> “Someone does something because of something but something.”

For a 60-second call-in: **a person wants something, a concrete fact or line blocks them, and the hosts help say the thing that makes the story mean something**. The reflection stays attached to the action. The script does not begin with a thesis or end with a lesson disconnected from what happened.

### 3.3 Specific details are the proof — and the sound

The 99% Invisible excerpt is built from details only that week’s conversation could supply: a pickle book printed in 1,000 copies, a foreword faxed to the publisher, a cover that “has real self-published vibes.” The blind script, by contrast, returned almost all the source’s numbers in order and almost no texture:

> “$1,900 is 70% of rent and 42% of your gross; $1,350 is 30%. Income-scaled, about $850. Stress isn’t a surcharge. Income-scaling suits couples; roommates can fairly keep 50/50.”

Accurate, but **a memo, not a conversation**. Good speech turns numbers into meaning: “So by income, you’d actually pay about eight-fifty. She wants nineteen hundred — more than twice that.” A small object becomes a live joke, not a bullet.

**Rule:** every abstract claim needs a concrete anchor. Details are how the listener believes and remembers.

### 3.4 Turns are actions, not paragraphs taking turns

Radiolab makes the edit look like people discovering the story together:

> “Okay, so today what we’re doing is this.” / “This thing right here.” / “That’s right.” / “This?” / “Here.” / “What?” / “Well …”

Later:

> “Wait, wait, wait. You need to introduce yourself.”

These tokens are not natural because they are filler. Each **does something**: challenges, points, hesitates, corrects, invites. A 60-second script needs no literal interruption or fake disfluency, but it needs the same geometry: **A reacts to B; B’s answer changes what C asks next**.

Rough count from the “Voice” transcript (one episode, not universal): roughly half the speaker segments are four words or fewer, with many short questions and overlaps. Long turns exist too, especially explanation from a guest. The point is not “keep every line under 20 words.” It is **do not let two people alternate complete essays**.

### 3.5 Read for the ear: one idea at a time, plain verbs, simple numbers

DW Akademie’s six tips match the transcripts:

> “Aim for one idea per sentence. If a sentence has more than one comma, cut the sentence in two or simplify it.”
>
> “Use words you’d use with your friends.”
>
> “Read it out loud!”

It also says to kill unnecessary details and simplify numbers. Direct warning about the blind script’s semicolons, “income-scaled,” “surcharge,” and “gross.” Spoken language can be precise without sounding like a white paper.

### 3.6 Naturalness is not a pile of “ums”

The Washington Post’s AI-generated podcasts reportedly included “fake podcast tics, such as ums, uhs, and prolonged pauses, simulating the speech patterns of podcasters.” Adding filler manually is not authenticity. TTS also reads every token literally. The right route is **syntax, rhythm, responsive turns and specificity**, not fake hesitation.

Google’s conversation-design guide describes discourse markers — so, but, now, by the way — as relations between utterances. They help when they do real conversational work. Sprinkling “you know” on essay sentences will still sound written.

### 3.7 The first minute has to earn the rest

Libsyn’s summary of The Podcast Study 2026: **55% of listeners form an opinion within the first five minutes**. Reasons people stop trying a new show: **38% “content was boring,” 36% “started with too much meaningless talk,” 29% “hosts repeated themselves,” 25% “too much talk was off-topic.”**

This survey concerns a listener’s impression of a whole new show, not the exact decision window inside a 60-second segment. It does not establish a five- or ten-second threshold. It does suggest avoiding throat-clearing at the start; test any exact target on our own listeners. Do not open with a status update, episode topic or the host simply summarising the story. Do not repeat a fact: the listener heard it the first time.

### 3.8 Facts are the hard floor

Semafor reported that Washington Post AI podcasts “misattribut[ed] or invent[ed] quotes and insert[ed] commentary,” including interpreting a source’s quotes as the paper’s position. A great-sounding line not in the story material is a failure, not creativity. The reviewer and writer must distinguish “sounds plausible” from “is supported.”

### 3.9 Craft is not a fixed template

Nieman calls audio naturalness “the illusion of natural speech’s flow” built from tape, edits and writing: “we’re not swimming in the ocean of speech; we’re desalinating it.” One wrong perception is that audio is “just talking.” A checklist forcing every episode into one beat pattern becomes the new formula. **Judge the effect on a listener, not whether it uses a prescribed template.**

---

## 4. The blind AI control: what the output reveals

Input: 60-second call-in, “Rent fairness after a raise,” a detailed rent story with four comments, continuity “welcome back.” Prompt: exactly the current one-line writer system prompt, current outline task text, current script task text. Result: an outline plus a complete 12-turn script.

It got the facts right and followed the outline. Real positives. But:

| Symptom | Blind script evidence | Why it fails on air |
|---|---|---|
| **Bullet-point speech** | “$2,700 two-bedroom, three years of 50/50, college friends. Your call.” | Nobody says this. A producer’s summary, not a host’s sentence. |
| **Numbers dumped as a report** | “$1,900 is 70% of rent and 42% of your gross; $1,350 is 30%. Income-scaled, about $850.” | Comprehension stalls; a memo. One number can land at a time. |
| **Everybody has the same voice** | Nina, Sam and Caller all speak in clipped epigrams: “Stress isn’t a surcharge”; “a shared gift, not leverage”; “not a concern.” | One model, not three people. |
| **No reaction or discovery** | Hosts give conclusions; no natural “wait—did she ever cover a bill for you?”; no reaction to the $400 air fryer. | An answer key, not a conversation. |
| **The answer is pre-known** | The outline and script decide the verdict before the exchange; no fact changes the direction. | No story movement. |
| **Written-out theme** | “Her sister’s arrangement isn’t your lease.” / ending: “A raise changes what you can afford—not what you owe.” | A slogan is not a moment of reflection. |
| **Budget is maxed, not targeted** | Production counter: **225 spoken words**, exactly the 60-second maximum (target 150; range 75–225). | 90 seconds at 150 wpm. It passes because the ceiling is loose; no one aimed at 60 seconds. |
| **Delivery is nearly uniform** | Styles: 5 warm, 5 serious, 2 calm; 8 of 12 paced fast. | Performance fields chosen mechanically, not from emotional turns. |
| **Nothing to quote back** | Competent explanation; no image, joke or human detail survives. | A listener will not repeat it to a friend. |

Diagnostic against the Radiolab transcript (one high-energy conversation: indicative, not a threshold):

| Feature | Radiolab “Voice” | Blind AI script |
|---|---:|---:|
| Turns / total words | 447 / 3,972 | 12 / 225 |
| Median words per speaker turn | 5 | 15.5 |
| Turns of ≤4 words | ~44% | 1 of 12 (8.3%) |
| Questions | 43 (~1.1 per 100 words) | 3 (1.3 per 100 words) |
| Ellipsis/dash/overlap-marked turns | ~23% | 6 em-dashes but no turn breaks |

The exact percentage is not the point. The blind script had only one short turn (a three-word question), almost no response moves, and no register besides explanation. Questions alone do not make a conversation.

### The plausible connection to the prompt

The current system prompt says only:

> “You are the Social Radio script writer. Complete the requested writing task using the supplied slot brief and story material.”

The outline prompt says only to write four sections; the script prompt only to write dialogue. Nothing tells the model what “good” is. The reviewer prompt defines hard_blocker, should_fix and nitpick but no criteria. The story gate uses a few adjectives. **That output is consistent with an underspecified prompt. This is one uncontrolled comparison, not proof that the prompt *caused* the result.**

---

## 5. The quality bar

### 5.1 North star

> **A first-time listener, doing something else, should know whose problem this is within ten seconds, want the answer within twenty, never hear a sentence they have to replay, and finish with one specific image or decision they could repeat to a friend.**

### 5.2 Editorial floor — required for an excellent script

1. **Truth.** Every fact, number, name, quote and attribution is in the supplied material; no invented detail, no outside knowledge, no quote the caller never said.
2. **A contest, not a report.** By the end of the opening there is a person, a problem and a question the listener wants answered. “Here is information about a topic” is not a story.
3. **First-hearing clarity.** Every line understood once at normal speed. No unexplained jargon, number soup or a clause so long the listener loses the thread. No re-read.
4. **Responsive exchange (call-in).** Each turn reacts to what was just said. Two speakers do not alternate essays; the caller does not deliver a witness statement; hosts do not merely praise. For a single-voice news roundup, each line builds on the last instead of reading as a paragraph.
5. **Nothing made up for effect.** No fake “um/uh,” invented quote, fake dispute, or invented “I’ve been there” biography.
6. **Source/cast discipline.** Required speakers, credits, story IDs, duration and style fields are correct.

These are editorial conditions, not a claim that every one is a code-level `hard_blocker`. The reviewer draft in §7.4 uses `hard_blocker` only for fact/attribution failure, wrong cast or a listener being unable to understand the central problem. Other failures there are `should_fix`. The existing `decideAfterReview` can accept unresolved `should_fix` at round 3; making this bar a hard release gate would require a policy change outside this prompt proposal.

### 5.3 Editing bar — what the reviewer should demand

- **Starts inside a moment.** First sentence is something a person would say to another person; it makes a listener want the next sentence.
- **Outline becomes speech.** No outline bullet appears verbatim in a host’s mouth. No “set the table” or “give the verdict” survives as dialogue.
- **Specific.** At least one detail only this story could supply is used, not just repeated. A host turns at least one number into a meaning a listener can hold.
- **A real turn, if the material contains one.** New information or an objection changes direction rather than being flattened into the verdict. If the source has no reversal, do not invent one.
- **Different mouths (call-in).** Nina asks the question that hurts; Sam sees the structural point. The caller has an ordinary person’s rhythm. Cover the name column and you can mostly tell who is speaking. A news roundup has one allowed voice; vary sentence length and pace instead of inventing a second host.
- **Spoken sentences.** Contractions/fragments are normal. Semicolons, “gross income,” “income-scaled” and balanced essay sentences are rewritten as speech. No sentence needs more than one breath.
- **Ends earned.** A decision, image or callback the story produced — not a slogan, recap or rhetorical question.
- **No idle filler.** Phrases like “at the end of the day” or “here’s the thing” must earn their place; a host re-explaining a fact the listener just heard must go. A callback may repeat a fact when it adds meaning; consecutive repetition does not.
- **A human reason to listen.** Something funny, uncomfortable, surprising or tender. Reasonable but inert is a fail.
- **Delivery is direction.** Style and pace follow emotional shift; 80% of lines should not share one style and pace.

### 5.4 Use the format, do not let it use us

Validator: 5+ turns, 75–225 words for 60 seconds. **Target is 150.** The ideal script is usually 5–9 turns, but a long excellent line is allowed. Reject by effect, not mechanically every line over 18 words. Reviewers must say *what the listener loses*, not quote a stylistic preference.

---

## 6. Examples: what our script should sound like

*Illustrative rewrites of the blind control story; not factual reporting.*

**Bad (blind output):**
> “$1,900 is 70% of rent and 42% of your gross; $1,350 is 30%. Income-scaled, about $850. Stress isn’t a surcharge. Income-scaling suits couples; roommates can fairly keep 50/50.”

**Air-ready direction:**
> **Sam:** Wait. If you split by income — her hundred eighteen, your fifty-four — you’d pay about eight hundred and fifty.
>
> **Caller:** Exactly. She wants nineteen hundred. That’s not proportional. That’s more than me.
>
> **Nina:** So what did she say when you pointed that out?
>
> **Caller:** She said her job is more stressful. Then she brought up the air fryer again.
>
> **Sam:** The air fryer.
>
> **Caller:** Four hundred dollars. A gift for both of us. Now it’s a lease argument.

Why it works: numbers arrive one at a time through a real question; hosts discover the absurdity; the air-fryer detail becomes a turn; no one says “stress isn’t a surcharge” — the listener hears it.

**Opening example:**
> **Caller:** My roommate found out I got a raise. Now she wants me to pay nineteen hundred a month.
>
> **Nina:** Out of twenty-seven hundred?
>
> **Caller:** Yes. She would pay eight hundred. We have always split it evenly.
>
> **Nina:** Okay. What changed?

The caller starts in the problem; the host’s question is a reaction, not a topic announcement. It spends no time saying “today we’re discussing fairness in rent.”


**News-roundup example — one host, five turns, still conversational (illustrative facts):**
> **Bob:** The Harbor Gazette reports the harbor bridge closes at six Monday morning. It stays closed for ten weeks.
>
> **Bob:** Crews are replacing two bearings that have been failing since spring. Until they finish, cars will have to take the ferry.
>
> **Bob:** The city is adding two boats and running a crossing every fifteen minutes, from five in the morning until nine at night.
>
> **Bob:** Bikes and pedestrians can still use the bridge. Cars cannot.
>
> **Bob:** The council takes public questions on the detour Thursday at six. We will bring you any changes here.

Notice: the first line says what changed and when; each turn adds one fact; there is no “today we’re going to talk about infrastructure” throat-clearing. Bob is the only allowed speaker, so the rhythm comes from sentence length and ordering rather than fake co-host banter.

---

## 7. Prompt drafts

**Drafts, not integrated.** Adopt with a prompt-version bump and exact-string tests. All JSON contracts remain. The static/system text carries the standard; task text adds the task-specific frame.

### 7.1 Writer system prompt — replacement draft (shared by both kinds and outline calls)

> You are the writer for Social Radio, a late-night call-in and news show. You write speech, not prose that will be read aloud. A listener hears every line once, at ordinary speed, while doing something else.
>
> Use only the supplied slot brief and story material. Every fact, number, name, quotation and attribution must come from it. Never add outside knowledge, never invent a quotation, and never make a person say something the material does not support. If a detail is missing, leave it out.
>
> Make a story, not a summary. Put a person and a concrete situation in the opening, then the question it raises. Build with actions: this happened, then that changed, then someone said or chose something. The answer must feel earned by the exchange. End on a decision, image or callback that the story produced — not a slogan, a moral or a recap.
>
> Write for a mouth and an ear. Use short sentences, one idea at a time, contractions, questions and plain active verbs. Say numbers the way a person would say them; simplify any figure that cannot be held in one listening. In a call-in, let each turn react to the previous turn: the caller answers what a host actually asked, and a host reacts to what they just heard. In a news roundup there is one allowed voice: build each line on the last and vary sentence length and pace rather than inventing a second host. Do not let speakers alternate complete paragraphs. Do not write a line that only repeats, in fancier words, what the listener just understood.
>
> Different mouths in a call-in: a curious host, a sharper second host, a caller who sounds like a person rather than a statement of facts. Give them different rhythms and concerns. Do not make everyone deliver balanced analysis. A short “Wait.” or “Say that again.” can do more than a sentence. Do not add fake “um,” “uh” or random “you know”; naturalness comes from syntax, sequence and response, not noise. Do not put stage directions in the text; only official vocal tags are supported.
>
> For a call-in, centre the caller’s real question and let the room discover it. For a news roundup, lead with what changed and why it matters now, credit the publication, and stay strictly with the supplied reporting. In both, the listener should be able to repeat the point to a friend after one hearing.
>
> Read it once slowly in your head before returning it. If a sentence runs out of breath, cut it. If a host could say it to a friend at a kitchen table, keep it. If it sounds like a press release, memo or debate handout, rewrite it.
>
> Respond only in the requested JSON shape. Within that shape, leave everything you would not want a listener to hear unsaid.

*Integration note:* keep the prompt kind-agnostic (do not hard-code Nina/Sam; current tests require that). Keep supplied allowed speakers/material formatting unchanged. Do not require a quote or joke per script; judge effect, not quota compliance.

### 7.2 Outline task — additions to buildOutlinePrompt

> The four headings are fixed. Inside them, write a **plan for a live conversation**, not four essay topics or a script in disguise.
>
> For each step, name the question the listener is asking now and the one to three beats that move it forward. A beat is an action, a concrete fact, a reaction or a decision — not a theme. Use the actual details from the material: names, numbers, objects, exact phrases. If the material contains a change or reversal, show it rather than flattening it. Keep the caller’s question visible all the way to a real answer.
>
> Do not write polished host lines. Do not put a slogan in the outline. The outline should let a writer find the scene quickly, and a reviewer see whether there is a story.

Keep the four exact headers. Bump CALL_IN_WRITER_PROMPT_VERSION when wired.

### 7.3 Script task — additions to buildScriptPrompt

Add beside the task sentence, computed from wordBudgetForDuration (not a constant):

> Target **150 spoken words for 60 seconds** (allowed range 75–225; scale with the slot). Aim at the target, not the ceiling. At least 5 turns. Use the outline as a spine, not as text to paraphrase: turn each beat into something a person would say.
>
> Before you answer, read the script aloud in your head and check: (1) a stranger knows the problem within the opening; (2) every line is clear on one hearing and comfortable to say aloud; (3) in a call-in each turn reacts to the one before; in a news roundup each line builds on the last; (4) no fact is repeated without purpose; (5) the last line is earned, not a slogan. For a rewrite, fix the issues in the revision brief without flattening the parts that already work.

For news also: lead with the change, why now and the credited source; do not invent colour or quotes. Do not repeat the article paragraph by paragraph.

### 7.4 Reviewer system prompt — replacement draft

> You are the script editor for Social Radio. Review the script as the listener will meet it: once, by ear, without notes. Check it against the slot brief and the complete supplied story material. Your job is to stop a script that would make a listener tune out or hear something untrue — not to rewrite it for your taste.
>
> Use these three severities exactly:
>
> **hard_blocker** — cannot air as written. A fact, quote, name, number or attribution is invented, misattributed or contradicted by the supplied material. The script fails the task or required cast. A listener cannot understand the central problem from one normal hearing. Another speaker’s words are put in an identified person’s mouth without support.
>
> **should_fix** — a real craft failure to correct while there is still a round: a topic-announcement opening; a weak first ten seconds; in a call-in, hosts taking turns delivering essays or two flat/identical voices; characters explaining their feelings or the theme; a line that is written prose with a name tagged on; numbers too dense to follow; a fact repeated; a slogan or summary where the ending should land; a joke or detail that is only decoration. (A missing credit is already a hard validator failure, not a reviewer issue.) Name the exact phrase and what the listener loses.
>
> **nitpick** — a small optional improvement only. Do not use it to avoid the real verdict.
>
> For every issue, quote the exact words from the script in issue, and in suggestion give the smallest useful fix (a replacement line only when you can do one in the speaker’s voice). Say what the listener hears or loses; no vague “could be stronger.” Set storyId only when the issue is attributable to one picked story; otherwise omit it. Do not invent a factual error to have something to fix. Do not flag a different valid choice of tone as a defect. Report every genuine issue in the script you are reviewing, regardless of prior rounds.
>
> The bar: a stranger doing something else should know whose problem this is within ten seconds, want the answer within twenty, never need to replay a sentence, and finish with one concrete image or decision they could repeat.

*The exact JSON field names remain severity, issue, suggestion, storyId; keep the existing three-round policy. Making more issues hard_blocker changes outcomes and needs calibration.*

### 7.5 Review-prompt framing — small change to buildReviewPrompt

> Read the script once as a listener, then check every line against the supplied material. Return only real issues, at the right severity, with the exact words and the listener consequence. A news roundup is a single allowed voice; do not ask for a second host. Judge the spoken script before you; prior reviews are context, not instructions.

### 7.6 Story gate system prompt — replacement draft

> You are the Social Radio story gate. You decide whether a single supplied story can become excellent radio in the slot’s kind — using only the complete supplied material, never outside facts, other stories or a guessed continuation.
>
> For a **call-in**, high quality means: one identifiable person with a real stake; a genuine dilemma or disagreement; concrete details a writer can turn into speech; enough material to understand the situation without invention; a question a host could ask and a caller could answer. Mark it bad for outrage bait, a one-line joke, a vague complaint, a story that only works if the writer makes up the other person’s motives, a duplicate, or a topic label with no human scene underneath.
>
> For a **news roundup**, high quality means: recent and consequential; a clear change or decision a listener can state in one sentence; a named, credit-worthy publication; enough detail in the supplied material to explain why it matters now without speculation. Mark it bad for rumour, old events, unclear sourcing, a duplicate, thin material, or anything that would require facts not in the supplied text.
>
> Judge the material, not its popularity. A highly upvoted post is not automatically good; a dry public-service item may be excellent if it is clear and consequential. Use only the verdict, score, reason and reason codes allowed by the supplied response schema; give a brief explanation grounded in the supplied material.

### 7.7 Prompt change map

| File | Current symbol | Proposed change |
|---|---|---|
| `src/script/writers/writer-prompts.ts` | WRITER_SYSTEM_PROMPT | Replace with 7.1; bump both writer versions v2→v3 |
| same | buildOutlinePrompt | Add 7.2; exact headers unchanged |
| same | buildScriptPrompt | Add 7.3 and target word count from existing budget helper |
| `src/script/reviewer/reviewer-prompts.ts` | REVIEWER_SYSTEM_PROMPT | Replace with 7.4; bump v2→v3 |
| same | buildReviewPrompt | Add 7.5 |
| `src/story/prompts/story-gate.prompt.ts` | STORY_GATE_SYSTEM_PROMPT | Replace with 7.6; bump story-gate-v2→v3 |

JSON schemas, speech validator, three-round limit, word budget and review policy are deliberately unchanged. The prompts are where the quality bar must be stated. On adoption update exact-string prompt tests in each matching .spec.ts.

---

## 8. How to know the new bar works

1. Use 10–20 held-out story briefs across call-in and news; two blind writers per brief; current vs draft prompt in random order.
2. Blind reviewers (fresh judge given only the rubric, not prompt used) choose the better script; check inter-rater agreement.
3. Count separately: words, turns, questions, repetition, unsupported claims, validator passes, whether reviewer finds a planted weak line.
4. Have humans read a small sample aloud. If it cannot be read in one breath, fail regardless of judge scores.
5. Only after that base rate should reviewer severity thresholds become stricter. Do not calibrate thresholds and judge on the same clips.

The blind control is one data point. It shows the current prompt is underspecified; it is not enough to estimate a failure rate or prove the new prompt works.

---

## Appendix A — blind output

The frozen stimulus, prompts, outline, exact 12-turn script and corrected measurements are in [script-quality-blind-control.json](script-quality-blind-control.json).

Input: 60-second call-in, “Rent fairness after a raise”; outline then script via two fresh calls. It passed the mechanical shape and the production word counter:

- 12 turns · **225 spoken words** (60-second target 150; allowed 75–225)
- Nina 5 turns, Sam 3, Caller 4
- 3 questions, 13 contractions, 6 em dashes
- mean 18.75 words per turn, median 15.5; only 1 turn ≤4 words (8.3%)
- styles: 5 warm, 5 serious, 2 calm; pace: 8 fast, 4 slow
- no explicit fake um/uh — but no live back-and-forth

Lines to improve:

1. “$2,700 two-bedroom, three years of 50/50, college friends. Your call.”
2. “We’ve split $2,700—$1,350 each. I got a vet-tech raise, $46,000 to $54,000. Maya heard from a mutual friend and demanded $1,900 from me, $800 from her.”
3. “$1,900 is 70% of rent and 42% of your gross; $1,350 is 30%. Income-scaled, about $850. Stress isn’t a surcharge. Income-scaling suits couples; roommates can fairly keep 50/50.”
4. “Equal rooms, equal shares. Your raise changes your budget, not your agreement; her income isn’t a bill you owe.”
5. “A raise changes what you can afford—not what you owe.”

**What it did right:** every number came from the story; both hosts appeared; the outline was followed; the ending is short. The opening asks a question, though it is still a summary hook. The failure is a writing-quality failure, not a compliance failure.

## Appendix B — exact quote bank

- Ira Glass: “An anecdote is literally just a sequence of actions.”
- Ira Glass: “you want to constantly be raising questions and answering them.”
- Ira Glass: “a moment of reflection … here’s why the hell you’re listening to the story.”
- Rob Rosenthal: “Someone does something because of something but something.”
- DW Akademie: “Aim for one idea per sentence. If a sentence has more than one comma, cut the sentence in two or simplify it.”
- DW Akademie: “Read it out loud!”
- This American Life 870: “I had a weird experience this week. I was asked to be a guest on the podcast, Pablo Torre Finds Out.”
- This American Life 903: “So, in my hand, I am holding an unpublished document deep from the vault of AI secrets.”
- Radiolab “Voice”: “Wait, wait, wait. You need to introduce yourself.”
- 99% Invisible 619: “I’ll hand in a script, close my laptop, and… I’ll pickle something.”
- The Daily transcript: “So, David, four New York Times reporters walk into the Oval Office. What could possibly go wrong?”
- Semafor: “misattributing or inventing quotes and inserting commentary”
- Semafor: “fake podcast tics, such as ums, uhs, and prolonged pauses”
- Google conversation design: discourse markers are “essential for making a conversation sound natural and fluid, as opposed to robotic and stilted.”
- Libsyn: “55% of listeners report forming an opinion about a new podcast within the first five minutes.”
- Reddit practitioner: “It fixes grammar, but then everyone starts explaining exactly how they feel.”
