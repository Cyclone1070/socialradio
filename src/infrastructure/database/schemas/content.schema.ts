import { EntitySchema } from '@mikro-orm/core';
import { Subreddit } from '../../../content/entities/subreddit.entity';
import { Post } from '../../../content/entities/post.entity';
import { Comment } from '../../../content/entities/comment.entity';
import { PostMedia } from '../../../content/entities/post-media.entity';
import { ScrapeJobRecord } from '../../../content/entities/scrape-job.entity';
import { RssFeed } from '../../../content/entities/rss-feed.entity';
import { Article } from '../../../content/entities/article.entity';
import { ArticleSource } from '../../../content/entities/article-source.entity';

export const SubredditSchema = new EntitySchema<Subreddit>({
  class: Subreddit,
  tableName: 'subreddit',
  properties: {
    id: {
      type: 'uuid',
      primary: true,
      defaultRaw: 'gen_random_uuid()',
      accessor: true,
    },
    name: { type: 'string', unique: true, accessor: true },
    commentSort: { type: 'string', default: 'top', accessor: true },
    lastScrapedAt: { type: 'Date', nullable: true, accessor: true },
    scrapeStartedAt: { type: 'Date', nullable: true, accessor: true },
    scrapeCooldownUntil: { type: 'Date', nullable: true, accessor: true },
    scrapeClaimId: { type: 'string', nullable: true, accessor: true },
    createdAt: {
      type: 'Date',
      defaultRaw: 'now()',
      accessor: true,
    },
  },
  checks: [
    {
      name: 'subreddit_name_not_empty',
      expression: 'length(trim(name)) > 0',
    },
    {
      name: 'subreddit_comment_sort_check',
      expression: "comment_sort in ('top', 'controversial')",
    },
  ],
});

export const PostSchema = new EntitySchema<Post>({
  class: Post,
  tableName: 'post',
  properties: {
    id: {
      type: 'uuid',
      primary: true,
      defaultRaw: 'gen_random_uuid()',
      accessor: true,
    },
    subredditId: {
      kind: 'm:1',
      entity: () => Subreddit,
      joinColumn: 'subreddit_id',
      mapToPk: true,
      deleteRule: 'cascade',
    },
    redditId: { type: 'string', unique: true, accessor: true },
    title: { type: 'text', accessor: true },
    body: { type: 'text', accessor: true },
    score: { type: 'integer', accessor: true },
    author: { type: 'string', length: 255, nullable: true, accessor: true },
    url: { type: 'text', nullable: true, accessor: true },
    kind: {
      type: 'string',
      length: 32,
      default: 'unknown',
      accessor: true,
    },
    linkUrl: { type: 'text', nullable: true, accessor: true },
    linkSnapshot: { type: 'json', nullable: true, accessor: true },
    redditCreatedAt: { type: 'Date', accessor: true },
    scrapedAt: {
      type: 'Date',
      defaultRaw: 'now()',
      accessor: true,
    },
    comments: {
      kind: '1:m',
      entity: () => Comment,
      mappedBy: 'postId',
    },
    media: {
      kind: '1:m',
      entity: () => PostMedia,
      mappedBy: 'postId',
    },
  },
  indexes: [{ properties: ['subredditId'] }, { properties: ['scrapedAt'] }],
  checks: [
    {
      name: 'post_kind_check',
      expression:
        "kind in ('text', 'image', 'gallery', 'link', 'reddit_link', 'video', 'unknown')",
    },
  ],
});

export const CommentSchema = new EntitySchema<Comment>({
  class: Comment,
  tableName: 'comment',
  properties: {
    id: {
      type: 'uuid',
      primary: true,
      defaultRaw: 'gen_random_uuid()',
      accessor: true,
    },
    postId: {
      kind: 'm:1',
      entity: () => Post,
      joinColumn: 'post_id',
      mapToPk: true,
      deleteRule: 'cascade',
    },
    redditId: { type: 'string', unique: true, accessor: true },
    author: { type: 'string', length: 255, nullable: true, accessor: true },
    body: { type: 'text', accessor: true },
    score: { type: 'integer', accessor: true },
    parentRedditId: { type: 'string', nullable: true, accessor: true },
    isOp: { type: 'boolean', default: false, accessor: true },
    redditCreatedAt: { type: 'Date', accessor: true },
  },
  indexes: [{ properties: ['postId'] }],
});

export const PostMediaSchema = new EntitySchema<PostMedia>({
  class: PostMedia,
  tableName: 'post_media',
  properties: {
    id: {
      type: 'uuid',
      primary: true,
      defaultRaw: 'gen_random_uuid()',
      accessor: true,
    },
    postId: {
      kind: 'm:1',
      entity: () => Post,
      joinColumn: 'post_id',
      mapToPk: true,
      deleteRule: 'cascade',
    },
    position: { type: 'integer', accessor: true },
    mediaKind: { type: 'string', length: 32, accessor: true },
    sourceUrl: { type: 'text', accessor: true },
    storedPath: {
      type: 'string',
      length: 1024,
      nullable: true,
      accessor: true,
    },
    sha256: {
      type: 'string',
      length: 64,
      nullable: true,
      accessor: true,
    },
    perceptualHash: {
      type: 'string',
      length: 32,
      nullable: true,
      accessor: true,
    },
    ocrText: { type: 'text', nullable: true, accessor: true },
    ocrConfidence: { type: 'double', nullable: true, accessor: true },
    localFeatures: { type: 'text', nullable: true, accessor: true },
    width: { type: 'integer', nullable: true, accessor: true },
    height: { type: 'integer', nullable: true, accessor: true },
    fetchStatus: { type: 'string', length: 32, accessor: true },
  },
  uniques: [{ properties: ['postId', 'position'] }],
  indexes: [{ properties: ['postId'] }],
  checks: [
    {
      name: 'post_media_media_kind_check',
      expression: "media_kind in ('image', 'video', 'link_preview')",
    },
    {
      name: 'post_media_fetch_status_check',
      expression: "fetch_status in ('stored', 'failed', 'metadata_only')",
    },
    {
      name: 'post_media_position_non_negative',
      expression: 'position >= 0',
    },
    {
      name: 'post_media_ocr_confidence_range',
      expression:
        'ocr_confidence is null or (ocr_confidence >= 0 and ocr_confidence <= 1)',
    },
    {
      name: 'post_media_ocr_text_length',
      expression: 'ocr_text is null or char_length(ocr_text) <= 2000',
    },
    {
      name: 'post_media_local_features_length',
      expression:
        'local_features is null or char_length(local_features) <= 65536',
    },
  ],
});

export const ScrapeJobSchema = new EntitySchema<ScrapeJobRecord>({
  class: ScrapeJobRecord,
  tableName: 'scrape_job',
  properties: {
    id: {
      type: 'uuid',
      primary: true,
      defaultRaw: 'gen_random_uuid()',
      accessor: true,
    },
    dedupeKey: { type: 'string', accessor: true },
    subreddit: { type: 'string', accessor: true },
    state: {
      type: 'string',
      length: 20,
      default: 'queued',
      accessor: true,
    },
    attempts: { type: 'integer', default: 0, accessor: true },
    requestedAt: {
      type: 'Date',
      defaultRaw: 'now()',
      accessor: true,
    },
    runAt: { type: 'Date', defaultRaw: 'now()', accessor: true },
    leasedUntil: { type: 'Date', nullable: true, accessor: true },
    leaseOwner: { type: 'string', nullable: true, accessor: true },
    startedAt: { type: 'Date', nullable: true, accessor: true },
    finishedAt: { type: 'Date', nullable: true, accessor: true },
    lastError: { type: 'text', nullable: true, accessor: true },
    createdAt: {
      type: 'Date',
      defaultRaw: 'now()',
      accessor: true,
    },
  },
  checks: [
    {
      name: 'scrape_job_state_check',
      expression: "state in ('queued', 'running', 'done', 'failed')",
    },
  ],
  indexes: [
    {
      name: 'scrape_job_active_dedupe',
      expression: `create unique index "scrape_job_active_dedupe" on "scrape_job" ("dedupe_key") where state in ('queued', 'running')`,
    },
    { properties: ['state', 'runAt'] },
    { properties: ['leasedUntil'] },
  ],
});

export const RssFeedSchema = new EntitySchema<RssFeed>({
  class: RssFeed,
  tableName: 'rss_feed',
  properties: {
    id: {
      type: 'uuid',
      primary: true,
      defaultRaw: 'gen_random_uuid()',
      accessor: true,
    },
    name: { type: 'string', length: 255, accessor: true },
    url: {
      type: 'string',
      length: 2048,
      unique: true,
      accessor: true,
    },
    lastFetchedAt: { type: 'Date', nullable: true, accessor: true },
    fetchStartedAt: { type: 'Date', nullable: true, accessor: true },
    fetchCooldownUntil: { type: 'Date', nullable: true, accessor: true },
    fetchClaimId: { type: 'string', nullable: true, accessor: true },
    etag: { type: 'string', length: 1024, nullable: true, accessor: true },
    lastModified: { type: 'string', nullable: true, accessor: true },
    createdAt: {
      type: 'Date',
      defaultRaw: 'now()',
      accessor: true,
    },
  },
  indexes: [{ properties: ['fetchCooldownUntil'] }],
  checks: [
    { name: 'rss_feed_name_not_empty', expression: 'length(trim(name)) > 0' },
    { name: 'rss_feed_url_not_empty', expression: 'length(trim(url)) > 0' },
  ],
});

export const ArticleSchema = new EntitySchema<Article>({
  class: Article,
  tableName: 'article',
  properties: {
    id: {
      type: 'uuid',
      primary: true,
      defaultRaw: 'gen_random_uuid()',
      accessor: true,
    },
    canonicalUrl: { type: 'text', unique: true, accessor: true },
    title: { type: 'text', accessor: true },
    summary: { type: 'text', accessor: true },
    content: { type: 'text', nullable: true, accessor: true },
    publicationName: { type: 'string', length: 255, accessor: true },
    author: { type: 'string', length: 255, nullable: true, accessor: true },
    publishedAt: { type: 'Date', accessor: true },
    firstSeenAt: {
      type: 'Date',
      defaultRaw: 'now()',
      accessor: true,
    },
  },
  indexes: [{ properties: ['publishedAt'] }],
});

export const ArticleSourceSchema = new EntitySchema<ArticleSource>({
  class: ArticleSource,
  tableName: 'article_source',
  properties: {
    id: {
      type: 'uuid',
      primary: true,
      defaultRaw: 'gen_random_uuid()',
      accessor: true,
    },
    articleId: {
      kind: 'm:1',
      entity: () => Article,
      joinColumn: 'article_id',
      mapToPk: true,
      deleteRule: 'cascade',
    },
    rssFeedId: {
      kind: 'm:1',
      entity: () => RssFeed,
      joinColumn: 'rss_feed_id',
      mapToPk: true,
      deleteRule: 'cascade',
    },
    guid: { type: 'string', length: 1024, accessor: true },
    originalUrl: { type: 'text', accessor: true },
    fetchedAt: {
      type: 'Date',
      defaultRaw: 'now()',
      accessor: true,
    },
  },
  uniques: [
    { properties: ['rssFeedId', 'guid'] },
    { properties: ['articleId', 'rssFeedId'] },
  ],
  indexes: [{ properties: ['rssFeedId'] }],
});
