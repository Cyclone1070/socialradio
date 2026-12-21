import { Migration } from '@mikro-orm/migrations';

export class Migration20261218125927_baseline extends Migration {
  override async up(): Promise<void> {
    this.addSql(
      `create table "article" ("id" uuid not null default gen_random_uuid(), "canonical_url" text not null, "title" text not null, "summary" text not null, "content" text null, "publication_name" varchar(255) not null, "author" varchar(255) null, "published_at" timestamptz not null, "first_seen_at" timestamptz not null default now(), constraint "article_pkey" primary key ("id"));`,
    );
    this.addSql(
      `alter table "article" add constraint "article_canonical_url_unique" unique ("canonical_url");`,
    );
    this.addSql(
      `create index "article_published_at_index" on "article" ("published_at");`,
    );

    this.addSql(
      `create table "break_liner" ("id" uuid not null default gen_random_uuid(), "text" varchar(255) not null, "file_path" varchar(255) not null, "duration_seconds" real not null, "created_at" timestamptz not null default now(), constraint "break_liner_pkey" primary key ("id"), constraint break_liner_duration_positive check (duration_seconds > 0));`,
    );
    this.addSql(
      `alter table "break_liner" add constraint "break_liner_file_path_unique" unique ("file_path");`,
    );

    this.addSql(
      `create table "jingle" ("id" uuid not null default gen_random_uuid(), "name" varchar(255) not null, "file_path" varchar(255) not null, "duration_seconds" real not null, "created_at" timestamptz not null default now(), constraint "jingle_pkey" primary key ("id"), constraint jingle_duration_positive check (duration_seconds > 0));`,
    );
    this.addSql(
      `alter table "jingle" add constraint "jingle_file_path_unique" unique ("file_path");`,
    );

    this.addSql(
      `create table "music_track" ("id" uuid not null default gen_random_uuid(), "title" varchar(255) not null, "artist" varchar(255) not null, "file_path" varchar(255) not null, "duration_seconds" real not null, "created_at" timestamptz not null default now(), constraint "music_track_pkey" primary key ("id"), constraint music_track_duration_positive check (duration_seconds > 0));`,
    );
    this.addSql(
      `alter table "music_track" add constraint "music_track_file_path_unique" unique ("file_path");`,
    );

    this.addSql(
      `create table "rss_feed" ("id" uuid not null default gen_random_uuid(), "name" varchar(255) not null, "url" varchar(2048) not null, "last_fetched_at" timestamptz null, "fetch_started_at" timestamptz null, "fetch_cooldown_until" timestamptz null, "fetch_claim_id" varchar(255) null, "etag" varchar(1024) null, "last_modified" varchar(255) null, "created_at" timestamptz not null default now(), constraint "rss_feed_pkey" primary key ("id"), constraint rss_feed_name_not_empty check (length(trim(name)) > 0), constraint rss_feed_url_not_empty check (length(trim(url)) > 0));`,
    );
    this.addSql(
      `alter table "rss_feed" add constraint "rss_feed_url_unique" unique ("url");`,
    );
    this.addSql(
      `create index "rss_feed_fetch_cooldown_until_index" on "rss_feed" ("fetch_cooldown_until");`,
    );

    this.addSql(
      `create table "article_source" ("id" uuid not null default gen_random_uuid(), "article_id" uuid not null, "rss_feed_id" uuid not null, "guid" varchar(1024) not null, "original_url" text not null, "fetched_at" timestamptz not null default now(), constraint "article_source_pkey" primary key ("id"));`,
    );
    this.addSql(
      `create index "article_source_rss_feed_id_index" on "article_source" ("rss_feed_id");`,
    );
    this.addSql(
      `alter table "article_source" add constraint "article_source_rss_feed_id_guid_unique" unique ("rss_feed_id", "guid");`,
    );
    this.addSql(
      `alter table "article_source" add constraint "article_source_article_id_rss_feed_id_unique" unique ("article_id", "rss_feed_id");`,
    );

    this.addSql(
      `create table "scrape_job" ("id" uuid not null default gen_random_uuid(), "dedupe_key" varchar(255) not null, "subreddit" varchar(255) not null, "state" varchar(20) not null default 'queued', "attempts" int not null default 0, "requested_at" timestamptz not null default now(), "run_at" timestamptz not null default now(), "leased_until" timestamptz null, "lease_owner" varchar(255) null, "started_at" timestamptz null, "finished_at" timestamptz null, "last_error" text null, "created_at" timestamptz not null default now(), constraint "scrape_job_pkey" primary key ("id"), constraint scrape_job_state_check check (state in ('queued', 'running', 'done', 'failed')));`,
    );
    this.addSql(
      `create unique index "scrape_job_active_dedupe" on "scrape_job" ("dedupe_key") where state in ('queued', 'running');`,
    );
    this.addSql(
      `create index "scrape_job_state_run_at_index" on "scrape_job" ("state", "run_at");`,
    );
    this.addSql(
      `create index "scrape_job_leased_until_index" on "scrape_job" ("leased_until");`,
    );

    this.addSql(
      `create table "story_match" ("id" uuid not null default gen_random_uuid(), "pair_key" varchar(255) not null, "left_kind" varchar(32) not null, "left_item_id" uuid not null, "right_kind" varchar(32) not null, "right_item_id" uuid not null, "method" varchar(32) not null, "score" double precision null, "same_story" boolean not null, "method_version" varchar(255) not null, "created_at" timestamptz not null default now(), constraint "story_match_pkey" primary key ("id"), constraint story_match_method_check check (method in ('exact', 'minhash', 'simhash', 'image')), constraint story_match_left_kind_check check (left_kind in ('reddit_post', 'rss_article')), constraint story_match_right_kind_check check (right_kind in ('reddit_post', 'rss_article')));`,
    );
    this.addSql(
      `alter table "story_match" add constraint "story_match_pair_key_method_method_version_unique" unique ("pair_key", "method", "method_version");`,
    );

    this.addSql(
      `create table "subreddit" ("id" uuid not null default gen_random_uuid(), "name" varchar(255) not null, "comment_sort" varchar(255) not null default 'top', "last_scraped_at" timestamptz null, "scrape_started_at" timestamptz null, "scrape_cooldown_until" timestamptz null, "scrape_claim_id" varchar(255) null, "created_at" timestamptz not null default now(), constraint "subreddit_pkey" primary key ("id"), constraint subreddit_name_not_empty check (length(trim(name)) > 0), constraint subreddit_comment_sort_check check (comment_sort in ('top', 'controversial')));`,
    );
    this.addSql(
      `alter table "subreddit" add constraint "subreddit_name_unique" unique ("name");`,
    );

    this.addSql(
      `create table "post" ("id" uuid not null default gen_random_uuid(), "subreddit_id" uuid not null, "reddit_id" varchar(255) not null, "title" text not null, "body" text not null, "score" int not null default 0, "author" varchar(255) null, "url" text null, "kind" varchar(32) not null default 'unknown', "link_url" text null, "link_snapshot" jsonb null, "reddit_created_at" timestamptz not null, "scraped_at" timestamptz not null default now(), constraint "post_pkey" primary key ("id"), constraint post_kind_check check (kind in ('text', 'image', 'gallery', 'link', 'reddit_link', 'video', 'unknown')));`,
    );
    this.addSql(
      `alter table "post" add constraint "post_reddit_id_unique" unique ("reddit_id");`,
    );
    this.addSql(
      `create index "post_subreddit_id_index" on "post" ("subreddit_id");`,
    );
    this.addSql(
      `create index "post_scraped_at_index" on "post" ("scraped_at");`,
    );

    this.addSql(
      `create table "post_media" ("id" uuid not null default gen_random_uuid(), "post_id" uuid not null, "position" int not null, "media_kind" varchar(32) not null, "source_url" text not null, "stored_path" varchar(1024) null, "sha256" varchar(64) null, "perceptual_hash" varchar(32) null, "ocr_text" text null, "ocr_confidence" double precision null, "local_features" text null, "width" int null, "height" int null, "fetch_status" varchar(32) not null default 'stored', constraint "post_media_pkey" primary key ("id"), constraint post_media_media_kind_check check (media_kind in ('image', 'video', 'link_preview')), constraint post_media_fetch_status_check check (fetch_status in ('stored', 'failed', 'metadata_only')), constraint post_media_position_non_negative check (position >= 0), constraint post_media_ocr_confidence_range check (ocr_confidence is null or (ocr_confidence >= 0 and ocr_confidence <= 1)), constraint post_media_ocr_text_length check (ocr_text is null or char_length(ocr_text) <= 2000), constraint post_media_local_features_length check (local_features is null or char_length(local_features) <= 65536));`,
    );
    this.addSql(
      `create index "post_media_post_id_index" on "post_media" ("post_id");`,
    );
    this.addSql(
      `alter table "post_media" add constraint "post_media_post_id_position_unique" unique ("post_id", "position");`,
    );

    this.addSql(
      `create table "comment" ("id" uuid not null default gen_random_uuid(), "post_id" uuid not null, "reddit_id" varchar(255) not null, "author" varchar(255) null, "body" text not null, "score" int not null, "parent_reddit_id" varchar(255) null, "is_op" boolean not null default false, "reddit_created_at" timestamptz not null, constraint "comment_pkey" primary key ("id"));`,
    );
    this.addSql(
      `alter table "comment" add constraint "comment_reddit_id_unique" unique ("reddit_id");`,
    );
    this.addSql(
      `create index "comment_post_id_index" on "comment" ("post_id");`,
    );

    this.addSql(
      `create table "user" ("id" uuid not null default gen_random_uuid(), "email" varchar(255) not null, "password_hash" varchar(255) not null, "role" varchar(255) not null default 'user', "created_at" timestamptz not null default now(), constraint "user_pkey" primary key ("id"), constraint user_role_check check (role in ('user', 'admin')));`,
    );
    this.addSql(
      `alter table "user" add constraint "user_email_unique" unique ("email");`,
    );

    this.addSql(
      `create table "channel" ("id" uuid not null default gen_random_uuid(), "name" varchar(255) not null, "visibility" varchar(255) not null default 'public', "owner_id" uuid null, "current_segment_id" uuid null, "current_play_order" int null, "playhead_started_at" timestamptz null, "last_active_at" timestamptz null, "buffer_claim_id" varchar(255) null, "buffer_claimed_at" timestamptz null, "next_slot_position" int not null default 1, "loop_order" jsonb null, "story_claim_id" varchar(255) null, "story_claimed_at" timestamptz null, "story_retry_at" timestamptz null, "created_at" timestamptz not null default now(), constraint "channel_pkey" primary key ("id"), constraint channel_name_not_empty check (length(trim(name)) > 0), constraint channel_visibility_check check (visibility in ('public', 'private')), constraint channel_play_order_positive check (current_play_order is null or current_play_order >= 1), constraint channel_next_slot_position_positive check (next_slot_position >= 1), constraint channel_loop_order_check check (loop_order is null or (jsonb_typeof(loop_order) = 'array' and jsonb_array_length(loop_order) > 0 and loop_order::text ~ '^\\[[1-9][0-9]*(, [1-9][0-9]*)*\\]\$')));`,
    );
    this.addSql(
      `create index "channel_current_segment_id_index" on "channel" ("current_segment_id");`,
    );
    this.addSql(
      `create index "channel_owner_id_index" on "channel" ("owner_id");`,
    );

    this.addSql(
      `create table "slot" ("id" uuid not null default gen_random_uuid(), "channel_id" uuid not null, "kind" varchar(255) not null, "position" int not null, "duration_seconds" int not null, "story_count" int not null default 1, "focus" text null, "max_items_per_source" int null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), constraint "slot_pkey" primary key ("id"), constraint slot_kind_check check (kind in ('call_in', 'news_roundup')), constraint slot_position_positive check (position >= 1), constraint slot_duration_bounds check (duration_seconds > 0 and duration_seconds <= 7200), constraint slot_story_count_bounds check (story_count >= 1 and story_count <= 5), constraint slot_call_in_settings_check check (kind != 'call_in' or story_count = 1), constraint slot_max_items_per_source_check check (max_items_per_source is null or max_items_per_source >= 1));`,
    );
    this.addSql(
      `create index "slot_channel_id_index" on "slot" ("channel_id");`,
    );
    this.addSql(
      `alter table "slot" add constraint "slot_channel_id_position_unique" unique ("channel_id", "position");`,
    );

    this.addSql(
      `create table "slot_source" ("id" uuid not null default gen_random_uuid(), "slot_id" uuid not null, "source_kind" varchar(255) not null, "reddit_source_id" uuid null, "rss_feed_id" uuid null, constraint "slot_source_pkey" primary key ("id"), constraint slot_source_kind_check check (source_kind in ('reddit', 'rss')), constraint slot_source_exactly_one_source_check check ((reddit_source_id is null) <> (rss_feed_id is null)), constraint slot_source_kind_match_check check ((source_kind = 'reddit' and reddit_source_id is not null) or (source_kind = 'rss' and rss_feed_id is not null)));`,
    );
    this.addSql(
      `alter table "slot_source" add constraint "slot_source_slot_id_reddit_source_id_unique" unique ("slot_id", "reddit_source_id");`,
    );
    this.addSql(
      `alter table "slot_source" add constraint "slot_source_slot_id_rss_feed_id_unique" unique ("slot_id", "rss_feed_id");`,
    );

    this.addSql(
      `create table "segment" ("id" uuid not null default gen_random_uuid(), "channel_id" uuid not null, "play_order" int not null, "audio_url" varchar(255) not null, "duration_seconds" real not null, "type" varchar(255) not null, "created_at" timestamptz not null default now(), "slot_id" uuid null, "slot_kind" varchar(255) null, "title" varchar(255) null, "artist" varchar(255) null, "status" varchar(255) null default 'generating', "script" jsonb null, constraint "segment_pkey" primary key ("id"), constraint segment_play_order_positive check (play_order >= 1), constraint segment_duration_bounds check (duration_seconds > 0 and duration_seconds <= 7200), constraint segment_type_check check (type in ('music', 'talk', 'jingle', 'break_liner')), constraint segment_status_check check (status is null or status in ('generating', 'ready', 'failed')), constraint segment_music_subtype_check check (type != 'music' or (title is not null and artist is not null)), constraint segment_slot_kind_check check (slot_kind is null or slot_kind in ('call_in', 'news_roundup')));`,
    );
    this.addSql(`create index "segment_type_index" on "segment" ("type");`);
    this.addSql(
      `create index "segment_channel_id_index" on "segment" ("channel_id");`,
    );
    this.addSql(
      `alter table "segment" add constraint "segment_channel_id_play_order_unique" unique ("channel_id", "play_order");`,
    );

    this.addSql(
      `create table "story" ("id" uuid not null default gen_random_uuid(), "channel_id" uuid not null, "kind" varchar(32) not null, "status" varchar(32) not null, "title" text not null, "material_version" int not null default 1, "gated_version" int not null default 0, "gate_attempts" int not null default 0, "quality_score" int null, "quality_verdict" varchar(16) null, "quality_reason" text null, "quality_reason_codes" jsonb null, "gate_prompt_version" varchar(255) null, "gated_at" timestamptz null, "use_by_at" timestamptz not null, "parked_reason" varchar(32) null, "held_by_slot_id" uuid null, "held_by_claim_id" varchar(255) null, "held_at" timestamptz null, "aired_segment_id" uuid null, "aired_at" timestamptz null, "cooldown_until" timestamptz null, "script_rejection_count" int not null default 0, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), constraint "story_pkey" primary key ("id"), constraint story_kind_check check (kind in ('call_in', 'news_roundup')), constraint story_status_check check (status in ('open', 'approved', 'parked', 'held', 'aired')), constraint story_material_version_positive check (material_version >= 1), constraint story_gated_version_bounds check (gated_version >= 0 and gated_version <= material_version), constraint story_gate_attempts_non_negative check (gate_attempts >= 0), constraint story_quality_score_bounds check (quality_score is null or (quality_score >= 0 and quality_score <= 100)), constraint story_quality_verdict_check check (quality_verdict is null or quality_verdict in ('good', 'bad')), constraint story_parked_reason_check check (parked_reason is null or parked_reason in ('precheck_failed', 'gate_failed', 'stale', 'duplicate', 'writer_rejected')), constraint story_approved_requires_gated_version check (status != 'approved' or gated_version = material_version), constraint story_aired_requires_aired_at check (status != 'aired' or aired_at is not null), constraint story_script_rejection_count_non_negative check (script_rejection_count >= 0));`,
    );
    this.addSql(
      `create index "story_channel_id_status_kind_index" on "story" ("channel_id", "status", "kind");`,
    );
    this.addSql(
      `create index "story_use_by_at_index" on "story" ("use_by_at");`,
    );
    this.addSql(
      `create index "story_cooldown_until_index" on "story" ("cooldown_until");`,
    );
    this.addSql(
      `create index "story_aired_segment_id_index" on "story" ("aired_segment_id");`,
    );

    this.addSql(
      `create table "story_item" ("id" uuid not null default gen_random_uuid(), "channel_id" uuid not null, "story_id" uuid not null, "item_kind" varchar(32) not null, "item_id" uuid not null, "source_kind" varchar(16) not null, "source_id" uuid not null, "source_name" varchar(255) not null, "title" text not null, "url" text not null, "author" varchar(255) null, "score" int null, "published_at" timestamptz not null, "payload" jsonb not null, "suppressed" boolean not null default false, "position" int not null, "added_at" timestamptz not null default now(), constraint "story_item_pkey" primary key ("id"), constraint story_item_kind_check check (item_kind in ('reddit_post', 'rss_article')), constraint story_item_source_kind_check check (source_kind in ('reddit', 'rss')), constraint story_item_position_non_negative check (position >= 0));`,
    );
    this.addSql(
      `create index "story_item_channel_id_suppressed_index" on "story_item" ("channel_id", "suppressed");`,
    );
    this.addSql(
      `alter table "story_item" add constraint "story_item_channel_id_item_kind_item_id_unique" unique ("channel_id", "item_kind", "item_id");`,
    );
    this.addSql(
      `alter table "story_item" add constraint "story_item_story_id_item_kind_item_id_unique" unique ("story_id", "item_kind", "item_id");`,
    );

    this.addSql(
      `alter table "article_source" add constraint "article_source_article_id_foreign" foreign key ("article_id") references "article" ("id") on update cascade on delete cascade;`,
    );
    this.addSql(
      `alter table "article_source" add constraint "article_source_rss_feed_id_foreign" foreign key ("rss_feed_id") references "rss_feed" ("id") on update cascade on delete cascade;`,
    );

    this.addSql(
      `alter table "post" add constraint "post_subreddit_id_foreign" foreign key ("subreddit_id") references "subreddit" ("id") on update cascade on delete cascade;`,
    );

    this.addSql(
      `alter table "post_media" add constraint "post_media_post_id_foreign" foreign key ("post_id") references "post" ("id") on update cascade on delete cascade;`,
    );

    this.addSql(
      `alter table "comment" add constraint "comment_post_id_foreign" foreign key ("post_id") references "post" ("id") on update cascade on delete cascade;`,
    );

    this.addSql(
      `alter table "channel" add constraint "channel_owner_id_foreign" foreign key ("owner_id") references "user" ("id") on update cascade on delete set null;`,
    );
    this.addSql(
      `alter table "channel" add constraint "channel_current_segment_id_foreign" foreign key ("current_segment_id") references "segment" ("id") on update cascade on delete set null deferrable initially deferred;`,
    );

    this.addSql(
      `alter table "slot" add constraint "slot_channel_id_foreign" foreign key ("channel_id") references "channel" ("id") on update cascade on delete cascade;`,
    );

    this.addSql(
      `alter table "slot_source" add constraint "slot_source_slot_id_foreign" foreign key ("slot_id") references "slot" ("id") on update cascade on delete cascade;`,
    );
    this.addSql(
      `alter table "slot_source" add constraint "slot_source_reddit_source_id_foreign" foreign key ("reddit_source_id") references "subreddit" ("id") on update cascade on delete restrict;`,
    );
    this.addSql(
      `alter table "slot_source" add constraint "slot_source_rss_feed_id_foreign" foreign key ("rss_feed_id") references "rss_feed" ("id") on update cascade on delete restrict;`,
    );

    this.addSql(
      `alter table "segment" add constraint "segment_channel_id_foreign" foreign key ("channel_id") references "channel" ("id") on update cascade on delete cascade;`,
    );
    this.addSql(
      `alter table "segment" add constraint "segment_slot_id_foreign" foreign key ("slot_id") references "slot" ("id") on update cascade on delete set null;`,
    );

    this.addSql(
      `alter table "story" add constraint "story_channel_id_foreign" foreign key ("channel_id") references "channel" ("id") on update cascade on delete cascade;`,
    );
    this.addSql(
      `alter table "story" add constraint "story_held_by_slot_id_foreign" foreign key ("held_by_slot_id") references "slot" ("id") on update cascade on delete set null;`,
    );
    this.addSql(
      `alter table "story" add constraint "story_aired_segment_id_foreign" foreign key ("aired_segment_id") references "segment" ("id") on update cascade on delete set null;`,
    );

    this.addSql(
      `alter table "story_item" add constraint "story_item_channel_id_foreign" foreign key ("channel_id") references "channel" ("id") on update cascade on delete cascade;`,
    );
    this.addSql(
      `alter table "story_item" add constraint "story_item_story_id_foreign" foreign key ("story_id") references "story" ("id") on update cascade on delete cascade;`,
    );

    this.addSql(
      `create table "segment_voice_cast" ("id" uuid not null default gen_random_uuid(), "segment_id" uuid not null, "speaker" varchar(255) not null, "voice_id" varchar(255) not null, "voice_catalog_version" varchar(255) not null, "created_at" timestamptz not null default now(), constraint "segment_voice_cast_pkey" primary key ("id"), constraint segment_voice_cast_speaker_not_empty check (length(trim(speaker)) > 0), constraint segment_voice_cast_voice_id_not_empty check (length(trim(voice_id)) > 0), constraint segment_voice_cast_catalog_version_not_empty check (length(trim(voice_catalog_version)) > 0));`,
    );

    this.addSql(
      `create index "segment_voice_cast_segment_id_index" on "segment_voice_cast" ("segment_id");`,
    );

    this.addSql(
      `alter table "segment_voice_cast" add constraint "segment_voice_cast_segment_id_speaker_unique" unique ("segment_id", "speaker");`,
    );

    this.addSql(
      `create table "channel_voice_rotation" ("id" uuid not null default gen_random_uuid(), "channel_id" uuid not null, "speaker" varchar(255) not null, "last_voice_id" varchar(255) not null, "voice_catalog_version" varchar(255) not null, "updated_at" timestamptz not null default now(), constraint "channel_voice_rotation_pkey" primary key ("id"), constraint channel_voice_rotation_speaker_not_empty check (length(trim(speaker)) > 0), constraint channel_voice_rotation_last_voice_not_empty check (length(trim(last_voice_id)) > 0), constraint channel_voice_rotation_catalog_version_not_empty check (length(trim(voice_catalog_version)) > 0));`,
    );

    this.addSql(
      `alter table "channel_voice_rotation" add constraint "channel_voice_rotation_channel_id_speaker_unique" unique ("channel_id", "speaker");`,
    );

    this.addSql(
      `alter table "segment_voice_cast" add constraint "segment_voice_cast_segment_id_foreign" foreign key ("segment_id") references "segment" ("id") on update cascade on delete cascade;`,
    );

    this.addSql(
      `alter table "channel_voice_rotation" add constraint "channel_voice_rotation_channel_id_foreign" foreign key ("channel_id") references "channel" ("id") on update cascade on delete cascade;`,
    );
  }
}
