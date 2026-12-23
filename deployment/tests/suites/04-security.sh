#!/bin/sh
set -e

. /scripts/lib/common.sh

get_admin_token
TOKEN=$ADMIN_TOKEN
get_user_token
REG_TOKEN=$USER_TOKEN

# A dedicated channel with no line-up: the worker only sweeps channels that have
# one, so the story_retry_at scheduled by prepare stays observable here.
assert_status POST "$BASE_URL/channels" 201 \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Security Route Test Radio","visibility":"public"}'
CHAN_ID=$(echo "$BODY" | jq -r '.id')
[ -n "$CHAN_ID" ] && [ "$CHAN_ID" != "null" ] || fail "failed to create security route test channel"

echo ""
echo "=== Section 4: Security & Route Guards ==="

echo "26. Admin feed routes require authentication and the admin role"
assert_status POST "$BASE_URL/admin/feeds/scrape" 401 \
  -H "Content-Type: application/json" -d '{"subredditName":"AskReddit"}'
assert_jq '.statusCode == 401' 'scrape rejects missing authentication'
assert_status POST "$BASE_URL/admin/feeds/scrape" 403 \
  -H "Authorization: Bearer $REG_TOKEN" \
  -H "Content-Type: application/json" -d '{"subredditName":"AskReddit"}'
assert_jq '.statusCode == 403' 'scrape rejects a regular user'

assert_status GET "$BASE_URL/admin/feeds/subreddits" 401
assert_status GET "$BASE_URL/admin/feeds/subreddits" 403 \
  -H "Authorization: Bearer $REG_TOKEN"
assert_status GET "$BASE_URL/admin/feeds/sources" 401
assert_status GET "$BASE_URL/admin/feeds/sources" 403 \
  -H "Authorization: Bearer $REG_TOKEN"
assert_status GET "$BASE_URL/admin/feeds/sources" 200 \
  -H "Authorization: Bearer $TOKEN"
assert_jq 'type == "array"' 'admin source list is readable'

assert_status POST "$BASE_URL/admin/feeds/rss" 401 \
  -H "Content-Type: application/json" -d '{"name":"No Auth","url":"https://example.com/feed.xml"}'
assert_status POST "$BASE_URL/admin/feeds/rss" 403 \
  -H "Authorization: Bearer $REG_TOKEN" \
  -H "Content-Type: application/json" -d '{"name":"Not Admin","url":"https://example.com/feed.xml"}'

echo "27. Cache cleanup requires authentication and the admin role"
assert_status DELETE "$BASE_URL/admin/feeds/cache" 401
assert_status DELETE "$BASE_URL/admin/feeds/cache" 403 \
  -H "Authorization: Bearer $REG_TOKEN"

echo "28. Admin story list requires authentication and the admin role"
assert_status GET "$BASE_URL/admin/channels/$CHAN_ID/stories" 401
assert_jq '.statusCode == 401' 'body confirms 401'
assert_status GET "$BASE_URL/admin/channels/$CHAN_ID/stories" 403 \
  -H "Authorization: Bearer $REG_TOKEN"
assert_jq '.statusCode == 403' 'body confirms 403'
assert_status GET "$BASE_URL/admin/channels/$CHAN_ID/stories" 200 \
  -H "Authorization: Bearer $TOKEN"
assert_jq 'type == "array"' 'admin story list is an array'

assert_status GET "$BASE_URL/admin/channels/$CHAN_ID/stories?status=bogus" 400 \
  -H "Authorization: Bearer $TOKEN"
assert_jq '.message == "Invalid story status"' 'invalid status filter rejected'
assert_status GET "$BASE_URL/admin/channels/$CHAN_ID/stories?kind=bogus" 400 \
  -H "Authorization: Bearer $TOKEN"
assert_jq '.message == "Invalid story kind"' 'invalid kind filter rejected'
assert_status GET "$BASE_URL/admin/channels/00000000-0000-0000-0000-000000000000/stories" 404 \
  -H "Authorization: Bearer $TOKEN"
assert_jq '.message == "Channel not found"' 'unknown channel story list is 404'

echo "29. Admin story preparation requires authentication and the admin role"
assert_status POST "$BASE_URL/admin/channels/$CHAN_ID/stories/prepare" 401
assert_status POST "$BASE_URL/admin/channels/$CHAN_ID/stories/prepare" 403 \
  -H "Authorization: Bearer $REG_TOKEN"
assert_status POST "$BASE_URL/admin/channels/00000000-0000-0000-0000-000000000000/stories/prepare" 404 \
  -H "Authorization: Bearer $TOKEN"
assert_status POST "$BASE_URL/admin/channels/$CHAN_ID/stories/prepare" 202 \
  -H "Authorization: Bearer $TOKEN"
assert_empty_body
RETRY_AT=$(psql_run -t -A -c "SELECT (story_retry_at IS NOT NULL)::text FROM channel WHERE id = '$CHAN_ID';")
[ "$RETRY_AT" = "true" ] || fail "prepare did not schedule a story preparation retry"

echo "30. Removed legacy routes are not served"
assert_status GET "$BASE_URL/admin/channels/$CHAN_ID/topics" 404 \
  -H "Authorization: Bearer $TOKEN"
assert_status GET "$BASE_URL/channels/$CHAN_ID/subreddits" 404 \
  -H "Authorization: Bearer $TOKEN"
assert_status POST "$BASE_URL/channels/$CHAN_ID/subreddits" 404 \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"subredditName":"AskReddit"}'
