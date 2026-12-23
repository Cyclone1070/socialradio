#!/bin/sh
set -e

. /scripts/lib/common.sh

get_admin_token
TOKEN=$ADMIN_TOKEN
RSS_URL="${RSS_FEED_URL:-http://rss-mock:4013/feeds/news.xml}?ns=06"
SUB_NAME="e2e_pipeline_sub"

echo ""
echo "=== Section 6: Source Collection, Story Preparation & RSS ==="

echo "40. Create channel and Reddit source; durable scrape job collects posts"
assert_status POST "$BASE_URL/channels" 201 \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Collection E2E Radio","visibility":"public"}'
CHAN_ID=$(echo "$BODY" | jq -r '.id')
[ -n "$CHAN_ID" ] && [ "$CHAN_ID" != "null" ] || fail "failed to create collection channel"

assert_status POST "$BASE_URL/admin/feeds/subreddits" 201 \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"name\":\"$SUB_NAME\"}"
SUB_ID=$(echo "$BODY" | jq -r '.id')
JOB_ID=$(echo "$BODY" | jq -r '.jobId')
[ -n "$SUB_ID" ] && [ "$SUB_ID" != "null" ] || fail "subreddit id missing"
[ -n "$JOB_ID" ] && [ "$JOB_ID" != "null" ] || fail "scrape job id missing"

i=0
SCRAPED=0
JOB_ROW=""
while [ "$i" -lt 45 ]; do
  JOB_ROW=$(psql_run -t -A -c "
    SELECT state || '|' || (lease_owner IS NULL)::text || '|' ||
           (leased_until IS NULL)::text || '|' || (finished_at IS NOT NULL)::text || '|' ||
           COALESCE(last_error, '')
    FROM scrape_job WHERE id = '$JOB_ID';
  ")
  case "$JOB_ROW" in
    done\|true\|true\|true\|) break ;;
  esac
  i=$((i+1))
  sleep 1
done
[ "$JOB_ROW" = "done|true|true|true|" ] || fail "scrape job did not finish cleanly (got '$JOB_ROW')"
echo "  ✓ scrape_job reached done with its lease released"

assert_status GET "$BASE_URL/admin/feeds/scrape/$JOB_ID" 200 \
  -H "Authorization: Bearer $TOKEN"
assert_jq '.state == "done" and .finishedAt != null and .lastError == null' 'queue status endpoint exposes the finished job'

POST_COUNT=$(psql_run -t -A -c "SELECT COUNT(*) FROM post WHERE subreddit_id = '$SUB_ID';")
[ "$POST_COUNT" = "6" ] || fail "expected 6 collected mock posts, got $POST_COUNT"
COMMENT_COUNT=$(psql_run -t -A -c "SELECT COUNT(*) FROM comment c JOIN post p ON p.id = c.post_id WHERE p.subreddit_id = '$SUB_ID';")
[ "$COMMENT_COUNT" -gt 0 ] || fail "expected collected comments for mock posts"
echo "  ✓ Reddit source stored $POST_COUNT posts and $COMMENT_COUNT comments"

echo "41. Create RSS source, fetch it through SafeHttpClient and store articles"
RSS_PAYLOAD=$(jq -nc --arg url "$RSS_URL" '{name:"E2E News Feed",url:$url}')
assert_status POST "$BASE_URL/admin/feeds/rss" 201 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$RSS_PAYLOAD"
RSS_ID=$(echo "$BODY" | jq -r '.id')
[ -n "$RSS_ID" ] && [ "$RSS_ID" != "null" ] || fail "RSS feed id missing"

assert_status POST "$BASE_URL/admin/feeds/rss/$RSS_ID/fetch" 201 \
  -H "Authorization: Bearer $TOKEN"
assert_jq '.status == "collected" and .articlesStored == 3' 'RSS fetch stored 3 articles'
ARTICLE_COUNT=$(psql_run -t -A -c "SELECT COUNT(*) FROM article a JOIN article_source s ON s.article_id = a.id WHERE s.rss_feed_id = '$RSS_ID';")
[ "$ARTICLE_COUNT" = "3" ] || fail "expected 3 stored RSS articles, got $ARTICLE_COUNT"
echo "  ✓ RSS source stored $ARTICLE_COUNT articles"

echo "42. Attach sources to a two-slot line-up and let the pipeline prepare/gate stories"
LINEUP=$(jq -nc --arg sub "$SUB_ID" --arg rss "$RSS_ID" '{
  slots: [
    {kind:"call_in", durationSeconds:180, sources:[{kind:"reddit", id:$sub}]},
    {kind:"news_roundup", durationSeconds:240, storyCount:2, sources:[{kind:"rss", id:$rss}]}
  ]
}')
assert_status PUT "$BASE_URL/channels/$CHAN_ID/lineup" 200 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "$LINEUP"
assert_jq '.slots | length == 2' 'two-slot line-up saved'

i=0
while [ "$i" -lt 60 ]; do
  REDDIT_ITEMS=$(psql_run -t -A -c "SELECT COUNT(*) FROM story_item WHERE channel_id = '$CHAN_ID' AND item_kind = 'reddit_post';")
  RSS_ITEMS=$(psql_run -t -A -c "SELECT COUNT(*) FROM story_item WHERE channel_id = '$CHAN_ID' AND item_kind = 'rss_article';")
  STORY_COUNT=$(psql_run -t -A -c "SELECT COUNT(*) FROM story WHERE channel_id = '$CHAN_ID';")
  APPROVED_COUNT=$(psql_run -t -A -c "SELECT COUNT(*) FROM story WHERE channel_id = '$CHAN_ID' AND status = 'approved' AND quality_verdict = 'good';")
  if [ "$REDDIT_ITEMS" = "6" ] && [ "$RSS_ITEMS" = "3" ] && [ "$STORY_COUNT" -gt 0 ] && [ "$APPROVED_COUNT" = "$STORY_COUNT" ]; then
    break
  fi
  i=$((i+1))
  sleep 1
done
[ "$REDDIT_ITEMS" = "6" ] && [ "$RSS_ITEMS" = "3" ] || fail "story preparation did not include all source items (reddit=$REDDIT_ITEMS rss=$RSS_ITEMS)"
[ "$STORY_COUNT" -gt 0 ] && [ "$APPROVED_COUNT" = "$STORY_COUNT" ] || fail "stories were not all gated good (total=$STORY_COUNT approved=$APPROVED_COUNT)"
echo "  ✓ prepared $REDDIT_ITEMS Reddit + $RSS_ITEMS RSS items into $STORY_COUNT approved stories"

assert_status GET "$BASE_URL/admin/channels/$CHAN_ID/stories?kind=call_in&status=approved" 200 \
  -H "Authorization: Bearer $TOKEN"
assert_jq 'length > 0 and all(.[]; .story.kind == "call_in" and .story.status == "approved")' 'call-in story filter returns approved call-in stories'
assert_jq 'all(.[]; .story.qualityVerdict == "good" and (.story | has("qualityScore") | not) and .story.gatedAt != null)' 'gated call-in stories have good verdict, no score field and timestamp'
assert_jq 'all(.[]; (.items | length) > 0 and all(.items[]; .itemKind == "reddit_post" and .sourceKind == "reddit" and .sourceId == "'"$SUB_ID"'"))' 'call-in stories carry Reddit item snapshots from the source'
assert_jq '[.[] | .items[] | select(.title == "Letting agent says the deposit was never protected" and .payload.linkSnapshot.status == "ok" and .payload.linkSnapshot.canonicalUrl != null)] | length == 1' 'link post snapshot captured through safe fetch'
assert_jq '[.[] | .items[] | select(.title == "Can I claim for the weeks the deposit was held") | .payload.media[] | select(.fetchStatus == "stored" and .storedPath != null and .sha256 != null)] | length >= 1' 'image post bytes stored with hash and path'
assert_jq '[.[] | .items[] | select((.payload.comments | type == "array") and (.payload.comments | length) > 0)] | length > 0' 'stored story items carry comments'

assert_status GET "$BASE_URL/admin/channels/$CHAN_ID/stories?kind=news_roundup&status=approved" 200 \
  -H "Authorization: Bearer $TOKEN"
assert_jq 'length > 0 and all(.[]; .story.kind == "news_roundup" and .story.status == "approved")' 'news filter returns approved news stories'
assert_jq 'all(.[]; .story.qualityVerdict == "good" and (.story | has("qualityScore") | not))' 'gated news stories have good verdict and no score field'
assert_jq '[.[] | .items[] | select(.itemKind == "rss_article" and .sourceKind == "rss" and .sourceId == "'"$RSS_ID"'" and (.payload.content | length) > 0)] | length == 3' 'news stories carry all three RSS article snapshots'

echo "43. Video-only posts are excluded from story preparation"
STORY_COUNT_BEFORE=$(psql_run -t -A -c "SELECT COUNT(*) FROM story WHERE channel_id = '$CHAN_ID';")
ITEM_COUNT_BEFORE=$(psql_run -t -A -c "SELECT COUNT(*) FROM story_item WHERE channel_id = '$CHAN_ID';")
VIDEO_POST_ID=$(psql_run -q -t -A -c "
  INSERT INTO post (subreddit_id, reddit_id, title, body, score, author, kind, reddit_created_at)
  VALUES ('$SUB_ID', 'e2e_video_only_1', 'A video only post', '', 5, 'video_poster', 'video', now())
  RETURNING id;
")
[ -n "$VIDEO_POST_ID" ] || fail "failed to seed video-only post"

assert_status POST "$BASE_URL/admin/channels/$CHAN_ID/stories/prepare" 202 \
  -H "Authorization: Bearer $TOKEN"
i=0
VIDEO_SETTLED=0
while [ "$i" -lt 30 ]; do
  STATE=$(psql_run -t -A -c "SELECT CASE WHEN story_claim_id IS NOT NULL THEN 'claimed' WHEN story_retry_at IS NULL THEN 'done' ELSE 'retry' END FROM channel WHERE id = '$CHAN_ID';")
  if [ "$STATE" = "done" ]; then
    VIDEO_SETTLED=1
    break
  fi
  i=$((i+1))
  sleep 1
done
[ "$VIDEO_SETTLED" = "1" ] || fail "story preparation triggered for video exclusion did not finish (state=$STATE)"
VIDEO_ITEMS=$(psql_run -t -A -c "SELECT COUNT(*) FROM story_item WHERE channel_id = '$CHAN_ID' AND item_id = '$VIDEO_POST_ID';")
[ "$VIDEO_ITEMS" = "0" ] || fail "video-only post was included in story_item ($VIDEO_ITEMS rows)"
STORY_COUNT_AFTER=$(psql_run -t -A -c "SELECT COUNT(*) FROM story WHERE channel_id = '$CHAN_ID';")
ITEM_COUNT_AFTER=$(psql_run -t -A -c "SELECT COUNT(*) FROM story_item WHERE channel_id = '$CHAN_ID';")
[ "$STORY_COUNT_AFTER" = "$STORY_COUNT_BEFORE" ] || fail "video-only item changed story count ($STORY_COUNT_BEFORE -> $STORY_COUNT_AFTER)"
[ "$ITEM_COUNT_AFTER" = "$ITEM_COUNT_BEFORE" ] || fail "video-only item changed story_item count ($ITEM_COUNT_BEFORE -> $ITEM_COUNT_AFTER)"
echo "  ✓ video-only post skipped without creating or joining a story"

echo "44. Clear the collection line-up and remove its sources so later suites start clean"
assert_status PUT "$BASE_URL/channels/$CHAN_ID/lineup" 200 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"slots":[]}'
assert_jq '.slots | length == 0' 'collection line-up cleared'
assert_status DELETE "$BASE_URL/admin/feeds/rss/$RSS_ID" 200 \
  -H "Authorization: Bearer $TOKEN"
assert_status DELETE "$BASE_URL/admin/feeds/subreddits/$SUB_NAME" 200 \
  -H "Authorization: Bearer $TOKEN"
