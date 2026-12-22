import type {
  GateDecisionRequest,
  GateNoulQuestion,
} from '../../infrastructure/decisions/gate-decision.client';
import type {
  StoryGateRequest,
  StoryItemKind,
  StoryItemMaterial,
  StoryKind,
} from '../types/story.types';

export const STORY_GATE_PROMPT_VERSION = 'story-gate-v4';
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

export function storyGateQuestionFor(kind: StoryKind): GateNoulQuestion {
  const label = kind === 'call_in' ? 'call-in' : 'news roundup';
  const target =
    kind === 'call_in'
      ? 'a short spoken exchange between two hosts and one caller about the caller’s problem'
      : 'Bob’s short single-voice rundown of current news stories';
  return {
    type: 'noul',
    instructions:
      'A Social Radio ' +
      label +
      ' is ' +
      target +
      '. The writer can add context, scenes and detail. ' +
      'Does this material offer a good enough seed for a Social Radio ' +
      label +
      '? Judge whether a writer could turn it into a compelling, coherent item — with the writer adding context, scenes or detail, not only by using what is already present.',
    criteria: {
      true:
        'Yes. There is a promising idea, person, situation or story here that a writer could build a compelling ' +
        label +
        ' from, with expansion.',
      false:
        'No. There is no plausible way to build a compelling ' +
        label +
        ' from this material, even with expansion.',
    },
  };
}

export function buildStoryGateState(request: StoryGateRequest): string {
  return request.items
    .map((item) => {
      const parts: string[] = [item.title];
      if (item.itemKind === 'reddit_post') {
        parts.push(item.payload.body);
        if (item.payload.comments.length > 0) {
          parts.push('Comments:');
          item.payload.comments.forEach((comment, index) => {
            parts.push('Comment ' + (index + 1) + ': ' + comment.body);
          });
        }
      } else {
        parts.push(item.payload.summary);
        if (item.payload.content !== null && item.payload.content !== '') {
          parts.push(item.payload.content);
        }
      }
      return parts.join('\n');
    })
    .join('\n\n');
}

export function buildStoryGatePrompt(
  request: StoryGateRequest,
): GateDecisionRequest {
  return {
    state: buildStoryGateState(request),
    questions: { good_seed: storyGateQuestionFor(request.kind) },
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
