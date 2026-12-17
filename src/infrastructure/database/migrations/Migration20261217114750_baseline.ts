import { Migration } from '@mikro-orm/migrations';

export class Migration20261217114750_baseline extends Migration {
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
      `create table "post_media" ("id" uuid not null default gen_random_uuid(), "post_id" uuid not null, "position" int not null, "media_kind" varchar(32) not null, "source_url" text not null, "stored_path" varchar(1024) null, "sha256" varchar(64) null, "width" int null, "height" int null, "fetch_status" varchar(32) not null default 'stored', constraint "post_media_pkey" primary key ("id"), constraint post_media_media_kind_check check (media_kind in ('image', 'video', 'link_preview')), constraint post_media_fetch_status_check check (fetch_status in ('stored', 'failed', 'metadata_only')), constraint post_media_position_non_negative check (position >= 0));`,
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
      `create table "channel" ("id" uuid not null default gen_random_uuid(), "name" varchar(255) not null, "visibility" varchar(255) not null default 'public', "owner_id" uuid null, "current_segment_id" uuid null, "current_play_order" int null, "playhead_started_at" timestamptz null, "last_active_at" timestamptz null, "buffer_claim_id" varchar(255) null, "buffer_claimed_at" timestamptz null, "next_slot_position" int not null default 1, "loop_order" jsonb null, "story_claim_id" varchar(255) null, "story_claimed_at" timestamptz null, "story_retry_at" timestamptz null, "reporter_voice_id" varchar(255) null, "created_at" timestamptz not null default now(), constraint "channel_pkey" primary key ("id"), constraint channel_name_not_empty check (length(trim(name)) > 0), constraint channel_visibility_check check (visibility in ('public', 'private')), constraint channel_play_order_positive check (current_play_order is null or current_play_order >= 1), constraint channel_next_slot_position_positive check (next_slot_position >= 1), constraint channel_loop_order_check check (loop_order is null or (jsonb_typeof(loop_order) = 'array' and jsonb_array_length(loop_order) > 0 and loop_order::text ~ '^\\[[1-9][0-9]*(, [1-9][0-9]*)*\\]\$')));`,
    );
    this.addSql(
      `create index "channel_current_segment_id_index" on "channel" ("current_segment_id");`,
    );
    this.addSql(
      `create index "channel_owner_id_index" on "channel" ("owner_id");`,
    );

    this.addSql(
      `create table "slot" ("id" uuid not null default gen_random_uuid(), "channel_id" uuid not null, "kind" varchar(255) not null, "position" int not null, "duration_seconds" int not null, "story_count" int not null default 1, "focus" text null, "allow_field_reporter" boolean not null default false, "max_items_per_source" int null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), constraint "slot_pkey" primary key ("id"), constraint slot_kind_check check (kind in ('call_in', 'news_roundup')), constraint slot_position_positive check (position >= 1), constraint slot_duration_bounds check (duration_seconds > 0 and duration_seconds <= 7200), constraint slot_story_count_bounds check (story_count >= 1 and story_count <= 5), constraint slot_call_in_settings_check check (kind != 'call_in' or (story_count = 1 and allow_field_reporter = false)), constraint slot_max_items_per_source_check check (max_items_per_source is null or max_items_per_source >= 1));`,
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
      `create table "segment" ("id" uuid not null default gen_random_uuid(), "channel_id" uuid not null, "play_order" int not null, "audio_url" varchar(255) not null, "duration_seconds" real not null, "type" varchar(255) not null, "created_at" timestamptz not null default now(), "title" varchar(255) null, "artist" varchar(255) null, "cluster_id" varchar(255) null, "status" varchar(255) null default 'generating', "script" jsonb null, "outline" text null, constraint "segment_pkey" primary key ("id"), constraint segment_play_order_positive check (play_order >= 1), constraint segment_duration_bounds check (duration_seconds > 0 and duration_seconds <= 7200), constraint segment_type_check check (type in ('music', 'talk', 'jingle', 'break_liner')), constraint segment_status_check check (status is null or status in ('generating', 'ready', 'failed')), constraint segment_music_subtype_check check (type != 'music' or (title is not null and artist is not null)), constraint segment_talk_subtype_check check (type != 'talk' or (cluster_id is not null)));`,
    );
    this.addSql(`create index "segment_type_index" on "segment" ("type");`);
    this.addSql(
      `create index "segment_channel_id_index" on "segment" ("channel_id");`,
    );
    this.addSql(
      `alter table "segment" add constraint "segment_channel_id_play_order_unique" unique ("channel_id", "play_order");`,
    );

    this.addSql(
      `create table "channel_subreddit" ("channel_id" uuid not null, "subreddit_id" uuid not null, constraint "channel_subreddit_pkey" primary key ("channel_id", "subreddit_id"));`,
    );

    this.addSql(
      `create table "channel_post_progress" ("channel_id" uuid not null, "post_id" uuid not null, constraint "channel_post_progress_pkey" primary key ("channel_id", "post_id"));`,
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
      `alter table "channel_subreddit" add constraint "channel_subreddit_channel_id_foreign" foreign key ("channel_id") references "channel" ("id") on update cascade on delete cascade;`,
    );
    this.addSql(
      `alter table "channel_subreddit" add constraint "channel_subreddit_subreddit_id_foreign" foreign key ("subreddit_id") references "subreddit" ("id") on update cascade on delete cascade;`,
    );

    this.addSql(
      `alter table "channel_post_progress" add constraint "channel_post_progress_channel_id_foreign" foreign key ("channel_id") references "channel" ("id") on update cascade on delete cascade;`,
    );
    this.addSql(
      `alter table "channel_post_progress" add constraint "channel_post_progress_post_id_foreign" foreign key ("post_id") references "post" ("id") on update cascade on delete cascade;`,
    );
  }
}
