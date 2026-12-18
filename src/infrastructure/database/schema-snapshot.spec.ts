import { MikroORM } from '@mikro-orm/postgresql';
import { Migrator } from '@mikro-orm/migrations';
import * as fs from 'fs';
import * as path from 'path';
import config from './mikro-orm.config';

const migrationsDir = path.join(__dirname, 'migrations');

/**
 * `getSchemaDiff` is private on the Migrator; it is the only way to ask
 * "what would a new migration contain?" without a live database, because the
 * committed snapshot is what the diff is computed against.
 */
type SchemaDiffer = {
  getSchemaDiff(): Promise<SchemaDiff>;
};

interface SchemaDiff {
  up: string[];
  down: string[];
}

function migrationFiles(): string[] {
  return fs
    .readdirSync(migrationsDir)
    .filter((name) => /^Migration.*\.ts$/.test(name))
    .sort();
}

function migrationSql(): string {
  return migrationFiles()
    .map((name) => fs.readFileSync(path.join(migrationsDir, name), 'utf-8'))
    .join('\n');
}

describe('Migration schema snapshot', () => {
  let orm: MikroORM;

  beforeAll(async () => {
    orm = await MikroORM.init({ ...config, connect: false });
  });

  afterAll(async () => {
    await orm.close(true);
  });

  it('matches the current entities, so a new migration would be empty', async () => {
    const differ = new Migrator(orm.em) as unknown as SchemaDiffer;
    const diff = await differ.getSchemaDiff();

    expect({ up: diff.up, down: diff.down }).toEqual({ up: [], down: [] });
  });

  describe('committed migrations', () => {
    it('are migrations that only contain generated statements', () => {
      expect(migrationFiles()).toHaveLength(1);

      // A generated down migration drops columns it added; data rewrites,
      // renames and hand-written column alters are still rejected.
      const statements = migrationSql().match(
        /rename column|alter column|update "|insert into/gi,
      );

      expect(statements).toBeNull();
    });

    it('create every table the entities declare, including the pivot tables', () => {
      const sql = migrationSql();
      const missing = Object.values(orm.getMetadata().getAll())
        .map((meta) => meta.tableName)
        .filter((table) => !sql.includes(`create table "${table}"`));

      expect(missing).toEqual([]);
      expect(sql).not.toContain('channel_subreddit');
      expect(sql).not.toContain('channel_post_progress');
      expect(sql).toContain('"channel_id"');
      expect(sql).toContain('"subreddit_id"');
      expect(sql).toContain('"post_id"');
      expect(sql).not.toContain('"cluster_id"');
      expect(sql).not.toContain('segment_talk_subtype_check');
      expect(sql).toContain('"slot_id" uuid null');
      expect(sql).toContain('"slot_kind" varchar(255) null');
      expect(sql).toContain('segment_slot_kind_check');
      expect(sql).toContain('"segment_slot_id_foreign"');
      expect(sql).toContain('create table "post_media"');
      expect(sql).toContain('"perceptual_hash" varchar(32) null');
      expect(sql).toContain('"ocr_text" text null');
      expect(sql).toContain('"ocr_confidence" double precision null');
      expect(sql).toContain('"local_features" text null');
      expect(sql).toContain('post_media_ocr_confidence_range');
      expect(sql).toContain('post_media_ocr_text_length');
      expect(sql).toContain('post_media_local_features_length');
      expect(sql).toContain('"link_snapshot" jsonb');
      expect(sql).toContain('"author" varchar(255) null');
      expect(sql).toContain('"post_id" uuid not null');
      expect(sql).toContain('"post_media_post_id_position_unique"');
      expect(sql).toContain('on "post_media" ("post_id")');
      expect(sql).toContain('create table "story"');
      expect(sql).toContain('create table "story_item"');
      expect(sql).toContain('create table "story_match"');
      expect(sql).toContain('"quality_reason_codes" jsonb null');
      expect(sql).toContain('"payload" jsonb not null');
      expect(sql).toContain('"use_by_at" timestamptz not null');
      expect(sql).toContain('story_approved_requires_gated_version');
      expect(sql).toContain('story_item_channel_id_item_kind_item_id_unique');
      expect(sql).toContain('story_item_story_id_item_kind_item_id_unique');
      expect(sql).toContain(
        'story_match_pair_key_method_method_version_unique',
      );
      expect(sql).toContain('on "story_item" ("channel_id", "suppressed")');
      expect(sql).toContain('on "story" ("channel_id", "status", "kind")');
      expect(sql).toContain('story_held_by_slot_id_foreign');
      expect(sql).toContain('story_aired_segment_id_foreign');
    });
  });
});
