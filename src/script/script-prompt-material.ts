import type { StoryMaterial } from '../story/types/story.types';
import type { ScriptRequest, ScriptTurn } from './types/script.types';
import { readContinuityDirective } from './opening';
import { wordBudgetForDuration } from './script-validator';

type StoryItemPayload = StoryMaterial['items'][number]['payload'];
type LinkSnapshotValue = NonNullable<StoryItemPayload['linkSnapshot']>;
type MediaEntry = StoryItemPayload['media'][number];

export function formatSlotBrief(request: ScriptRequest): string {
  const { slot } = request;
  const continuity = readContinuityDirective(request.continuityDirective);
  const budget = wordBudgetForDuration(slot.durationSeconds);
  return [
    '=== SLOT BRIEF ===',
    `Slot id: ${slot.id}`,
    `Kind: ${slot.kind}`,
    `Duration: ${slot.durationSeconds} seconds`,
    `Target spoken words: ${budget.targetWords} (acceptable range ${budget.minWords}-${budget.maxWords})`,
    `Focus: ${slot.focus?.trim() ? slot.focus.trim() : '(none)'}`,
    `field reporter allowed: ${slot.allowFieldReporter ? 'yes' : 'no'}`,
    `Reporter story: ${request.reporterStoryId ?? '(none)'}`,
    `Continuity directive${continuity.kind ? ` [${continuity.kind}]` : ''}: ${
      continuity.directive ?? '(none)'
    }`,
  ].join('\n');
}

function formatLinkSnapshot(snapshot: LinkSnapshotValue | null): string[] {
  if (!snapshot) return ['Link snapshot: (none)'];
  const lines = [
    'Link snapshot:',
    `  status: ${snapshot.status}`,
    `  canonicalUrl: ${snapshot.canonicalUrl ?? '(none)'}`,
    `  finalUrl: ${snapshot.finalUrl ?? '(none)'}`,
    `  title: ${snapshot.title ?? '(none)'}`,
    `  siteName: ${snapshot.siteName ?? '(none)'}`,
    `  author: ${snapshot.author ?? '(none)'}`,
    `  publishedAt: ${snapshot.publishedAt ?? '(none)'}`,
    '  text:',
    snapshot.text ?? '(none)',
    `  truncated: ${snapshot.truncated}`,
    `  failureCode: ${snapshot.failureCode ?? '(none)'}`,
    `  contentHash: ${snapshot.contentHash ?? '(none)'}`,
    `  images (${snapshot.images.length}):`,
  ];
  for (const image of snapshot.images) {
    lines.push(
      `    - position=${image.position} storedPath=${image.storedPath ?? '(none)'} sha256=${image.sha256 ?? '(none)'} width=${image.width ?? '(none)'} height=${image.height ?? '(none)'} caption=${image.caption ?? '(none)'} fetchStatus=${image.fetchStatus}`,
    );
  }
  return lines;
}

function formatMedia(media: MediaEntry[]): string[] {
  if (media.length === 0) return ['Media: (none)'];
  const lines = ['Media (ordered):'];
  media.forEach((entry, index) => {
    lines.push(
      `  ${index + 1}. id=${entry.id} position=${entry.position} mediaKind=${entry.mediaKind} sourceUrl=${entry.sourceUrl} storedPath=${entry.storedPath ?? '(none)'} sha256=${entry.sha256 ?? '(none)'} width=${entry.width ?? '(none)'} height=${entry.height ?? '(none)'} fetchStatus=${entry.fetchStatus}`,
    );
  });
  return lines;
}

export function formatStoryMaterial(story: StoryMaterial): string {
  const lines = [
    `=== STORY ${story.id} ===`,
    `Story title: ${story.title}`,
    `Story kind: ${story.kind}`,
    `Included items: ${story.items.length}`,
  ];

  story.items.forEach((item, index) => {
    lines.push(`--- Item ${index + 1} (${item.itemKind}) ---`);
    lines.push(`Item id: ${item.itemId}`);
    lines.push(
      `Source: ${item.sourceName} (${item.sourceKind}:${item.sourceId})`,
    );
    lines.push(`Title: ${item.title}`);
    lines.push(`URL: ${item.url}`);
    lines.push(`Author: ${item.author ?? '(none)'}`);
    lines.push(
      `Item score: ${item.score === null ? '(none)' : String(item.score)}`,
    );
    lines.push(`Published: ${item.publishedAt.toISOString()}`);

    if (item.itemKind === 'reddit_post') {
      const payload = item.payload;
      lines.push(`Post kind: ${payload.postKind}`);
      lines.push('Post body:');
      lines.push(payload.body);
      lines.push(`Comments (${payload.comments.length} total, all collected):`);
      if (payload.comments.length === 0) lines.push('(no comments)');
      payload.comments.forEach((comment, commentIndex) => {
        lines.push(
          `  Comment ${commentIndex + 1}: id=${comment.id} redditId=${comment.redditId} author=${comment.author ?? '(none)'} score=${comment.score} isOp=${comment.isOp} parentRedditId=${comment.parentRedditId ?? '(none)'} publishedAt=${comment.publishedAt}`,
        );
        lines.push(`    ${comment.body}`);
      });
      lines.push(...formatLinkSnapshot(payload.linkSnapshot));
      lines.push(...formatMedia(payload.media));
    } else {
      const payload = item.payload;
      lines.push(`Publication: ${payload.publication}`);
      lines.push('Article summary:');
      lines.push(payload.summary);
      lines.push('Article content:');
      lines.push(payload.content ?? '(none)');
      lines.push(`Article link: ${payload.link}`);
      lines.push(...formatLinkSnapshot(payload.linkSnapshot));
      lines.push(...formatMedia(payload.media));
    }
  });

  return lines.join('\n');
}

export function formatStoryMaterials(request: ScriptRequest): string {
  const lines = ['=== COMPLETE PICKED STORY MATERIAL ==='];
  if (request.reporterStoryId) {
    lines.push(
      `Reporter story: ${request.reporterStoryId} (the field reporter covers this picked story)`,
    );
  }
  for (const story of request.stories) {
    lines.push('');
    lines.push(...formatStoryMaterial(story).split('\n'));
  }
  return lines.join('\n');
}

export function formatTurns(turns: ScriptTurn[]): string {
  return turns.map((turn) => `${turn.speaker}: ${turn.text}`).join('\n');
}
