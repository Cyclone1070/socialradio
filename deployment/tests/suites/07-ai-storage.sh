#!/bin/sh
set -e

. /scripts/lib/common.sh

get_admin_token
TOKEN=$ADMIN_TOKEN
MOCKS_URL="${MOCKS_URL:-http://mocks:4010}"
RSS_URL="${RSS_FEED_URL:-http://rss-mock:4013/feeds/news.xml}?ns=07"
ensure_base_fixtures

control() {
  req POST "$MOCKS_URL/__control" -H "Content-Type: application/json" -d "$1"
  [ "$STATUS" = "200" ] || fail "mock control $1 returned HTTP $STATUS: $BODY"
}

control '{"reset":true}'

echo ""
echo "=== Section 7: Script Generation, Review Loop, Voice Storage & Aired Stories ==="

echo "45. Seed a Reddit call-in source and prepare approved stories"
SUFFIX=$(date +%s)
SEED_SUB="tier1_callin_seed_$SUFFIX"
SEED_SUB_ID=$(psql_run -q -t -A -c "
  INSERT INTO subreddit (name, last_scraped_at)
  VALUES ('$SEED_SUB', now())
  RETURNING id;
")
[ -n "$SEED_SUB_ID" ] || fail "failed to seed a Reddit source"
psql_run -c "
  INSERT INTO post (subreddit_id, reddit_id, title, body, score, author, kind, reddit_created_at)
  VALUES
    ('$SEED_SUB_ID', 'tier1_callin_post_1_$SUFFIX', 'The deposit was never protected by my landlord', 'I paid a deposit and later found it was never placed in a protection scheme. The agent says it was an administrative mistake, but I have the transfer receipt and no certificate. What should I do first? I have messages with the letting agent, the original tenancy agreement, and the bank statement showing the full amount left my account. The agent has now stopped replying to my emails as well, and I am worried the deadline for making a complaint will pass while I am still waiting for a proper answer from anyone involved in the letting. I also have a written timeline and copies of the messages, receipts and photographs, so I can explain exactly what happened and when.', 420, 'tenant_one', 'text', now()),
    ('$SEED_SUB_ID', 'tier1_callin_post_2_$SUFFIX', 'My landlord wants to keep the deposit for repainting', 'I lived in the flat for six years and the walls had only light scuffs when I left. The landlord is now proposing to deduct the whole deposit for repainting. I have photos from move-in day and the final inspection. I have already sent the agent a written summary with photographs attached and asked for a breakdown of every proposed charge, but the only reply was a short message repeating the full amount. A friend says the landlord has to prove the loss with invoices rather than an estimate, and I would like to know what evidence to gather before the check-out dispute deadline. I also have a written timeline and copies of the messages, receipts and photographs, so I can explain exactly what happened and when.', 380, 'tenant_two', 'text', now()),
    ('$SEED_SUB_ID', 'tier1_callin_post_3_$SUFFIX', 'Letting agent stopped answering my repair emails', 'The boiler has been broken for two weeks and the letting agent has stopped replying to every message. I have kept a written log, but I am not sure whether to send a formal letter or contact the council. There are two young children in the flat and the temporary heaters are expensive to run. I have asked for a repair date three times in writing, and the last response simply said somebody would look into it. I am unsure whether I can arrange a repair myself and deduct the cost, or whether that would put the tenancy at risk. I also have a written timeline and copies of the messages, receipts and photographs, so I can explain exactly what happened and when.', 350, 'tenant_three', 'text', now()),
    ('$SEED_SUB_ID', 'tier1_callin_post_4_$SUFFIX', 'Can I claim the deposit penalty without a lawyer', 'The tenancy ended three months ago and the deposit still has not been returned. A friend mentioned a penalty of up to three times the amount. Is small claims realistic without a solicitor? I have the tenancy agreement, the inventory, the bank statement and a copy of the message from the agent admitting the money was never protected. The landlord is abroad and the agent says they cannot authorise a refund without instructions. I do not know whether I need to send a letter before starting the online claim or wait for the agent to answer. I also have a written timeline and copies of the messages, receipts and photographs, so I can explain exactly what happened and when.', 310, 'tenant_four', 'text', now());
" >/dev/null || fail "failed to seed call-in posts"

# Attach one real captured-image object to every seeded call-in post so the
# writer and reviewer roles exercise stored image bytes; the Jev gate is text-only.
# Distinct fixtures keep exact image-hash grouping from merging the posts.
for ENTRY in deposit-receipt.png:1 harbour-ferry.png:2 city-bridge.png:3 repair-log.png:4; do
  IMAGE_NAME=${ENTRY%%:*}
  POSITION=${ENTRY##*:}
  IMAGE_FILE="/tmp/tier1-callin-$POSITION.png"
  STORED_PATH="reddit/images/tier1-callin-$IMAGE_NAME"
  curl -s -f "http://rss-mock:4013/images/$IMAGE_NAME" -o "$IMAGE_FILE" \
    || fail "could not download call-in fixture image $IMAGE_NAME"
  curl -s -f -X PUT -H "Content-Type: image/png" --data-binary "@$IMAGE_FILE" \
    "$STORAGE_URL/$BUCKET/$STORED_PATH" >/dev/null \
    || fail "could not store call-in fixture image $IMAGE_NAME"
  CALLIN_IMAGE_SHA=$(sha256sum "$IMAGE_FILE" | awk '{print $1}')
  [ -n "$CALLIN_IMAGE_SHA" ] || fail "could not hash call-in fixture image $IMAGE_NAME"
  psql_run -c "
    INSERT INTO post_media (post_id, position, media_kind, source_url, stored_path, sha256, width, height, fetch_status)
    SELECT id, 0, 'image', 'http://rss-mock:4013/images/$IMAGE_NAME', '$STORED_PATH', '$CALLIN_IMAGE_SHA', 64, 64, 'stored'
    FROM post
    WHERE subreddit_id = '$SEED_SUB_ID' AND reddit_id = 'tier1_callin_post_${POSITION}_$SUFFIX';" >/dev/null \
    || fail "could not attach seeded call-in image $POSITION"
done

assert_status POST "$BASE_URL/channels" 201 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"Tier 1 Call-in Radio","visibility":"public"}'
CALL_CHAN_ID=$(echo "$BODY" | jq -r '.id')
[ -n "$CALL_CHAN_ID" ] && [ "$CALL_CHAN_ID" != "null" ] || fail "failed to create call-in channel"

control '{"reviewerMode":"needs-revision-once"}'

LINEUP=$(jq -nc --arg sub "$SEED_SUB_ID" '{
  slots: [
    {kind:"call_in", durationSeconds:60, sources:[{kind:"reddit", id:$sub}]},
    {kind:"call_in", durationSeconds:60, sources:[{kind:"reddit", id:$sub}]}
  ]
}')
assert_status PUT "$BASE_URL/channels/$CALL_CHAN_ID/lineup" 200 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$LINEUP"
CALL_SLOT_A=$(echo "$BODY" | jq -r '.slots[0].id')
CALL_SLOT_B=$(echo "$BODY" | jq -r '.slots[1].id')
[ "$CALL_SLOT_A" != "$CALL_SLOT_B" ] || fail "line-up did not create two distinct call-in slots"

NEGATIVE_EVIDENCE_BEFORE=$(psql_run -t -A -c "SELECT COUNT(*) FROM story_match WHERE method_version = 'v4' AND same_story = false;")
assert_status POST "$BASE_URL/admin/channels/$CALL_CHAN_ID/stories/prepare" 202 \
  -H "Authorization: Bearer $TOKEN"
i=0
APPROVED=0
while [ "$i" -lt 60 ]; do
  APPROVED=$(psql_run -t -A -c "SELECT COUNT(*) FROM story WHERE channel_id = '$CALL_CHAN_ID' AND status = 'approved';")
  if [ "$APPROVED" = "4" ]; then break; fi
  i=$((i + 1))
  sleep 1
done
if [ "$APPROVED" != "4" ]; then
  STORY_STATE=$(psql_run -t -A -c "SELECT COALESCE(string_agg(status || '/*' || COALESCE(parked_reason, '-') || ' gate_attempts=' || gate_attempts, ', '), '(none)') FROM story WHERE channel_id = '$CALL_CHAN_ID';")
  fail "expected 4 approved call-in stories, got $APPROVED; states: $STORY_STATE"
fi
NEGATIVE_EVIDENCE=$(psql_run -t -A -c "SELECT COUNT(*) FROM story_match WHERE method_version = 'v4' AND same_story = false;")
NEW_NEGATIVE_EVIDENCE=$((NEGATIVE_EVIDENCE - NEGATIVE_EVIDENCE_BEFORE))
[ "$NEW_NEGATIVE_EVIDENCE" -ge 24 ] || fail "expected at least 24 fresh negative grouping rows for the six compared call-in pairs, got $NEW_NEGATIVE_EVIDENCE"
echo "  ✓ 4 call-in stories were prepared and gated approved; this prep stored $NEW_NEGATIVE_EVIDENCE negative method rows ($NEGATIVE_EVIDENCE total)"
req GET "$MOCKS_URL/__control"
assert_jq '.gateCalls >= 4 and .gateTextOnlyCalls == .gateCalls and .gateImageCalls == 0' 'the Jev gate received the story state without images'
echo "  ✓ the Jev gate judged the prepared call-in stories text-only"

echo "46. Live request fills a two-conversation block through the real writer/reviewer and voice clients"
assert_status GET "$BASE_URL/channels/$CALL_CHAN_ID/live.m3u8" 200
TALKS=0
i=0
while [ "$i" -lt 90 ]; do
  TALKS=$(psql_run -t -A -c "SELECT COUNT(*) FROM segment WHERE channel_id = '$CALL_CHAN_ID' AND type = 'talk' AND status = 'ready';")
  if [ "$TALKS" = "2" ]; then break; fi
  i=$((i + 1))
  sleep 1
done
[ "$TALKS" = "2" ] || fail "expected 2 ready call-in talk segments, got $TALKS"

TALK_ONE=$(psql_run -t -A -c "SELECT id FROM segment WHERE channel_id = '$CALL_CHAN_ID' AND type = 'talk' AND status = 'ready' ORDER BY play_order LIMIT 1;")
TALK_TWO=$(psql_run -t -A -c "SELECT id FROM segment WHERE channel_id = '$CALL_CHAN_ID' AND type = 'talk' AND status = 'ready' ORDER BY play_order OFFSET 1 LIMIT 1;")

SLOT_KIND_ONE=$(psql_run -t -A -c "SELECT slot_kind FROM segment WHERE id = '$TALK_ONE';")
SLOT_KIND_TWO=$(psql_run -t -A -c "SELECT slot_kind FROM segment WHERE id = '$TALK_TWO';")
[ "$SLOT_KIND_ONE" = "call_in" ] && [ "$SLOT_KIND_TWO" = "call_in" ] || fail "talk segments lost their slot kind ($SLOT_KIND_ONE/$SLOT_KIND_TWO)"

SLOT_ONE=$(psql_run -t -A -c "SELECT slot_id FROM segment WHERE id = '$TALK_ONE';")
SLOT_TWO=$(psql_run -t -A -c "SELECT slot_id FROM segment WHERE id = '$TALK_TWO';")
case " $CALL_SLOT_A $CALL_SLOT_B " in *" $SLOT_ONE "*) ;; *) fail "first talk used an unknown slot: $SLOT_ONE" ;; esac
case " $CALL_SLOT_A $CALL_SLOT_B " in *" $SLOT_TWO "*) ;; *) fail "second talk used an unknown slot: $SLOT_TWO" ;; esac
[ "$SLOT_ONE" != "$SLOT_TWO" ] || fail "both talks used the same slot $SLOT_ONE"
echo "  ✓ both conversations carry their own slot_id and slot_kind"

SCRIPT_ONE=$(psql_run -t -A -c "SELECT script::text FROM segment WHERE id = '$TALK_ONE';")
SCRIPT_TWO=$(psql_run -t -A -c "SELECT script::text FROM segment WHERE id = '$TALK_TWO';")
echo "$SCRIPT_ONE" | jq -e '.version == 2 and .kind == "call_in" and (.turns | length >= 5) and ([.turns[].speaker] | index("Caller") != null) and ([.turns[].speaker] | index("Nina") != null) and ([.turns[].speaker] | index("Sam") != null)' >/dev/null \
  || fail "first script is not a valid multi-turn Nina/Sam/Caller dialogue document: $SCRIPT_ONE"
echo "$SCRIPT_TWO" | jq -e '.version == 2 and .kind == "call_in" and (.turns | length >= 5) and ([.turns[].speaker] | index("Caller") != null)' >/dev/null \
  || fail "second script is not a valid multi-turn dialogue document: $SCRIPT_TWO"
OPEN_ONE=$(echo "$SCRIPT_ONE" | jq -r '.turns[0].text')
OPEN_TWO=$(echo "$SCRIPT_TWO" | jq -r '.turns[0].text')
# The first live request fills the empty station with a watchdog break before
# the talk block, so this first conversation follows an actual break and is
# told to welcome listeners back rather than claim it is opening the show.
case "$OPEN_ONE" in
  "Welcome back to the show, everyone."*) ;;
  *) fail "first conversation does not welcome listeners back after the cold-start filler: $OPEN_ONE" ;;
esac
case "$OPEN_TWO" in
  *"picking up the thread from our last conversation"*) ;;
  *) fail "second conversation does not pick up the previous outline: $OPEN_TWO" ;;
esac
echo "  ✓ first conversation opens the show and the second picks up the thread"

for SCRIPT_DOC in "$SCRIPT_ONE" "$SCRIPT_TWO"; do
  echo "$SCRIPT_DOC" | jq -e '(.outline | type == "string") and (.outline | contains("STEP 1")) and (.outline | contains("STEP 4"))' >/dev/null \
    || fail "call-in script document is missing its staged outline: $SCRIPT_DOC"
done
echo "  ✓ both conversations stored the four-step outline inside their script document"

req GET "$MOCKS_URL/__control"
assert_jq '.reviewerCalls >= 4 and .writerCalls >= 6' 'reviewer asked for a rewrite and the writer produced revised scripts'
assert_jq '.gateCalls >= 4' 'typed gate received the story material'
assert_jq '.writerCalls >= 6 and .writerImageCalls == .writerCalls and .writerImages >= .writerCalls' 'every writer call received the picked story image bytes'
assert_jq '.reviewerCalls >= 2 and .reviewerImageCalls == .reviewerCalls and .reviewerImages >= .reviewerCalls' 'every reviewer call received the picked story image bytes'
echo "  ✓ writer and reviewer received stored image content; the gate stayed text-only"

echo "47. Voice output is real audio in SeaweedFS and the recorded duration matches it"
AUDIO_URL=$(psql_run -t -A -c "SELECT audio_url FROM segment WHERE id = '$TALK_ONE';")
AUDIO_DURATION=$(psql_run -t -A -c "SELECT duration_seconds FROM segment WHERE id = '$TALK_ONE';")
case "$AUDIO_URL" in
  audio/talk-*.mp3) ;;
  *) fail "talk audio_url is not a stored MP3 path: $AUDIO_URL" ;;
esac
TALK_FILE="/tmp/tier1-talk-one.mp3"
rm -f "$TALK_FILE"
curl -s -f "$STORAGE_URL/$BUCKET/$AUDIO_URL" -o "$TALK_FILE" || fail "could not download $AUDIO_URL from storage"
TALK_BYTES=$(wc -c < "$TALK_FILE" | tr -d ' ')
[ "$TALK_BYTES" -gt 10000 ] || fail "stored talk audio is suspiciously small ($TALK_BYTES bytes)"
TALK_FORMAT=$(file "$TALK_FILE")
case "$TALK_FORMAT" in
  *MPEG* | *Audio*) ;;
  *) fail "stored talk audio is not audio: $TALK_FORMAT" ;;
esac
TALK_ACTUAL=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$TALK_FILE" 2>/dev/null || echo "")
[ -n "$TALK_ACTUAL" ] || fail "ffprobe could not measure stored talk audio"
if ! awk -v recorded="$AUDIO_DURATION" -v actual="$TALK_ACTUAL" 'BEGIN {
  diff = recorded - actual; if (diff < 0) diff = -diff;
  tolerance = actual * 0.10 + 2;
  exit (diff <= tolerance) ? 0 : 1
}'; then
  fail "recorded duration $AUDIO_DURATION s does not match decoded audio $TALK_ACTUAL s"
fi
echo "  ✓ SeaweedFS holds $TALK_BYTES bytes of MPEG audio; recorded $AUDIO_DURATION s matches decoded $TALK_ACTUAL s"

echo "48. Aired story rows point at the talk segments and hold no stale claims"
AIRED=$(psql_run -t -A -c "SELECT COUNT(*) FROM story WHERE channel_id = '$CALL_CHAN_ID' AND status = 'aired' AND aired_segment_id IN ('$TALK_ONE', '$TALK_TWO');")
[ "$AIRED" = "2" ] || fail "expected 2 aired stories linked to the two talk segments, got $AIRED"
HELD=$(psql_run -t -A -c "SELECT COUNT(*) FROM story WHERE channel_id = '$CALL_CHAN_ID' AND (status = 'held' OR held_by_claim_id IS NOT NULL);")
[ "$HELD" = "0" ] || fail "$HELD story hold(s) were left behind after the talks aired"
echo "  ✓ two stories were committed as aired and all holds were released"

assert_status PUT "$BASE_URL/channels/$CALL_CHAN_ID/lineup" 200 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"slots":[]}'
assert_status DELETE "$BASE_URL/admin/feeds/subreddits/$SEED_SUB" 200 \
  -H "Authorization: Bearer $TOKEN"

echo "49. RSS news round-up credits its publication"
control '{"reset":true}'
assert_status POST "$BASE_URL/admin/feeds/rss" 201 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d "{\"name\":\"Tier 1 News Wire\",\"url\":\"$RSS_URL\"}"
NEWS_RSS_ID=$(echo "$BODY" | jq -r '.id')
assert_status POST "$BASE_URL/admin/feeds/rss/$NEWS_RSS_ID/fetch" 201 \
  -H "Authorization: Bearer $TOKEN"
assert_jq '.status == "collected" and .articlesStored == 3' 'news feed fetched through the safe HTTP client'

assert_status POST "$BASE_URL/channels" 201 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"Tier 1 Newsroom Radio","visibility":"public"}'
NEWS_CHAN_ID=$(echo "$BODY" | jq -r '.id')
[ -n "$NEWS_CHAN_ID" ] && [ "$NEWS_CHAN_ID" != "null" ] || fail "failed to create news channel"

NEWS_LINEUP=$(jq -nc --arg rss "$NEWS_RSS_ID" '{
  slots: [
    {kind:"news_roundup", durationSeconds:90, storyCount:1, sources:[{kind:"rss", id:$rss}]}
  ]
}')
assert_status PUT "$BASE_URL/channels/$NEWS_CHAN_ID/lineup" 200 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$NEWS_LINEUP"
assert_status POST "$BASE_URL/admin/channels/$NEWS_CHAN_ID/stories/prepare" 202 \
  -H "Authorization: Bearer $TOKEN"
i=0
NEWS_APPROVED=0
while [ "$i" -lt 60 ]; do
  NEWS_APPROVED=$(psql_run -t -A -c "SELECT COUNT(*) FROM story WHERE channel_id = '$NEWS_CHAN_ID' AND kind = 'news_roundup' AND status = 'approved';")
  if [ "$NEWS_APPROVED" = "3" ]; then break; fi
  i=$((i + 1))
  sleep 1
done
[ "$NEWS_APPROVED" = "3" ] || fail "expected 3 approved news stories, got $NEWS_APPROVED"

assert_status GET "$BASE_URL/channels/$NEWS_CHAN_ID/live.m3u8" 200
NEWS_TALKS=0
i=0
while [ "$i" -lt 90 ]; do
  NEWS_TALKS=$(psql_run -t -A -c "SELECT COUNT(*) FROM segment WHERE channel_id = '$NEWS_CHAN_ID' AND type = 'talk' AND status = 'ready';")
  if [ "$NEWS_TALKS" -ge 1 ]; then break; fi
  i=$((i + 1))
  sleep 1
done
[ "$NEWS_TALKS" -ge 1 ] || fail "news round-up produced no ready talk"

NEWS_TALK_ID=$(psql_run -t -A -c "SELECT id FROM segment WHERE channel_id = '$NEWS_CHAN_ID' AND type = 'talk' AND status = 'ready' ORDER BY play_order LIMIT 1;")
NEWS_SLOT_KIND=$(psql_run -t -A -c "SELECT slot_kind FROM segment WHERE id = '$NEWS_TALK_ID';")
[ "$NEWS_SLOT_KIND" = "news_roundup" ] || fail "news talk has wrong slot kind: $NEWS_SLOT_KIND"
NEWS_SCRIPT=$(psql_run -t -A -c "SELECT script::text FROM segment WHERE id = '$NEWS_TALK_ID';")
echo "$NEWS_SCRIPT" | jq -e '.version == 2 and .kind == "news_roundup" and .outline == null and (.turns | length >= 5) and ([.turns[].speaker] | index("Bob") != null)' >/dev/null \
  || fail "news script document is missing Bob or has the wrong shape: $NEWS_SCRIPT"
echo "$NEWS_SCRIPT" | grep -q "Tier 1 News Wire" || fail "news script did not credit the publication: $NEWS_SCRIPT"
echo "  ✓ news round-up credited Tier 1 News Wire"

assert_status PUT "$BASE_URL/channels/$NEWS_CHAN_ID/lineup" 200 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"slots":[]}'
assert_status DELETE "$BASE_URL/admin/feeds/rss/$NEWS_RSS_ID" 200 \
  -H "Authorization: Bearer $TOKEN"
