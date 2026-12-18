#!/bin/sh
set -e

. /scripts/lib/common.sh

TOKEN=$(get_admin_token)
MOCKS_URL="${MOCKS_URL:-http://mocks:4010}"
RSS_URL="${RSS_FEED_URL:-http://rss-mock:4013/feeds/news.xml}?ns=09"
SUFFIX=$(date +%s)

control() {
  req POST "$MOCKS_URL/__control" -H "Content-Type: application/json" -d "$1"
  [ "$STATUS" = "200" ] || fail "mock control $1 returned HTTP $STATUS: $BODY"
}

writer_calls() {
  curl -s "$MOCKS_URL/__control" | jq -r '.writerCalls'
}

# Wait for a run started by live.m3u8 to enter the writer and release its claim.
wait_writer_run() {
  BEFORE="$1"
  i=0
  STARTED=0
  while [ "$i" -lt 90 ]; do
    NOW=$(writer_calls)
    if [ "$NOW" -gt "$BEFORE" ]; then STARTED=1; fi
    if [ "$STARTED" = "1" ] && [ "$(claim_of "$REFUSAL_CHAN_ID")" = "none" ]; then
      return 0
    fi
    i=$((i + 1))
    sleep 1
  done
  return 1
}

control '{"reset":true}'

echo ""
echo "=== Section 9: Script Refusal, Parking & Recovery ==="

echo "60. Prepare a news channel with three approved stories"
assert_status POST "$BASE_URL/admin/feeds/rss" 201 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d "{\"name\":\"Continuity Refusal Feed $SUFFIX\",\"url\":\"$RSS_URL\"}"
REFUSAL_RSS_ID=$(echo "$BODY" | jq -r '.id')
assert_status POST "$BASE_URL/admin/feeds/rss/$REFUSAL_RSS_ID/fetch" 201 \
  -H "Authorization: Bearer $TOKEN"
assert_jq '.status == "collected" and .articlesStored == 3' 'refusal feed fetched three articles'

assert_status POST "$BASE_URL/channels" 201 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"name":"Continuity Refusal Radio","visibility":"public"}'
REFUSAL_CHAN_ID=$(echo "$BODY" | jq -r '.id')
[ -n "$REFUSAL_CHAN_ID" ] && [ "$REFUSAL_CHAN_ID" != "null" ] || fail "failed to create refusal channel"

REFUSAL_LINEUP=$(jq -nc --arg rss "$REFUSAL_RSS_ID" '{
  slots: [
    {kind:"news_roundup", durationSeconds:60, storyCount:1, allowFieldReporter:false, sources:[{kind:"rss", id:$rss}]}
  ]
}')
assert_status PUT "$BASE_URL/channels/$REFUSAL_CHAN_ID/lineup" 200 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$REFUSAL_LINEUP"
assert_status POST "$BASE_URL/admin/channels/$REFUSAL_CHAN_ID/stories/prepare" 202 \
  -H "Authorization: Bearer $TOKEN"
i=0
REFUSAL_APPROVED=0
while [ "$i" -lt 60 ]; do
  REFUSAL_APPROVED=$(psql_run -t -A -c "SELECT COUNT(*) FROM story WHERE channel_id = '$REFUSAL_CHAN_ID' AND status = 'approved';")
  if [ "$REFUSAL_APPROVED" = "3" ]; then break; fi
  i=$((i + 1))
  sleep 1
done
[ "$REFUSAL_APPROVED" = "3" ] || fail "expected 3 approved stories for the refusal channel, got $REFUSAL_APPROVED"

echo "61. A contradicting model is rejected on the first run and never airs"
control '{"writerMode":"contradict"}'
BEFORE=$(writer_calls)
assert_status GET "$BASE_URL/channels/$REFUSAL_CHAN_ID/live.m3u8" 200
wait_writer_run "$BEFORE" || fail "the contradicting writer run did not finish"
TALK_ROWS=$(psql_run -t -A -c "SELECT COUNT(*) FROM segment WHERE channel_id = '$REFUSAL_CHAN_ID' AND type = 'talk';")
[ "$TALK_ROWS" = "0" ] || fail "a contradicted conversation aired ($TALK_ROWS talk row(s))"
REJECTIONS=$(psql_run -t -A -c "SELECT COALESCE(MAX(script_rejection_count), 0) FROM story WHERE channel_id = '$REFUSAL_CHAN_ID';")
[ "$REJECTIONS" -ge 1 ] || fail "the contradicting script was not recorded as a rejection"
AIRED=$(psql_run -t -A -c "SELECT COUNT(*) FROM story WHERE channel_id = '$REFUSAL_CHAN_ID' AND status = 'aired';")
[ "$AIRED" = "0" ] || fail "a story aired despite the contradicted script"
echo "  ✓ no conversation aired and the rejected story recorded rejection count $REJECTIONS"

echo "62. A second contradiction parks the story as writer_rejected"
BEFORE=$(writer_calls)
assert_status GET "$BASE_URL/channels/$REFUSAL_CHAN_ID/live.m3u8" 200
wait_writer_run "$BEFORE" || fail "the second contradicting writer run did not finish"
TALK_ROWS=$(psql_run -t -A -c "SELECT COUNT(*) FROM segment WHERE channel_id = '$REFUSAL_CHAN_ID' AND type = 'talk';")
[ "$TALK_ROWS" = "0" ] || fail "a contradicted conversation aired on the second run ($TALK_ROWS talk row(s))"
PARKED=$(psql_run -t -A -c "SELECT COUNT(*) FROM story WHERE channel_id = '$REFUSAL_CHAN_ID' AND status = 'parked' AND parked_reason = 'writer_rejected' AND script_rejection_count >= 2;")
[ "$PARKED" -ge 1 ] || fail "no story was parked with writer_rejected after a second contradiction"
echo "  ✓ $PARKED story row(s) parked as writer_rejected after two contradictions"

echo "63. Returning the model to normal lets an approved story air cleanly"
control '{"reset":true}'
assert_status GET "$BASE_URL/channels/$REFUSAL_CHAN_ID/live.m3u8" 200
RECOVERED=0
i=0
while [ "$i" -lt 90 ]; do
  RECOVERED=$(psql_run -t -A -c "SELECT COUNT(*) FROM segment WHERE channel_id = '$REFUSAL_CHAN_ID' AND type = 'talk' AND status = 'ready';")
  if [ "$RECOVERED" -ge 1 ]; then break; fi
  i=$((i + 1))
  sleep 1
done
[ "$RECOVERED" -ge 1 ] || fail "an obedient model produced no conversation after refusals"

GOOD_TALK=$(psql_run -t -A -c "SELECT id FROM segment WHERE channel_id = '$REFUSAL_CHAN_ID' AND type = 'talk' AND status = 'ready' ORDER BY play_order LIMIT 1;")
GOOD_SCRIPT=$(psql_run -t -A -c "SELECT script::text FROM segment WHERE id = '$GOOD_TALK';")
GOOD_OPENING=$(echo "$GOOD_SCRIPT" | jq -r '.[0].text')
case "$GOOD_OPENING" in
  "Welcome back to the show, everyone."*) ;;
  *) fail "recovered conversation has the wrong opening: $GOOD_OPENING" ;;
esac
case "$GOOD_SCRIPT" in
  *"Welcome to the show, everyone."*) fail "recovered conversation still contains the contradicting opening" ;;
esac
GOOD_AIRED=$(psql_run -t -A -c "SELECT COUNT(*) FROM story WHERE channel_id = '$REFUSAL_CHAN_ID' AND status = 'aired' AND aired_segment_id = '$GOOD_TALK';")
[ "$GOOD_AIRED" = "1" ] || fail "expected one aired story linked to the recovered talk, got $GOOD_AIRED"
PARKED_STILL=$(psql_run -t -A -c "SELECT COUNT(*) FROM story WHERE channel_id = '$REFUSAL_CHAN_ID' AND status = 'parked' AND parked_reason = 'writer_rejected';")
[ "$PARKED_STILL" -ge 1 ] || fail "previously parked stories were not left parked"
echo "  ✓ normal output aired with its valid opening and its story was committed as aired"

assert_status PUT "$BASE_URL/channels/$REFUSAL_CHAN_ID/lineup" 200 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"slots":[]}'
assert_status DELETE "$BASE_URL/admin/feeds/rss/$REFUSAL_RSS_ID" 200 \
  -H "Authorization: Bearer $TOKEN"
