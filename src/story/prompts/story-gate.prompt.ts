import type { LinkSnapshot } from '../../content/types/link-snapshot.types';
import type { PostMediaData } from '../../content/types/post-media.types';
import { storyImagePaths } from '../stored-story-images';
import type { GateDecisionRequest } from '../../infrastructure/decisions/gate-decision.client';
import {
  storyGateDecisionSchema,
  type StoryGateDecision,
} from '../story-gate.schema';
import type {
  StoryGateRequest,
  StoryItemKind,
  StoryItemMaterial,
  StoryKind,
} from '../types/story.types';

export const STORY_GATE_PROMPT_VERSION = 'story-gate-v3';
export const STORY_GATE_MIN_TITLE_CHARS = 20;
export const STORY_GATE_MIN_MATERIAL_CHARS: Readonly<
  Record<StoryKind, number>
> = {
  news_roundup: 400,
  call_in: 600,
};
export const STORY_GATE_EXPECTED_ITEM_KIND: Readonly<
  Record<StoryKind, StoryItemKind>
> = {
  call_in: 'reddit_post',
  news_roundup: 'rss_article',
};
export const STORY_GATE_PRECHECK_FAILURES = [
  'no_included_items',
  'title_too_short',
  'item_kind_mismatch',
  'no_usable_link',
  'stale',
  'insufficient_material',
] as const;
export type StoryGatePrecheckFailure =
  (typeof STORY_GATE_PRECHECK_FAILURES)[number];

function formatOptional(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '(none)';
  return value;
}

function formatNullableNumber(value: number | null | undefined): string {
  if (value === null || value === undefined) return '(none)';
  return String(value);
}

function storyGateCommonRules(): string {
  return [
    'Judge only the complete supplied material for this one story. Never use outside facts, other stories, rejected items or model-written digests. Do not invent quotes or details.',
    '',
    'The material is a seed, not a finished script. The writer can add context, scenes and lines. Do not reject a story just because it has little material; judge whether there is something worth building.',
    '',
    'A highly upvoted post is not automatically good. A dry public-service item can be excellent if it is clear and consequential. Judge the seed, not its popularity.',
    '',
    'Choose the answer the rubric supports, using only the allowed answer words supplied with the response. Give a brief explanation grounded in the supplied material.',
  ].join('\n');
}

export const CALL_IN_STORY_GATE_SYSTEM_PROMPT = [
  'You are the Social Radio call-in story gate. Decide whether this story is a strong seed for a live call-in.',
  '',
  'Good means: an identifiable person with a real stake; a genuine dilemma or disagreement; vivid human detail; a question a host can ask and a caller can answer. An unexpected angle in the comment thread is a good sign. Bad means: outrage bait with no substance, a one-line joke, a duplicate, or a topic label with no human situation underneath.',
  '',
  storyGateCommonRules(),
].join('\n');

export const NEWS_STORY_GATE_SYSTEM_PROMPT = [
  'You are the Social Radio news-roundup story gate. Decide whether this story is a strong seed for a single-voice news roundup.',
  '',
  'Good means: recent and consequential; a clear change a listener can state in one sentence; a named, credit-worthy publication; why it matters now. Bad means: rumour, an old event, unclear sourcing, a duplicate, or something too thin to build on.',
  '',
  storyGateCommonRules(),
].join('\n');

export function storyGateSystemPromptFor(
  kind: 'call_in' | 'news_roundup',
): string {
  return kind === 'call_in'
    ? CALL_IN_STORY_GATE_SYSTEM_PROMPT
    : NEWS_STORY_GATE_SYSTEM_PROMPT;
}

function appendLinkSnapshot(
  lines: string[],
  snapshot: LinkSnapshot | null,
): void {
  if (snapshot === null) {
    lines.push('    (none stored)');
    return;
  }
  lines.push('    status: ' + snapshot.status);
  lines.push('    canonicalUrl: ' + formatOptional(snapshot.canonicalUrl));
  lines.push('    finalUrl: ' + formatOptional(snapshot.finalUrl));
  lines.push('    title: ' + formatOptional(snapshot.title));
  lines.push('    siteName: ' + formatOptional(snapshot.siteName));
  lines.push('    author: ' + formatOptional(snapshot.author));
  lines.push('    publishedAt: ' + formatOptional(snapshot.publishedAt));
  lines.push('    truncated: ' + String(snapshot.truncated));
  lines.push('    failureCode: ' + formatOptional(snapshot.failureCode));
  lines.push('    contentHash: ' + formatOptional(snapshot.contentHash));
  lines.push('    text:');
  lines.push(snapshot.text === null ? '    (none stored)' : snapshot.text);
  lines.push('    images (' + snapshot.images.length + '):');
  if (snapshot.images.length === 0) lines.push('    (none stored)');
  for (const image of snapshot.images) {
    lines.push(
      '    - position=' +
        image.position +
        ' storedPath=' +
        formatOptional(image.storedPath) +
        ' sha256=' +
        formatOptional(image.sha256) +
        ' width=' +
        formatNullableNumber(image.width) +
        ' height=' +
        formatNullableNumber(image.height) +
        ' caption=' +
        formatOptional(image.caption) +
        ' fetchStatus=' +
        image.fetchStatus,
    );
  }
}

function appendMedia(lines: string[], media: readonly PostMediaData[]): void {
  if (media.length === 0) {
    lines.push('    (none stored)');
    return;
  }
  for (const entry of media) {
    lines.push(
      '    - id=' +
        entry.id +
        ' position=' +
        entry.position +
        ' mediaKind=' +
        entry.mediaKind +
        ' sourceUrl=' +
        entry.sourceUrl +
        ' storedPath=' +
        formatOptional(entry.storedPath) +
        ' sha256=' +
        formatOptional(entry.sha256) +
        ' width=' +
        formatNullableNumber(entry.width) +
        ' height=' +
        formatNullableNumber(entry.height) +
        ' fetchStatus=' +
        entry.fetchStatus,
    );
  }
}

export function buildStoryGateUserPrompt(request: StoryGateRequest): string {
  const lines: string[] = [];
  lines.push(
    'Judge the complete stored material for exactly one story using its kind rubric and return only the structured decision required by the response schema.',
  );
  lines.push('');
  lines.push('Kind: ' + request.kind);
  lines.push('Story title: ' + request.title);
  lines.push('Material version: ' + request.materialVersion);
  lines.push('Included items: ' + request.items.length);

  request.items.forEach((item: StoryItemMaterial, index: number) => {
    lines.push('');
    lines.push('Item ' + (index + 1) + ':');
    lines.push('  Item kind: ' + item.itemKind);
    lines.push('  Item title: ' + item.title);
    lines.push(
      '  Source: ' +
        item.sourceName +
        ' (' +
        item.sourceKind +
        ', id ' +
        item.sourceId +
        ')',
    );
    lines.push('  Author: ' + formatOptional(item.author));
    lines.push('  Publication time: ' + item.publishedAt.toISOString());
    lines.push('  URL: ' + item.url);
    if (item.itemKind === 'reddit_post') {
      lines.push('  Reddit post kind: ' + item.payload.postKind);
      lines.push('  Complete stored Reddit body:');
      lines.push(item.payload.body);
      lines.push(
        '  All collected comments (' +
          item.payload.comments.length +
          ' total):',
      );
      if (item.payload.comments.length === 0) {
        lines.push('  (none collected)');
      }
      item.payload.comments.forEach((comment, commentIndex) => {
        lines.push('  Comment ' + (commentIndex + 1) + ':');
        lines.push('    Author: ' + formatOptional(comment.author));
        lines.push('    Reddit id: ' + comment.redditId);
        lines.push('    Published at: ' + comment.publishedAt);
        lines.push(
          '    Parent Reddit id: ' + formatOptional(comment.parentRedditId),
        );
        lines.push('    Is original poster: ' + String(comment.isOp));
        lines.push('    Body:');
        lines.push(comment.body);
      });
      lines.push('  Link snapshot:');
      appendLinkSnapshot(lines, item.payload.linkSnapshot);
      lines.push('  Stored media:');
      appendMedia(lines, item.payload.media);
    } else {
      lines.push('  RSS publication: ' + item.payload.publication);
      lines.push('  RSS link: ' + item.payload.link);
      lines.push('  Complete RSS summary:');
      lines.push(item.payload.summary);
      lines.push('  Complete RSS content:');
      lines.push(
        item.payload.content === null
          ? '  (none stored)'
          : item.payload.content,
      );
      lines.push('  Link snapshot:');
      appendLinkSnapshot(lines, item.payload.linkSnapshot);
      lines.push('  Stored media:');
      appendMedia(lines, item.payload.media);
    }
  });

  return lines.join('\n');
}

export function buildStoryGatePrompt(
  request: StoryGateRequest,
): GateDecisionRequest<StoryGateDecision> {
  return {
    systemPrompt: storyGateSystemPromptFor(request.kind),
    userPrompt: buildStoryGateUserPrompt(request),
    imagePaths: storyImagePaths(request.items),
    responseSchema: storyGateDecisionSchema,
  };
}

export interface StoryGateMaterialInput {
  title: string;
  items: readonly StoryItemMaterial[];
}

/**
 * Counts the complete stored material in UTF-16 code units (`String.length`),
 * without trimming: the story title plus every included item's title, every
 * stored body/summary/content, every collected comment body and every
 * link-snapshot text. Author names, URLs, media metadata, publication strings
 * and prompt formatting are not counted. Callers pass only included items;
 * suppressed items are excluded before this counter is called.
 */
export function countStoryGateMaterialChars(
  material: StoryGateMaterialInput,
): number {
  let chars = material.title.length;
  for (const item of material.items) {
    chars += item.title.length;
    if (item.itemKind === 'reddit_post') {
      chars += item.payload.body.length;
      for (const comment of item.payload.comments) {
        chars += comment.body.length;
      }
      if (item.payload.linkSnapshot?.text) {
        chars += item.payload.linkSnapshot.text.length;
      }
    } else {
      chars += item.payload.summary.length;
      if (item.payload.content) {
        chars += item.payload.content.length;
      }
      if (item.payload.linkSnapshot?.text) {
        chars += item.payload.linkSnapshot.text.length;
      }
    }
  }
  return chars;
}

export function isUsableHttpLink(value: string | null | undefined): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

export interface StoryGatePrecheckTarget {
  kind: StoryKind;
  title: string;
  useByAt: Date;
  items: readonly StoryItemMaterial[];
}

export interface StoryGatePrecheckResult {
  ok: boolean;
  failures: StoryGatePrecheckFailure[];
  materialChars: number;
}

export function evaluateStoryGatePrechecks(
  target: StoryGatePrecheckTarget,
  now: Date,
): StoryGatePrecheckResult {
  const failures: StoryGatePrecheckFailure[] = [];
  const materialChars = countStoryGateMaterialChars(target);
  if (target.title.trim().length < STORY_GATE_MIN_TITLE_CHARS) {
    failures.push('title_too_short');
  }
  if (target.items.length === 0) {
    failures.push('no_included_items');
  }
  const expectedKind = STORY_GATE_EXPECTED_ITEM_KIND[target.kind];
  if (target.items.some((item) => item.itemKind !== expectedKind)) {
    failures.push('item_kind_mismatch');
  }
  if (!target.items.some((item) => isUsableHttpLink(item.url))) {
    failures.push('no_usable_link');
  }
  if (!(target.useByAt.getTime() > now.getTime())) {
    failures.push('stale');
  }
  if (materialChars < STORY_GATE_MIN_MATERIAL_CHARS[target.kind]) {
    failures.push('insufficient_material');
  }
  return {
    ok: failures.length === 0,
    failures,
    materialChars,
  };
}
