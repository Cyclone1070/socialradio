#!/bin/sh
set -e

. /scripts/lib/common.sh

TOKEN=$(get_admin_token)
USER_TOKEN=$(get_user_token)
RSS_URL="${RSS_FEED_URL:-http://rss-mock:4013/feeds/news.xml}?ns=03"

echo ""
echo "=== Section 3: Channels, Line-ups & Sources ==="

echo "31. POST /channels (Create public channel -> 201)"
assert_status POST "$BASE_URL/channels" 201 \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Lineup E2E Radio","visibility":"public"}'
assert_jq '.name == "Lineup E2E Radio"' 'name matches'
assert_jq '.visibility == "public"' 'visibility is public'
assert_jq '.ownerId != null' 'ownerId present'
assert_jq '.createdAt != null' 'createdAt present'
CHAN_ID=$(echo "$BODY" | jq -r '.id')
[ -n "$CHAN_ID" ] && [ "$CHAN_ID" != "null" ] || fail "channel id not found in response"
echo "  Channel ID: $CHAN_ID"

echo "32. GET /channels (List -> 200; owner scoping)"
assert_status GET "$BASE_URL/channels" 200 \
  -H "Authorization: Bearer $TOKEN"
assert_jq "[.[] | select(.id == \"$CHAN_ID\")] | length == 1" 'admin channel list contains the channel'
assert_status GET "$BASE_URL/channels" 200 \
  -H "Authorization: Bearer $USER_TOKEN"
assert_jq "[.[] | select(.id == \"$CHAN_ID\")] | length == 0" 'regular user list does not expose another owner channel'

echo "33. GET /channels/:id/lineup (Empty -> 200)"
assert_status GET "$BASE_URL/channels/$CHAN_ID/lineup" 200 \
  -H "Authorization: Bearer $TOKEN"
assert_jq ".channelId == \"$CHAN_ID\"" 'lineup names the channel'
assert_jq '.slots | length == 0' 'empty line-up has no slots'
assert_jq '.loopOrder == null' 'empty line-up has no loop order'
assert_jq '.nextSlotPosition == 1' 'empty line-up cursor is 1'

echo "34. Create Reddit and RSS sources"
assert_status POST "$BASE_URL/admin/feeds/subreddits" 201 \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"e2e_lineup_fixture_sub"}'
assert_jq '.id != null and .name == "e2e_lineup_fixture_sub" and .jobId != null' 'subreddit source created with scrape job'
SUB_ID=$(echo "$BODY" | jq -r '.id')
[ -n "$SUB_ID" ] && [ "$SUB_ID" != "null" ] || fail "subreddit id not found"

RSS_PAYLOAD=$(jq -nc --arg url "$RSS_URL" '{name:"E2E Lineup Feed",url:$url}')
assert_status POST "$BASE_URL/admin/feeds/rss" 201 \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "$RSS_PAYLOAD"
assert_jq '.id != null and .name == "E2E Lineup Feed"' 'RSS source created'
assert_jq ".url == \"$RSS_URL\"" 'RSS source url canonicalized'
RSS_ID=$(echo "$BODY" | jq -r '.id')
[ -n "$RSS_ID" ] && [ "$RSS_ID" != "null" ] || fail "RSS feed id not found"

assert_status GET "$BASE_URL/admin/feeds/sources" 200 \
  -H "Authorization: Bearer $TOKEN"
assert_jq "[.[] | select(.id == \"$SUB_ID\" and .kind == \"reddit\")] | length == 1" 'unified source list has the Reddit source'
assert_jq "[.[] | select(.id == \"$RSS_ID\" and .kind == \"rss\")] | length == 1" 'unified source list has the RSS source'

echo "35. Duplicate RSS URL is rejected (-> 409)"
assert_status POST "$BASE_URL/admin/feeds/rss" 409 \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "$RSS_PAYLOAD"
assert_jq '.message == "RSS feed with this URL already exists"' 'duplicate URL message'

echo "36. PUT /channels/:id/lineup rejects invalid slot input (-> 400) and writes nothing"
BAD_EMPTY_SOURCES=$(jq -nc --arg sub "$SUB_ID" '{slots:[{kind:"call_in",durationSeconds:180,sources:[]}]}')
assert_status PUT "$BASE_URL/channels/$CHAN_ID/lineup" 400 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$BAD_EMPTY_SOURCES"
BAD_WRONG_KIND=$(jq -nc --arg rss "$RSS_ID" '{slots:[{kind:"call_in",durationSeconds:180,sources:[{kind:"rss",id:$rss}]}]}')
assert_status PUT "$BASE_URL/channels/$CHAN_ID/lineup" 400 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$BAD_WRONG_KIND"
assert_jq '.message == "A call_in slot requires reddit sources"' 'call-in rejects RSS source'

BAD_NEWS_KIND=$(jq -nc --arg sub "$SUB_ID" '{slots:[{kind:"news_roundup",durationSeconds:180,sources:[{kind:"reddit",id:$sub}]}]}')
assert_status PUT "$BASE_URL/channels/$CHAN_ID/lineup" 400 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$BAD_NEWS_KIND"
assert_jq '.message == "A news_roundup slot requires rss sources"' 'news rejects Reddit source'

BAD_DUPLICATE=$(jq -nc --arg sub "$SUB_ID" '{slots:[{kind:"call_in",durationSeconds:180,sources:[{kind:"reddit",id:$sub},{kind:"reddit",id:$sub}]}]}')
assert_status PUT "$BASE_URL/channels/$CHAN_ID/lineup" 400 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$BAD_DUPLICATE"
assert_jq '.message == "Duplicate source refs in a slot"' 'duplicate source refs rejected'

BAD_UNKNOWN=$(jq -nc '{slots:[{kind:"call_in",durationSeconds:180,sources:[{kind:"reddit",id:"00000000-0000-0000-0000-000000000001"}]}]}')
assert_status PUT "$BASE_URL/channels/$CHAN_ID/lineup" 400 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$BAD_UNKNOWN"
assert_jq '.message | contains("Unknown reddit source ids")' 'unknown reddit source rejected'

BAD_STORY_COUNT=$(jq -nc --arg sub "$SUB_ID" '{slots:[{kind:"call_in",durationSeconds:180,storyCount:2,sources:[{kind:"reddit",id:$sub}]}]}')
assert_status PUT "$BASE_URL/channels/$CHAN_ID/lineup" 400 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$BAD_STORY_COUNT"
BAD_REPORTER=$(jq -nc --arg sub "$SUB_ID" '{slots:[{kind:"call_in",durationSeconds:180,allowFieldReporter:true,sources:[{kind:"reddit",id:$sub}]}]}')
assert_status PUT "$BASE_URL/channels/$CHAN_ID/lineup" 400 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$BAD_REPORTER"
BAD_DURATION=$(jq -nc --arg sub "$SUB_ID" '{slots:[{kind:"call_in",durationSeconds:0,sources:[{kind:"reddit",id:$sub}]}]}')
assert_status PUT "$BASE_URL/channels/$CHAN_ID/lineup" 400 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$BAD_DURATION"
assert_status PUT "$BASE_URL/channels/$CHAN_ID/lineup" 400 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{}'

assert_status GET "$BASE_URL/channels/$CHAN_ID/lineup" 200 \
  -H "Authorization: Bearer $TOKEN"
assert_jq '(.slots | length == 0) and .loopOrder == null' 'line-up still empty after rejected writes'
LINEUP_ROWS=$(psql_run -t -A -c "SELECT COUNT(*) FROM slot WHERE channel_id = '$CHAN_ID';")
[ "$LINEUP_ROWS" = "0" ] || fail "invalid line-up writes created $LINEUP_ROWS slot row(s)"

echo "37. PUT /channels/:id/lineup (Valid slots -> 200, persisted and read back)"
VALID_LINEUP=$(jq -nc --arg sub "$SUB_ID" --arg rss "$RSS_ID" '{
  slots: [
    {kind:"call_in", durationSeconds:180, focus:"Neighbor disputes", sources:[{kind:"reddit", id:$sub}]},
    {kind:"news_roundup", durationSeconds:240, storyCount:2, focus:"  Local  ", allowFieldReporter:true, maxItemsPerSource:1, sources:[{kind:"rss", id:$rss}]}
  ]
}')
assert_status PUT "$BASE_URL/channels/$CHAN_ID/lineup" 200 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$VALID_LINEUP"
assert_jq '.slots | length == 2' 'two slots returned'
assert_jq '.slots[0].position == 1 and .slots[0].kind == "call_in"' 'slot 1 is call_in'
assert_jq '.slots[0].storyCount == 1 and .slots[0].allowFieldReporter == false and .slots[0].maxItemsPerSource == null' 'call-in defaults normalized'
assert_jq '.slots[0].focus == "Neighbor disputes"' 'call-in focus preserved'
assert_jq '.slots[1].kind == "news_roundup" and .slots[1].storyCount == 2 and .slots[1].maxItemsPerSource == 1' 'news slot settings preserved'
assert_jq '.slots[1].focus == "Local"' 'focus trimmed'
assert_jq '.slots[1].allowFieldReporter == true' 'news reporter flag preserved'
assert_jq '.slots[0].sources == [{"kind":"reddit","id":"'"$SUB_ID"'"}]' 'call-in source returned'
assert_jq '.slots[1].sources == [{"kind":"rss","id":"'"$RSS_ID"'"}]' 'news source returned'
assert_jq '.loopOrder | type == "array" and length == 2' 'loop order has both positions'
assert_jq '[.loopOrder[]] | sort == [1,2]' 'loop order is a permutation of positions'
assert_jq '.nextSlotPosition == .loopOrder[0]' 'cursor points at the first loop entry'
FIRST_CURSOR=$(echo "$BODY" | jq -r '.nextSlotPosition')
assert_status GET "$BASE_URL/channels/$CHAN_ID/lineup" 200 \
  -H "Authorization: Bearer $TOKEN"
assert_jq ".slots | length == 2" 'line-up read-back has two slots'
assert_jq ".nextSlotPosition == $FIRST_CURSOR" 'cursor persisted across instances'

echo "38. Access control on line-up routes"
assert_status GET "$BASE_URL/channels/$CHAN_ID/lineup" 401
assert_status PUT "$BASE_URL/channels/$CHAN_ID/lineup" 401 \
  -H "Content-Type: application/json" -d "$VALID_LINEUP"
assert_status GET "$BASE_URL/channels/$CHAN_ID/lineup" 403 \
  -H "Authorization: Bearer $USER_TOKEN"
assert_status PUT "$BASE_URL/channels/$CHAN_ID/lineup" 403 \
  -H "Authorization: Bearer $USER_TOKEN" -H "Content-Type: application/json" -d "$VALID_LINEUP"
assert_status GET "$BASE_URL/channels/00000000-0000-0000-0000-000000000000/lineup" 404 \
  -H "Authorization: Bearer $TOKEN"
assert_jq '.message == "Channel not found"' 'missing channel line-up message'
assert_status PUT "$BASE_URL/channels/00000000-0000-0000-0000-000000000000/lineup" 404 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$VALID_LINEUP"

echo "39. Replacing line-up removes old slots/sources; attached source deletion is refused (409)"
ONLY_NEWS=$(jq -nc --arg rss "$RSS_ID" '{slots:[{kind:"news_roundup",durationSeconds:240,sources:[{kind:"rss",id:$rss}]}]}')
assert_status PUT "$BASE_URL/channels/$CHAN_ID/lineup" 200 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$ONLY_NEWS"
assert_jq '(.slots | length == 1) and .slots[0].kind == "news_roundup"' 'line-up replaced'
assert_jq '.loopOrder == [1]' 'single-slot loop order'
SLOT_ROWS=$(psql_run -t -A -c "SELECT COUNT(*) FROM slot WHERE channel_id = '$CHAN_ID';")
[ "$SLOT_ROWS" = "1" ] || fail "expected 1 slot row after replace, found $SLOT_ROWS"
assert_status DELETE "$BASE_URL/admin/feeds/rss/$RSS_ID" 409 \
  -H "Authorization: Bearer $TOKEN"
assert_jq '.message == "RSS feed is attached to a line-up slot; remove it from the line-up first"' 'attached RSS delete conflict'

# The Reddit source is now unattached and can be deleted.
assert_status DELETE "$BASE_URL/admin/feeds/subreddits/e2e_lineup_fixture_sub" 200 \
  -H "Authorization: Bearer $TOKEN"
assert_empty_body
assert_status GET "$BASE_URL/admin/feeds/sources" 200 \
  -H "Authorization: Bearer $TOKEN"
assert_jq "[.[] | select(.id == \"$SUB_ID\")] | length == 0" 'deleted Reddit source gone from source list'

assert_status PUT "$BASE_URL/channels/$CHAN_ID/lineup" 200 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"slots":[]}'
assert_jq '(.slots | length == 0) and .loopOrder == null and .nextSlotPosition == 1' 'empty line-up clears order and cursor'
assert_status DELETE "$BASE_URL/admin/feeds/rss/$RSS_ID" 200 \
  -H "Authorization: Bearer $TOKEN"
assert_empty_body

echo "40. Channel creation validation and legacy route removal"
assert_status POST "$BASE_URL/channels" 400 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"name":""}'
assert_jq '.statusCode == 400' 'empty name rejected'
assert_status POST "$BASE_URL/channels" 400 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"name":"   "}'
assert_jq '.statusCode == 400' 'whitespace-only name rejected'
assert_status POST "$BASE_URL/channels" 401 \
  -H "Content-Type: application/json" -d '{"name":"Unauth Channel"}'
assert_jq '.statusCode == 401' 'missing token rejected'
assert_status POST "$BASE_URL/channels" 401 \
  -H "Authorization: Bearer malformed.jwt.token" -H "Content-Type: application/json" -d '{"name":"Unauth Channel"}'
assert_status GET "$BASE_URL/channels" 401
assert_status GET "$BASE_URL/channels" 401 -H "Authorization: Bearer malformed.jwt.token"
assert_status POST "$BASE_URL/channels/$CHAN_ID/subreddits" 404 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"subredditName":"AskReddit"}'
assert_status GET "$BASE_URL/channels/$CHAN_ID/subreddits" 404 \
  -H "Authorization: Bearer $TOKEN"
assert_status DELETE "$BASE_URL/channels/$CHAN_ID/subreddits/AskReddit" 404 \
  -H "Authorization: Bearer $TOKEN"

echo "41. GET /channels/active (Internal Token Guard -> 401 on missing/bad, 200 on valid)"
assert_status GET "$BASE_URL/channels/active" 401
assert_jq '.statusCode == 401' 'body confirms 401 without internal token'
assert_status GET "$BASE_URL/channels/active" 401 -H "x-internal-token: wrong-secret"
assert_jq '.statusCode == 401' 'body confirms 401 with wrong internal token'
assert_status GET "$BASE_URL/channels/active" 200 -H "x-internal-token: $SECRET"
assert_jq 'type == "array"' 'active channels returns array'

echo "42. DB invariants: channel/slot checks and legacy schema removal"
if psql_run -c "INSERT INTO channel (name) VALUES ('   ');" 2>/dev/null; then
  fail "DB allowed channel with whitespace name"
fi
echo "  ✓ channel whitespace name rejected"

if psql_run -c "INSERT INTO channel (name, visibility) VALUES ('Invalid Visibility', 'bogus');" 2>/dev/null; then
  fail "DB allowed invalid channel visibility"
fi
echo "  ✓ channel visibility constraint rejected invalid value"

if psql_run -c "INSERT INTO channel (name, visibility, next_slot_position) VALUES ('Bad Cursor', 'public', 0);" 2>/dev/null; then
  fail "DB allowed next_slot_position = 0"
fi
echo "  ✓ channel cursor check rejected 0"

if psql_run -c "INSERT INTO slot (channel_id, kind, position, duration_seconds) VALUES ('$CHAN_ID', 'bogus', 1, 60);" 2>/dev/null; then
  fail "DB allowed invalid slot kind"
fi
if psql_run -c "INSERT INTO slot (channel_id, kind, position, duration_seconds, story_count) VALUES ('$CHAN_ID', 'call_in', 2, 60, 2);" 2>/dev/null; then
  fail "DB allowed call_in with story_count = 2"
fi
echo "  ✓ slot constraints reject invalid kind and call-in settings"

if psql_run -c "INSERT INTO subreddit (name) VALUES ('   ');" 2>/dev/null; then
  fail "DB allowed subreddit with whitespace name"
fi
echo "  ✓ subreddit whitespace name rejected"

DUP_PATH="music/e2e-dup-test-track.mp3"
psql_run -c "INSERT INTO music_track (title, artist, file_path, duration_seconds) VALUES ('Dup1', 'Artist1', '$DUP_PATH', 60) ON CONFLICT DO NOTHING;" >/dev/null
if psql_run -c "INSERT INTO music_track (title, artist, file_path, duration_seconds) VALUES ('Dup2', 'Artist2', '$DUP_PATH', 120);" 2>/dev/null; then
  fail "DB allowed duplicate music_track.file_path"
fi
psql_run -c "DELETE FROM music_track WHERE file_path = '$DUP_PATH';" >/dev/null
echo "  ✓ DB unique constraint rejected duplicate music_track.file_path"

LEGACY_SCHEMA=$(psql_run -t -A -c "
  SELECT to_regclass('public.channel_subreddit') IS NULL
     AND to_regclass('public.channel_post_progress') IS NULL
     AND NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'segment' AND column_name = 'cluster_id'
     );
")
[ "$LEGACY_SCHEMA" = "t" ] || fail "legacy subscription/cluster schema objects still exist"
echo "  ✓ legacy subscription tables and segment.cluster_id are absent"
