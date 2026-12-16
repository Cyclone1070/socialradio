import { EntitySchema } from '@mikro-orm/core';
import { Subreddit } from '../../../content/entities/subreddit.entity';
import { Post } from '../../../content/entities/post.entity';
import { Comment } from '../../../content/entities/comment.entity';
import { ScrapeJobRecord } from '../../../content/entities/scrape-job.entity';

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
  },
  indexes: [{ properties: ['subredditId'] }, { properties: ['scrapedAt'] }],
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
    body: { type: 'text', accessor: true },
    score: { type: 'integer', accessor: true },
    parentRedditId: { type: 'string', nullable: true, accessor: true },
    isOp: { type: 'boolean', default: false, accessor: true },
    redditCreatedAt: { type: 'Date', accessor: true },
  },
  indexes: [{ properties: ['postId'] }],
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
