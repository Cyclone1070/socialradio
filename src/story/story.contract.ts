import type { EntityManager } from '@mikro-orm/postgresql';
import type { SourceRef } from '../content/types/source.types';
import type { StoryClaimGuard } from './story-claim.guard';
import type {
  SlotPick,
  SlotPickResult,
  StoryData,
  StoryItemData,
  StoryKind,
  StoryStatus,
} from './types/story.types';

export interface PrepareStoriesInput {
  channelId: string;
  sources: SourceRef[];
  /** Ownership guard supplied by the caller that holds the channel claim. */
  claimGuard?: StoryClaimGuard;
}

export interface PickForSlotInput {
  channelId: string;
  slot: SlotPick;
  holdToken: string;
}

export interface ReleaseHoldsInput {
  storyIds: string[];
  holdToken: string;
}

export interface AiredStoryInput {
  storyId: string;
  reporterPiece: boolean;
}

export interface CommitAiredInput {
  channelId: string;
  segmentId: string;
  holdToken: string;
  stories: AiredStoryInput[];
}

export interface StoryListFilters {
  status?: StoryStatus;
  kind?: StoryKind;
}

/** One story plus its item snapshots for the admin story read. */
export interface StoryListItem {
  story: StoryData;
  items: StoryItemData[];
}

/**
 * What the story slice offers the rest of the app: prepare and gate stories
 * from collected items, hold and release them for a slot fill, commit aired
 * stories inside the channel's append transaction, and list them for admins.
 */
export abstract class StoryContract {
  abstract prepareStories(input: PrepareStoriesInput): Promise<void>;
  abstract pickForSlot(input: PickForSlotInput): Promise<SlotPickResult>;
  abstract releaseHolds(input: ReleaseHoldsInput): Promise<void>;
  abstract commitAired(
    payload: CommitAiredInput,
    em: EntityManager,
  ): Promise<void>;
  abstract parkAfterScriptRejection(
    storyIds: string[],
    holdToken?: string,
  ): Promise<void>;
  abstract sweep(now?: Date): Promise<void>;
  abstract listStories(
    channelId: string,
    filters: StoryListFilters,
  ): Promise<StoryListItem[]>;
}
