import 'reflect-metadata';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityRepository } from '@mikro-orm/postgresql';
import { randomUUID } from 'crypto';
import { LineupService } from './lineup.service';
import type { LineupSlotDto } from './dto/lineup-response.dto';
import type { BlockSegmentSpec } from './queue.service';
import { Channel } from './entities/channel.entity';
import { ChannelVoiceRotation } from './entities/channel-voice-rotation.entity';
import { Segment } from './entities/segment.entity';
import type { TalkSegment } from './entities/segment.entity';
import {
  ChannelSchema,
  ChannelVoiceRotationSchema,
  SegmentSchema,
} from '../infrastructure/database/schemas/channel.schema';
import { StoryContract } from '../story/story.contract';
import type { SlotPick, SlotPickResult } from '../story/types/story.types';
import { ScriptContract } from '../script/script.contract';
import { encodeScript } from '../script/script-document';
import type {
  ScriptOutcome,
  ScriptRequest,
} from '../script/types/script.types';
import type { StoredScript } from '../script/script-document';
import { VoiceContract } from '../voice/voice.contract';
import type { VoiceRotationHint } from '../voice/types/audio.types';
import { voiceRenderDeadlineAt } from '../voice/render-deadline';
import { ContentContract } from '../content/content.contract';
import type { SourceRef } from '../content/types/source.types';
import { buildDirective, continuityFor } from './continuity';
import { createServiceLogger } from '../infrastructure/logging/logging.module';

/** How many script rejections one run may suffer before it stops trying. */
export const MAX_SCRIPT_REJECTIONS_PER_RUN = 2;

const MAX_TALK_SLOTS_PER_BLOCK = 2;

/** The part of a claim lease the filler checks before each paid step. */
export interface SlotFillLease {
  readonly token: string;
  readonly shouldStop: boolean;
}

export type SlotFillStopReason =
  | 'loop-end'
  | 'max-talk-slots'
  | 'no-lineup'
  | 'no-stories'
  | 'rejection-cap'
  | 'claim-lost'
  | 'failed';

export interface SlotFillResult {
  specs: BlockSegmentSpec[];
  stopReason: SlotFillStopReason;
}

interface AiredTail {
  type: string;
  script: StoredScript | null;
}

/**
 * Produces talk segments for one fill block from the channel's line-up. It
 * walks loop_order from the channel cursor for at most two talk slots, picks
 * stories per slot, writes and voices them, and releases holds on the way out
 * when the claim is lost or production fails.
 */
@Injectable()
export class SlotFillerService {
  private readonly logger = createServiceLogger(SlotFillerService.name);

  constructor(
    private readonly lineupService: LineupService,
    private readonly storyContract: StoryContract,
    private readonly scriptContract: ScriptContract,
    private readonly voiceContract: VoiceContract,
    private readonly contentContract: ContentContract,
    @InjectRepository(ChannelSchema)
    private readonly channelRepo: EntityRepository<Channel>,
    @InjectRepository(SegmentSchema)
    private readonly segmentRepo: EntityRepository<Segment>,
    @InjectRepository(ChannelVoiceRotationSchema)
    private readonly rotationRepo: EntityRepository<ChannelVoiceRotation>,
  ) {}

  async fillBlock(
    channelId: string,
    lease: SlotFillLease,
  ): Promise<SlotFillResult> {
    await this.lineupService.ensureLoopOrder(channelId);
    let current = await this.lineupService.nextSlot(channelId, null);
    if (!current) {
      return { specs: [], stopReason: 'no-lineup' };
    }

    const channel = await this.channelRepo.findOne({ id: channelId });
    if (!channel) {
      return { specs: [], stopReason: 'no-lineup' };
    }

    let lastAired: AiredTail | null = await this.readTail(channelId);
    const specs: BlockSegmentSpec[] = [];
    const blockStoryIds: string[] = [];
    const rejectedStoryIds = new Set<string>();
    let rejections = 0;
    let stopReason: SlotFillStopReason = 'max-talk-slots';
    const rotationHints = new Map<string, VoiceRotationHint>();
    for (const row of await this.rotationRepo.find({ channelId })) {
      rotationHints.set(row.speaker, {
        speaker: row.speaker,
        afterVoiceId: row.lastVoiceId,
        afterVoiceCatalogVersion: row.voiceCatalogVersion,
      });
    }

    const releaseAllHolds = async (
      extraIds: readonly string[],
    ): Promise<void> => {
      const storyIds = [...new Set([...blockStoryIds, ...extraIds])];
      if (storyIds.length === 0) return;
      try {
        await this.storyContract.releaseHolds({
          storyIds,
          holdToken: lease.token,
        });
      } catch (err) {
        this.logger.warn(
          {
            channelId,
            err: err instanceof Error ? err.message : String(err),
          },
          'failed to release story holds for the block',
        );
      }
    };

    while (specs.length < MAX_TALK_SLOTS_PER_BLOCK) {
      if (lease.shouldStop) {
        await releaseAllHolds([]);
        return { specs: [], stopReason: 'claim-lost' };
      }

      const slot = current.slot;
      let picked: SlotPickResult;
      try {
        picked = await this.storyContract.pickForSlot({
          channelId,
          slot: this.toSlotPick(slot),
          holdToken: lease.token,
        });
      } catch (err) {
        this.logger.warn(
          {
            channelId,
            slotId: slot.id,
            err: err instanceof Error ? err.message : String(err),
          },
          'story pick failed, releasing the block holds',
        );
        await releaseAllHolds([]);
        return { specs: [], stopReason: 'failed' };
      }

      const rejectedInPick = picked.stories.filter((story) =>
        rejectedStoryIds.has(story.id),
      );
      if (rejectedInPick.length > 0) {
        const rejectedIds = rejectedInPick.map((story) => story.id);
        try {
          await this.storyContract.releaseHolds({
            storyIds: rejectedIds,
            holdToken: lease.token,
          });
        } catch (err) {
          this.logger.warn(
            {
              channelId,
              storyIds: rejectedIds,
              err: err instanceof Error ? err.message : String(err),
            },
            'failed to release a previously rejected story hold',
          );
        }
        const fresh = picked.stories.filter(
          (story) => !rejectedStoryIds.has(story.id),
        );
        if (fresh.length === 0) {
          stopReason = 'no-stories';
          break;
        }
        picked = { stories: fresh };
      }

      if (picked.stories.length === 0) {
        await this.ensureSourcesCollected(channelId, slot.sources);
        await this.requestStoryPrep(channelId);
        stopReason = 'no-stories';
        break;
      }

      const pickedIds = picked.stories.map((story) => story.id);
      if (lease.shouldStop) {
        await releaseAllHolds(pickedIds);
        return { specs: [], stopReason: 'claim-lost' };
      }

      const request: ScriptRequest = {
        slot: {
          id: slot.id,
          kind: slot.kind,
          durationSeconds: slot.durationSeconds,
          ...(slot.focus === null || slot.focus === undefined
            ? {}
            : { focus: slot.focus }),
        },
        stories: picked.stories,
        continuityDirective: buildDirective(
          continuityFor(lastAired),
          lastAired?.script?.outline ?? null,
        ),
      };

      let outcome: ScriptOutcome;
      try {
        outcome = await this.scriptContract.writeScript(request);
      } catch (err) {
        this.logger.warn(
          {
            channelId,
            slotId: slot.id,
            err: err instanceof Error ? err.message : String(err),
          },
          'script writing failed, releasing the block holds',
        );
        await releaseAllHolds(pickedIds);
        return { specs: [], stopReason: 'failed' };
      }

      if (outcome.kind === 'rejected') {
        const rejection = outcome.rejection;
        const parkedIds =
          rejection.storyId !== undefined
            ? [rejection.storyId]
            : rejection.storyIds.length > 0
              ? rejection.storyIds
              : pickedIds;
        const parkedSet = new Set(parkedIds);
        const releaseIds = pickedIds.filter((id) => !parkedSet.has(id));
        try {
          await this.storyContract.parkAfterScriptRejection(
            parkedIds,
            lease.token,
          );
          if (releaseIds.length > 0) {
            await this.storyContract.releaseHolds({
              storyIds: releaseIds,
              holdToken: lease.token,
            });
          }
        } catch (err) {
          this.logger.warn(
            {
              channelId,
              slotId: slot.id,
              err: err instanceof Error ? err.message : String(err),
            },
            'parking a rejected story failed, releasing the block holds',
          );
          await releaseAllHolds(pickedIds);
          return { specs: [], stopReason: 'failed' };
        }
        for (const id of parkedIds) {
          rejectedStoryIds.add(id);
        }
        rejections += 1;
        this.logger.warn(
          {
            channelId,
            slotId: slot.id,
            reason: rejection.reason,
            rejections,
          },
          'script rejected the story, parked it for the run',
        );
        if (rejections >= MAX_SCRIPT_REJECTIONS_PER_RUN) {
          stopReason = 'rejection-cap';
          break;
        }
        continue;
      }

      const scriptObj = outcome.script;
      if (lease.shouldStop) {
        await releaseAllHolds(pickedIds);
        return { specs: [], stopReason: 'claim-lost' };
      }

      const scriptDocument = encodeScript(scriptObj);
      const filePath = `audio/talk-${randomUUID()}.mp3`;
      const hintsUsed = [...rotationHints.values()];
      const deadlineAtEpochMs = voiceRenderDeadlineAt(slot.durationSeconds);
      let voiceTrack;
      try {
        voiceTrack = await this.voiceContract.synthesizeScript(
          scriptObj,
          filePath,
          {
            channelId,
            rotationHints: hintsUsed,
            deadlineAtEpochMs,
          },
        );
      } catch (err) {
        this.logger.warn(
          {
            channelId,
            slotId: slot.id,
            err: err instanceof Error ? err.message : String(err),
          },
          'voice synthesis failed, releasing the block holds',
        );
        await releaseAllHolds(pickedIds);
        return { specs: [], stopReason: 'failed' };
      }

      for (const assignment of voiceTrack.voiceCast.assignments) {
        if (!assignment.rotating) continue;
        rotationHints.set(assignment.speaker, {
          speaker: assignment.speaker,
          afterVoiceId: assignment.voiceId,
          afterVoiceCatalogVersion: voiceTrack.voiceCast.voiceCatalogVersion,
        });
      }

      if (lease.shouldStop) {
        await releaseAllHolds(pickedIds);
        return { specs: [], stopReason: 'claim-lost' };
      }

      const spec: BlockSegmentSpec = {
        kind: 'talk',
        slotId: slot.id,
        slotKind: slot.kind,
        slotPosition: slot.position,
        storyIds: pickedIds,
        audioUrl: voiceTrack.filePath,
        durationSeconds: voiceTrack.durationSeconds,
        script: scriptDocument,
        voiceCast: voiceTrack.voiceCast,
        rotationHints: hintsUsed,
      };
      specs.push(spec);
      blockStoryIds.push(...pickedIds);
      lastAired = {
        type: 'talk',
        script: scriptDocument,
      };

      if (current.nextCursor === null) {
        stopReason = 'loop-end';
        break;
      }
      if (specs.length >= MAX_TALK_SLOTS_PER_BLOCK) {
        stopReason = 'max-talk-slots';
        break;
      }
      const next = await this.lineupService.nextSlot(
        channelId,
        current.nextCursor,
      );
      if (!next) {
        stopReason = 'loop-end';
        break;
      }
      current = next;
    }

    return { specs, stopReason };
  }

  private toSlotPick(slot: LineupSlotDto): SlotPick {
    return {
      id: slot.id,
      kind: slot.kind,
      storyCount: slot.storyCount,
      maxItemsPerSource: slot.maxItemsPerSource,
      sources: slot.sources.map((ref) => ({ kind: ref.kind, id: ref.id })),
    };
  }

  private async readTail(channelId: string): Promise<AiredTail | null> {
    const tail = await this.segmentRepo.findOne(
      { channelId },
      { orderBy: { playOrder: 'DESC' } },
    );
    if (!tail) return null;
    const outline = tail.type === 'talk' ? (tail as TalkSegment).script : null;
    return { type: tail.type, script: outline };
  }

  private async ensureSourcesCollected(
    channelId: string,
    sources: readonly SourceRef[],
  ): Promise<void> {
    for (const source of sources) {
      try {
        await this.contentContract.ensureCollected(source);
      } catch (err) {
        this.logger.warn(
          {
            channelId,
            source,
            err: err instanceof Error ? err.message : String(err),
          },
          'failed to trigger collection for slot source',
        );
      }
    }
  }

  private async requestStoryPrep(channelId: string): Promise<void> {
    try {
      await this.channelRepo.nativeUpdate(
        { id: channelId },
        { storyRetryAt: new Date() },
      );
    } catch (err) {
      this.logger.warn(
        {
          channelId,
          err: err instanceof Error ? err.message : String(err),
        },
        'failed to request story preparation',
      );
    }
  }
}
