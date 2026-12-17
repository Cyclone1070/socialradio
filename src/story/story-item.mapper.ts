import type { StoryItem } from './entities/story-item.entity';
import type {
  ContentItem,
  RedditContentItem,
  RssContentItem,
} from '../content/types/content-item.types';
import type { PostMediaData } from '../content/types/post-media.types';
import type { StoryItemPayload } from './types/story.types';

function orderedMedia(media: readonly PostMediaData[]): PostMediaData[] {
  return media
    .map((entry) => ({ ...entry }))
    .sort((left, right) => left.position - right.position);
}

/**
 * Builds the self-contained story_item.payload snapshot for one content item.
 * Reddit keeps the complete body, every collected comment with its author and
 * ISO timestamp, the link snapshot and media in position order. RSS keeps the
 * feed fields, uses the item URL as link and has no snapshot or media yet.
 */
export function storyItemPayloadFromContentItem(
  item: ContentItem,
): StoryItemPayload {
  if (item.kind === 'reddit_post') {
    return {
      postKind: item.material.postKind,
      body: item.material.body,
      comments: item.material.comments.map((comment) => ({
        id: comment.id,
        redditId: comment.redditId,
        author: comment.author,
        body: comment.body,
        score: comment.score,
        publishedAt: comment.publishedAt.toISOString(),
        parentRedditId: comment.parentRedditId,
        isOp: comment.isOp,
      })),
      linkSnapshot: item.material.linkSnapshot
        ? structuredClone(item.material.linkSnapshot)
        : null,
      media: orderedMedia(item.material.media),
    };
  }
  return {
    summary: item.material.summary,
    content: item.material.content,
    publication: item.material.publication,
    link: item.url,
    linkSnapshot: null,
    media: [],
  };
}

function redditItemFromStoryItem(
  storyItem: StoryItem,
  payload: StoryItemPayload,
): RedditContentItem {
  if (!('postKind' in payload)) {
    throw new Error('Reddit story item payload is missing postKind');
  }
  return {
    kind: 'reddit_post',
    itemId: storyItem.itemId,
    source: { kind: storyItem.sourceKind, id: storyItem.sourceId },
    title: storyItem.title,
    url: storyItem.url,
    author: storyItem.author,
    publishedAt: storyItem.publishedAt,
    material: {
      postKind: payload.postKind,
      body: payload.body,
      comments: payload.comments.map((comment) => ({
        ...comment,
        publishedAt: new Date(comment.publishedAt),
      })),
      linkSnapshot: payload.linkSnapshot,
      media: orderedMedia(payload.media),
    },
  };
}

function rssItemFromStoryItem(
  storyItem: StoryItem,
  payload: StoryItemPayload,
): RssContentItem {
  if ('postKind' in payload) {
    throw new Error('RSS story item payload must not be a Reddit snapshot');
  }
  return {
    kind: 'rss_article',
    itemId: storyItem.itemId,
    source: { kind: storyItem.sourceKind, id: storyItem.sourceId },
    title: storyItem.title,
    url: storyItem.url,
    author: storyItem.author,
    publishedAt: storyItem.publishedAt,
    material: {
      summary: payload.summary,
      content: payload.content,
      publication: payload.publication,
    },
  };
}

/** Rebuilds the grouping view of a stored story_item snapshot. */
export function contentItemFromStoryItem(storyItem: StoryItem): ContentItem {
  const payload = storyItem.payload;
  if (storyItem.itemKind === 'reddit_post') {
    return redditItemFromStoryItem(storyItem, payload);
  }
  return rssItemFromStoryItem(storyItem, payload);
}
