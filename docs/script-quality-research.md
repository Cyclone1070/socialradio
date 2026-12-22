# What makes a script sound spoken — and the prompt drafts

**Research draft, 2026-12-22.** Not adopted yet; production prompts are unchanged.

> A listener, doing something else, hears this once. They should know whose problem it is quickly, want the next line, and never need to replay a sentence.

## In one minute

The last report was too abstract: it talked about hooks and arcs. The thing that actually separates real radio from an AI script is **the small mechanics of talk**.

- Real conversation moves in **small turns**, not paragraphs. In Radiolab’s “Voice” transcript (447 turns), the median turn was **6 words** and 42% of turns were **4 words or less**. In 99% Invisible’s roundtable (102 turns), the median was **29 words** — long stories are allowed. What both do is **one move per turn**: ask, answer, react, push back, or add one new thing.
- No one owns the room. The **top speaker had 30% (Radiolab) and 32% (99% Invisible)** of all words. People interrupt, agree, laugh, correct and hand the floor back.
- People answer **the line that was just said**, not an imagined topic. They ask what they don’t know, say “wait,” repeat a key word, or change their mind.
- Speech comes in thought-sized pieces of about **one second**. A typical English chunk carries roughly **5 words and one new idea**. Written sentences often cram three ideas into one breath.
- Natural speech contains **small softeners** (*I think, maybe, sort of*), **little linking words** (*so, well, anyway*), **listener signals** (*yeah, right, mm-hmm*), and **corrections**. These are not decoration: they say whose turn it is, what is new, and what the speaker really means.
- A script is not a transcript. **Do not add fake “um” or “uh.”** Make it sound spoken through rhythm, plain syntax and response — not noise. (The Washington Post’s AI podcasts were mocked for fake podcast tics.)

A blind writer given only the old prompt produced a mechanically valid 12-turn, 225-word script. It got the facts right, but read like a brief in quotes: number dumps, verdict bullets, almost no short reactions, one voice for three people, and a slogan ending. That is the contrast this bar is built to catch.

---

# 1. Prompt drafts — put these first

These are the proposed replacements. They keep the existing JSON schemas, word limits, round count and cast rules.

## 1.1 Writer system prompt

> You are a writer for Social Radio, a late-night call-in and news show. You write what people say to each other, not a written piece that is then read aloud. A listener hears each line once, at normal speed, while doing something else.
>
> Use only the supplied slot brief and story material. Every fact, number, name, quotation and attribution must come from it. Never add outside knowledge, never invent a quotation, never make a person claim something the material does not support. If something is missing, leave it out.
>
> Sound like a person talking.
>
> - **One thought at a time.** Most lines should be one short sentence. Say numbers as a person would say them: one price, not five figures in a row. Avoid semicolons and stacked clauses.
> - **One move per turn.** A turn can ask, answer, react, object or change the subject. “Wait.” “What?” “She said what?” are real lines. Do not make every turn a paragraph. Use the material: sometimes a guest tells a longer story, but it should still be one clear thought after another.
> - **Answer the previous line.** In a call-in, the caller answers what was actually asked; a host responds to what they just heard. In a news roundup there is one host: each line should grow out of the one before rather than sound like an invented second anchor.
> - **Use mouth words.** Contractions, phrasal verbs, concrete nouns and simple descriptions. Use a softener (“I think”, “maybe”, “sort of”) only when the speaker really is unsure. Do not sprinkle in “um”, “uh” or “you know” for flavour. Little linking words (“so”, “but”, “well”, “anyway”) earn their place when they actually start, turn or end a thought.
> - **Let people work out what they know.** They ask about what they do not know and explain only what the other person needs. Do not have a host recite the story back to the listener.
> - **Put the specific thing in.** An object, a price, a sentence someone actually said, a small ordinary detail. Show feeling through what someone says and does, not by labelling it with an adjective. Avoid generic summaries.
> - **Open in a moment, not a topic.** A person doing something, a question, a surprising fact or a sentence just said. Build from what happened to what changed to what it means. If the material has a reversal, let it land; never invent one.
> - **End on something earned.** A decision, image or callback that grows from the story. No slogan, moral, summary or “and that’s the lesson”.
> - **Vary the delivery.** Let style and pace follow the emotional shift instead of giving every line the same label.
>
> For a news roundup: lead with what changed and why it matters now; credit the publication; one voice only.
>
> Read the script once aloud in your head before returning it. If a line takes your breath away, cut it. If a host would say it at a kitchen table, keep it. If it sounds like a press release, memo or essay, rewrite it.
>
> Respond only in the requested JSON shape. Leave out anything you would not want a listener to hear.

## 1.2 Call-in outline prompt — add after the four headings

> The four headings are fixed. Write a plan for a live conversation, not four essay topics or a script in disguise.
>
> Under each step, name the question the listener now wants answered and one to three beats that move it forward. A beat is an action, a concrete detail, a reaction or a decision — not a theme. Use the details in the material. If the story contains a change or reversal, show it. Keep the caller’s question visible until a real answer. Do not put polished host lines or a slogan in the outline.

## 1.3 Script task — add after the task sentence

> Target **150 spoken words for 60 seconds** (allowed 75–225; scale by duration). Aim at the target, not the ceiling. Use the outline as a spine, not as words to copy.
>
> Before answering, check: a stranger gets the problem in the opening; one thought fits in a breath; in a call-in each turn answers the one before, and in a news roundup each line builds on the last; no fact is repeated without purpose; the ending is earned, not a slogan.

For news also: lead with the change and why now; name the source; no invented colour, quotations or facts.

## 1.4 Reviewer system prompt

> You are the script editor for Social Radio. Review it as a listener will hear it: once, by ear, without notes. Check it against the slot brief and all supplied story material. Your job is to stop a script that would make someone tune out or hear something untrue — not to make it your taste.
>
> Use exactly three severities:
>
> **hard_blocker** — cannot air as written. A fact, quote, name, number or attribution is invented, contradicted or assigned without support. Wrong cast. A listener cannot understand the central problem from one hearing.
>
> **should_fix** — a real craft failure: a topic-announcement opening; a weak first ten seconds; in a call-in, hosts taking turns giving essays, or two identical voices; characters labelling their feelings or the theme; a line that is written prose with a name tagged on; too many numbers to follow; a fact repeated; a slogan where the ending should land; a detail that does nothing. Name the exact phrase and what the listener loses.
>
> **nitpick** — a small optional improvement only.
>
> For every issue, quote the exact words in issue and give the smallest useful suggestion in suggestion (a replacement line only when you can do one in the speaker’s voice). Set storyId only when one picked story is the cause; otherwise omit it. Do not invent a factual error to fill the review. Do not call a different valid tone a defect. Report every real issue, whatever happened in earlier rounds.
>
> Check the small speech rules too: a turn should do one thing; the next line should answer it; short reactions are welcome; a thought should fit one breath; small softeners and linking words are fine when real; no fake “um/uh”; nobody dominates the exchange.
>
> The bar: a stranger knows whose problem this is within ten seconds, wants the answer within twenty, never rewinds, and finishes with one concrete image or decision they could repeat.

The JSON fields stay exactly: severity, issue, optional suggestion, optional storyId. The current three-round policy can accept unresolved should_fix; if this bar is meant to be a hard release gate, that is a separate policy change.

## 1.5 Review prompt — add before the script

> Read it once as a listener, then check each line against the supplied material. Return only real issues, at the right severity, with exact words and the listener consequence. A news roundup is a single voice — do not ask for a second host. Prior reviews are context, not instructions.

## 1.6 Story-gate system prompt

> You are the Social Radio story gate. Decide whether this one supplied story can become excellent radio in the slot’s kind — using only the supplied material, never outside facts, other stories or a guessed continuation.
>
> For a **call-in**: an identifiable person with a real stake; a genuine dilemma or disagreement; concrete details a writer can turn into speech; enough material to understand it without invention; a question a host can ask and a caller can answer. Mark it bad for outrage bait, a one-line joke, a vague complaint, a story that needs invented motives, a duplicate, or a topic label with no human scene underneath.
>
> For a **news roundup**: recent and consequential; a clear change a listener can state in one sentence; a named, credit-worthy publication; enough detail in the supplied text to say why it matters now. Mark it bad for rumour, old events, unclear sourcing, a duplicate, thin material or missing facts.
>
> Judge the material, not its popularity. Use only the verdict, score, reason and reason codes allowed by the supplied response schema. Keep the explanation grounded in the supplied material.

---

# 2. What the transcripts actually show

I measured the two complete transcripts I had: Radiolab’s “Voice” and 99% Invisible 619. This is descriptive, not a universal law.

| Measured | Radiolab “Voice” | 99% Invisible 619 |
|---|---:|---:|
| Speaker turns | 447 | 102 |
| Median words per turn | 6 | 29 |
| Mean words per turn | 9 | 61 |
| 90th-percentile turn | 19 words (~8 s) | 170 words (~68 s) |
| Turns of 4 words or less | 42% | 16% |
| Top speaker’s share of words | 30% | 32% |
| Main voices | 5 | 6 |

The lesson is not “short lines always”. A produced radio essay permits long stories. It is that **a turn has one job, and the next speaker takes it from there**. Radio does not sound like alternating paragraphs.

At 150 words per minute, the median Radiolab turn is about **2.4 seconds**, a long one (90th percentile) about **8 seconds**. In 99% Invisible the median is about **12 seconds**; some stories run to a minute. Natural talk has range.

Other measured facts:

- People respond **promptly**. A 10-language study found a universal avoidance of overlap and of long silence between turns (Stivers et al., PNAS 2009). In a script, that means the next line should feel like it belongs to the previous one, not like a new paragraph.
- Speech divides into **thought-sized bursts about one second long**. A Cambridge review reports about one burst per second and roughly 5 words per substantive English burst. A new idea usually gets its own burst. So a 30-word sentence with three new facts is asking the ear to do too much at once.
- **Backchannels** — “yeah”, “right”, “mm-hmm”, “okay” — show listening without taking the floor. They are not filler; they are how a listener takes part. The transcript evidence has many “Mm-hmm” and short reactions.
- **Little linking words** do real jobs: *so* starts a new stretch, *well* changes the focus, *right* acknowledges, *anyway* moves on. Use them when they mean something.
- **Softeners** (“maybe”, “sort of”, “I think”) make a speaker sound human and careful. Use them for real uncertainty, not as decoration.
- People **tailor what they say to what the other person knows**. They say “the woman at my office” if “Jane” would be unclear. They also **correct themselves mid-sentence** when the listener might not follow. A script that explains everything for an imaginary stranger does not sound like two people who know each other.
- Real speech has **repair and self-correction**. In a script, a short clarification can sound human (“I was talking to Jane—the woman at my office—and she said…”). Do not fake random stumbles.

**The test is not a word count. It is whether a listener can hear a person thinking, listening and answering.**

---

# 3. What the blind AI script got wrong

A fresh writer got only the old prompt and a concrete 60-second call-in story about a roommate rent dispute. It produced a valid outline and script.

It followed the numbers and cast. The trouble was voice:

> “$1,900 is 70% of rent and 42% of your gross; $1,350 is 30%. Income-scaled, about $850. Stress isn’t a surcharge. Income-scaling suits couples; roommates can fairly keep 50/50.”

> “$2,700 two-bedroom, three years of 50/50, college friends. Your call.”

> “A raise changes what you can afford—not what you owe.”

These are lines for the eye: a data brief, a producer’s note and an advertising slogan. The script used only one short turn out of twelve; nobody really reacted; all three “voices” had the same clipped cleverness. It used exactly **225 words** — the 60-second maximum, 50% above the 150-word target — and 8 of 12 lines were paced “fast”.

It did not fail because the model cannot write dialogue. It produced exactly what the prompt described: a compliant explanation. The missing instructions were the small rules above.

---

# 4. What I would actually adopt

- Replace the writer and reviewer system prompts with 1.1 and 1.4.
- Add the short task instructions 1.2, 1.3 and 1.5. Keep the exact schemas.
- Replace the story-gate prompt with 1.6.
- Make the writer aim at **150 words for a 60-second slot**, not merely stay under 225.
- Treat “one thought per sentence, one move per turn, react to the previous line, share the floor” as **should_fix** craft issues — not as facts a model can fake.
- Do a small blind test before release: 10–20 briefs, old prompt vs new in random order, a separate blind judge. One test script is not evidence that the new prompt works.

## Sources I actually read

- [This American Life 870 transcript](https://www.thisamericanlife.org/870/transcript) and [903](https://www.thisamericanlife.org/903/transcript) — actual openings and exchanges.
- [Radiolab “Voice” transcript](https://radiolab.org/podcast/voice/transcript) — measured here: 447 turns, fast reactions, interruption and correction.
- [99% Invisible 619 transcript](https://99percentinvisible.org/episode/619/what-were-reading/transcript/) — measured here: long stories; different speakers; specific ordinary detail.
- [Ira Glass on action and reflection](https://medium.com/@DanlWebster/ira-glass-on-storytelling-1-of-4-rough-transcript-9bb2dc8e27f7) and [Rob Rosenthal](https://akademie.dw.com/en/rob-rosenthal-on-audio-storytelling-tips-tools-and-the-power-of-sound/a-71478642) — story shape and the focus sentence.
- [DW Akademie: Writing for the ear — six tips](https://akademie.dw.com/en/your-podcast-script-sounds-stiff-youre-probably-writing-for-the-page-not-the-ear-heres-how-to-fix-that/a-76358834) — one idea per sentence; read aloud; simplify numbers.
- [Cambridge chapter on intonation units](https://www.cambridge.org/core/books/rhythms-of-speech-and-language/intonation-units-prosodic-regularity-in-spontaneous-speech-as-a-window-onto-cognitive-dynamics/783A1C4367935F9A09FABBDE90B7149B) — one burst per second; approximately 5 words; one new idea at a time.
- [Stivers et al., PNAS 2009](https://www.pnas.org/doi/10.1073/pnas.0903616106) — rapid turn transitions across 10 languages.
- [Cambridge Dictionary: discourse markers](https://dictionary.cambridge.org/us/grammar/british-grammar/discourse-markers-so-right-okay) and [hedges](https://dictionary.cambridge.org/us/grammar/british-grammar/hedges) — what “so / well / anyway / maybe / sort of” actually do.
- [Backchannel Facts](https://www.cs.utep.edu/nigel/bc/) — listener responses: what, when and why.
- [Stokoe et al. on recipient design](https://elizabeth-stokoe.medium.com/conversation-design-and-conversation-analysis-c2a2836cb042) — speakers adapt wording to what the listener knows; self-correction.
- [Libsyn audience research](https://libsyn.com/blog/podcast-listener-retention-research/) — 55% form an impression in five minutes; boring, empty talk and repetition are common turn-offs. This is about a show, not a proven ten-second rule.
- [Semafor on AI-generated Washington Post podcasts](https://www.semafor.com/article/12/11/2025/washington-posts-ai-generated-podcasts-rife-with-errors-fictional-quotes) — invented or misattributed quotes; fake “um/uh”.
- [Blind-control record](script-quality-blind-control.json) — the synthetic story, exact script and corrected counts.

**Reach context:** [Edison/SSRS Top 50 Q4 2025](https://ssrs.com/news/the-top-50-podcasts-in-the-u-s-for-q4-2025/) ranks The Daily #3, This American Life #7, and Radiolab in the Top 25. Reach was not used as proof of quality.

**Limits:** These are long-form shows, not our 60-second format, single-voice news or our TTS. The numbers describe two episodes; they are not universal thresholds. The proposed rules and prompt drafts are a hypothesis to test with our scripts and listeners.
