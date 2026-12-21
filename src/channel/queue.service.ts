import 'reflect-metadata';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import { LockMode, RequestContext } from '@mikro-orm/core';
import { EntityManager, EntityRepository } from '@mikro-orm/postgresql';
import { Channel } from './entities/channel.entity';
import { ChannelVoiceRotation } from './entities/channel-voice-rotation.entity';
import { SegmentVoiceCast } from './entities/segment-voice-cast.entity';
import { Slot, type SlotKind } from './entities/slot.entity';
import {
  Segment,
  MusicSegment,
  TalkSegment,
  JingleSegment,
  BreakLinerSegment,
} from './entities/segment.entity';
import {
  ChannelSchema,
  ChannelVoiceRotationSchema,
  SegmentSchema,
  SlotSchema,
} from '../infrastructure/database/schemas/channel.schema';
import type { VoiceCast, VoiceRotationHint } from '../voice/types/audio.types';
import { StorySchema } from '../infrastructure/database/schemas/story.schema';
import { createServiceLogger } from '../infrastructure/logging/logging.module';
import { MediaContract } from '../media/media.contract';
import { StoryContract } from '../story/story.contract';
import type { StoredScript } from '../script/script-document';
import { ClaimLease, ClaimStore } from '../infrastructure/lease/claim-lease';
import { breakShape, BreakKind } from './break-shape';
import {
  DEFAULT_LINEUP_RNG,
  LINEUP_RNG,
  shuffleLoopOrder,
  type LineupRng,
} from './lineup.service';
import { SlotFillerService } from './slot-filler.service';

export { MAX_SCRIPT_REJECTIONS_PER_RUN } from './slot-filler.service';

// Buffering a station costs a script generation plus a speech synthesis per turn, so
// one instance at a time does it. The beat keeps the claim alive while the batch runs;
// the cap stops a batch that is alive but wedged from renewing for ever, so the
// station frees itself instead of waiting for a restart.
const BUFFER_CLAIM_TICK_MS = 30 * 1000;
const BUFFER_CLAIM_LEASE_MS = 3 * BUFFER_CLAIM_TICK_MS;
const BUFFER_CAP_MS = 10 * 60 * 1000;

// A run starts when the queue is this short, and closes its block with a break.
// Both are choices, not formulas: the low water mark leaves room for a slow run
// without the station going quiet; the break keeps transitions spaced.
export const RUNWAY_LOW_WATER_SECONDS = 15 * 60;
// When the watchdog fires. Safety does not depend on this number - the append is
// awaited in the request that noticed, and the playhead only moves on requests -
// so it is a smoothness and retry-budget choice.
export const FILLER_RUNWAY_SECONDS = 60;

/** One row of a block: everything needed to write a segment, and nothing else. */
export interface BlockSegmentSpec {
  kind: 'talk' | 'music' | 'jingle' | 'break_liner';
  audioUrl: string;
  durationSeconds: number;
  /** Talk: the slot that produced this segment and its cursor position. */
  slotId?: string;
  slotKind?: SlotKind;
  slotPosition?: number;
  /** The stories this conversation speaks for: marked aired with the block. */
  storyIds?: string[];
  title?: string;
  artist?: string;
  /** The accepted conversation document: turns, outline and version. */
  script?: StoredScript;
  /** Voice-service result: every spoken speaker's voice and catalogue version. */
  voiceCast?: VoiceCast;
  /** The committed predecessors this cast was chosen from (rotating speakers). */
  rotationHints?: VoiceRotationHint[];
}

function playableSeconds(duration: number | null | undefined): number {
  return typeof duration === 'number' &&
    Number.isFinite(duration) &&
    duration > 0
    ? duration
    : 0;
}

/**
 * QueueService manages channel segment generation and queue replenishment.
 * Block appends are the only place segments are written; talk production per
 * slot lives in SlotFillerService.
 * Buffer rule: maintains pre-generated segments ahead of the live playhead.
 */
@Injectable()
export class QueueService {
  private readonly logger = createServiceLogger(QueueService.name);

  constructor(
    @InjectRepository(ChannelSchema)
    private readonly channelRepo: EntityRepository<Channel>,
    @InjectRepository(SegmentSchema)
    private readonly segmentRepo: EntityRepository<Segment>,
    private readonly em: EntityManager,
    private readonly mediaService: MediaContract,
    private readonly storyContract: StoryContract,
    private readonly slotFiller: SlotFillerService,
    @Optional()
    @Inject(LINEUP_RNG)
    private readonly rng: LineupRng = DEFAULT_LINEUP_RNG,
  ) {}

  /**
   * Writes a whole block in one transaction: play orders are assigned from the
   * tail read under the station lock, so two writers serialise instead of
   * colliding, and a half-written sequence never reaches the queue.
   */
  public async appendBlock(
    channelId: string,
    claimToken: string | null,
    specs: BlockSegmentSpec[],
  ): Promise<number> {
    if (specs.length === 0) return 0;

    const hasTalk = specs.some((spec) => spec.kind === 'talk');
    const talkStoryIds = specs
      .filter((spec) => spec.kind === 'talk')
      .flatMap((spec) => spec.storyIds ?? []);
    try {
      const written = await this.em.transactional((em) =>
        this.appendBlockIn(em, channelId, claimToken, specs),
      );
      if (written === 0 && hasTalk) {
        await this.releaseBlockHolds(claimToken, talkStoryIds);
      }
      return written;
    } catch (err) {
      this.logger.warn(
        {
          channelId,
          err: err instanceof Error ? err.message : String(err),
        },
        'block append failed and was rolled back',
      );
      await this.releaseBlockHolds(claimToken, talkStoryIds);
      return 0;
    }
  }

  private async releaseBlockHolds(
    claimToken: string | null,
    storyIds: readonly string[],
  ): Promise<void> {
    if (claimToken === null) return;
    const unique = [...new Set(storyIds)];
    if (unique.length === 0) return;
    try {
      await this.storyContract.releaseHolds({
        storyIds: unique,
        holdToken: claimToken,
      });
    } catch (err) {
      this.logger.warn(
        {
          storyIds: unique,
          err: err instanceof Error ? err.message : String(err),
        },
        'failed to release block holds after an append failure',
      );
    }
  }

  /**
   * The body of an append, on a transaction the caller already owns. The watchdog
   * needs this: its whole point is that the runway it decided on and the rows it
   * writes are the same view, so a second instance taking the lock afterwards finds
   * no hole left to fill.
   */
  private async appendBlockIn(
    em: EntityManager,
    channelId: string,
    claimToken: string | null,
    specs: BlockSegmentSpec[],
  ): Promise<number> {
    const channelRepo = em.getRepository(ChannelSchema);
    const station = await channelRepo.findOne(
      { id: channelId },
      { lockMode: LockMode.PESSIMISTIC_WRITE },
    );
    if (!station) return 0;
    if (claimToken !== null && station.bufferClaimId !== claimToken) {
      this.logger.warn(
        { channelId },
        'claim changed hands while generating, block discarded',
      );
      return 0;
    }

    const talkSpecs = specs.filter((spec) => spec.kind === 'talk');
    let channelSlots: Slot[] = [];
    if (talkSpecs.length > 0) {
      const slotRepo = em.getRepository(SlotSchema);
      channelSlots = await slotRepo.find({ channelId });
      const failure = await this.validateTalkBlock(
        em,
        channelId,
        claimToken,
        station,
        talkSpecs,
        channelSlots,
      );
      if (failure) {
        this.logger.warn(
          { channelId, reason: failure },
          'talk block failed validation, block discarded',
        );
        return 0;
      }
    }

    const segmentRepo = em.getRepository(SegmentSchema);
    const tail = await segmentRepo.findOne(
      { channelId },
      { orderBy: { playOrder: 'DESC' } },
    );
    let playOrder = (tail?.playOrder ?? 0) + 1;
    const usable = [...specs];

    // The show coming back after music gets the station's jingle. It is decided
    // here, not by the break: a break cannot know whether the watchdog will append
    // another filler behind it, and only the segment already in the queue says what
    // the listener is actually hearing before this block.
    if (tail?.type === 'music' && usable[0]?.kind === 'talk') {
      const jingle = await this.drawJingle(channelId);
      if (jingle) usable.unshift(jingle);
    }
    if (usable.length === 0) return 0;

    const segments: Segment[] = [];
    for (const spec of usable) {
      const segment = this.buildSegment(spec);
      segment.channelId = channelId;
      segment.playOrder = playOrder++;
      segment.audioUrl = spec.audioUrl;
      segment.durationSeconds = spec.durationSeconds;
      em.persist(segment);
      segments.push(segment);
    }
    await em.flush();

    if (talkSpecs.length > 0) {
      const talkSegments = segments.filter(
        (segment): segment is TalkSegment => segment.type === 'talk',
      );
      for (let index = 0; index < talkSpecs.length; index += 1) {
        const spec = talkSpecs[index];
        const segment = talkSegments[index];
        const storyIds = spec.storyIds ?? [];
        if (storyIds.length > 0) {
          await this.storyContract.commitAired(
            {
              channelId,
              segmentId: segment.id,
              holdToken: claimToken as string,
              storyIds,
            },
            em,
          );
        }
      }
      await this.recordVoiceCasting(em, channelId, talkSpecs, talkSegments);

      const loopOrder = station.loopOrder ? [...station.loopOrder] : [];
      const cursorIndex = loopOrder.indexOf(station.nextSlotPosition);
      const lastIndex = cursorIndex + talkSpecs.length - 1;
      if (lastIndex === loopOrder.length - 1) {
        const kindByPosition = new Map(
          channelSlots.map((slot) => [slot.position, slot.kind] as const),
        );
        const previousKinds = loopOrder.map((position) =>
          kindByPosition.get(position),
        );
        const avoidSequence = previousKinds.every(
          (kind): kind is SlotKind => kind !== undefined,
        )
          ? previousKinds
          : null;
        const nextOrder = shuffleLoopOrder(
          channelSlots.map((slot) => ({
            position: slot.position,
            kind: slot.kind,
          })),
          this.rng,
          avoidSequence,
        );
        if (nextOrder.length > 0) {
          station.loopOrder = nextOrder;
          station.nextSlotPosition = nextOrder[0];
        }
      } else {
        station.nextSlotPosition = loopOrder[lastIndex + 1];
      }
      await em.flush();
    }

    return usable.length;
  }

  private async validateTalkBlock(
    em: EntityManager,
    channelId: string,
    claimToken: string | null,
    station: Channel,
    talkSpecs: BlockSegmentSpec[],
    channelSlots: readonly Slot[],
  ): Promise<string | null> {
    if (claimToken === null) return 'talk block has no claim token';
    const loopOrder = station.loopOrder ? [...station.loopOrder] : [];
    if (loopOrder.length === 0) return 'channel has no loop order';
    const cursorIndex = loopOrder.indexOf(station.nextSlotPosition);
    if (cursorIndex === -1) return 'cursor is not in the loop order';

    const slotById = new Map(
      channelSlots.map((slot) => [slot.id, slot] as const),
    );
    const seenStoryIds = new Set<string>();
    for (let index = 0; index < talkSpecs.length; index += 1) {
      const spec = talkSpecs[index];
      if (
        !spec.slotId ||
        spec.slotKind === undefined ||
        spec.slotPosition === undefined
      ) {
        return 'talk spec is missing its slot identity';
      }
      const expectedPosition = loopOrder[cursorIndex + index];
      if (expectedPosition === undefined) {
        return 'block crosses the end of the loop';
      }
      if (spec.slotPosition !== expectedPosition) {
        return 'slot is not the next cursor entry in the loop order';
      }
      const slot = slotById.get(spec.slotId);
      if (!slot) return 'slot no longer exists';
      if (slot.position !== spec.slotPosition || slot.kind !== spec.slotKind) {
        return 'slot position or kind changed';
      }
      for (const storyId of spec.storyIds ?? []) {
        if (seenStoryIds.has(storyId)) {
          return 'duplicate story id in the block';
        }
        seenStoryIds.add(storyId);
      }
    }

    const voiceFailure = await this.validateVoiceCasting(
      em,
      channelId,
      talkSpecs,
    );
    if (voiceFailure) return voiceFailure;

    const storyIds = [...seenStoryIds];
    if (storyIds.length === 0) return null;
    const storyRepo = em.getRepository(StorySchema);
    const stories = await storyRepo.find({ id: { $in: storyIds } });
    const storyById = new Map(
      stories.map((story) => [story.id, story] as const),
    );
    for (const spec of talkSpecs) {
      for (const storyId of spec.storyIds ?? []) {
        const story = storyById.get(storyId);
        if (!story) return `story ${storyId} no longer exists`;
        if (story.channelId !== channelId) {
          return `story ${storyId} belongs to another channel`;
        }
        if (story.status !== 'held') {
          return `story ${storyId} is not held`;
        }
        if (story.heldBySlotId !== spec.slotId) {
          return `story ${storyId} is held by another slot`;
        }
        if (story.heldByClaimId !== claimToken) {
          return `story ${storyId} is held by another claim`;
        }
      }
    }
    return null;
  }

  /**
   * The block is an optimistic rotation chain: its first cast must start from
   * the committed per-channel cursor and every later cast must be the successor
   * of the one before it. Nothing is reserved while the GPU runs; a stale chain
   * rejects the whole block instead of committing the wrong voice.
   */
  private async validateVoiceCasting(
    em: EntityManager,
    channelId: string,
    talkSpecs: BlockSegmentSpec[],
  ): Promise<string | null> {
    const rotationRepo = em.getRepository(ChannelVoiceRotationSchema);
    const rows = await rotationRepo.find({ channelId });
    const state = new Map(
      rows.map((row) => [
        row.speaker,
        { voiceId: row.lastVoiceId, version: row.voiceCatalogVersion },
      ]),
    );

    for (const spec of talkSpecs) {
      const cast = spec.voiceCast;
      if (!cast) return 'talk spec is missing its voice cast';
      const assignmentBySpeaker = new Map<
        string,
        (typeof cast.assignments)[number]
      >();
      for (const assignment of cast.assignments) {
        if (assignmentBySpeaker.has(assignment.speaker)) {
          return `voice cast repeats speaker ${assignment.speaker}`;
        }
        assignmentBySpeaker.set(assignment.speaker, assignment);
      }
      if (spec.script) {
        const scriptSpeakers = new Set(
          spec.script.turns.map((turn) => turn.speaker),
        );
        if (
          scriptSpeakers.size !== assignmentBySpeaker.size ||
          [...scriptSpeakers].some(
            (speaker) => !assignmentBySpeaker.has(speaker),
          )
        ) {
          return 'voice cast does not cover the script speakers';
        }
      }

      for (const assignment of cast.assignments) {
        if (!assignment.rotating) continue;
        const hint = spec.rotationHints?.find(
          (entry) => entry.speaker === assignment.speaker,
        );
        const expected = state.get(assignment.speaker);
        if (
          (hint?.afterVoiceId ?? null) !== (expected?.voiceId ?? null) ||
          (hint?.afterVoiceCatalogVersion ?? null) !==
            (expected?.version ?? null)
        ) {
          return `stale rotation hint for ${assignment.speaker}`;
        }
        state.set(assignment.speaker, {
          voiceId: assignment.voiceId,
          version: cast.voiceCatalogVersion,
        });
      }
    }
    return null;
  }

  /** Write the immutable cast and advance the per-channel rotation with the block. */
  private async recordVoiceCasting(
    em: EntityManager,
    channelId: string,
    talkSpecs: readonly BlockSegmentSpec[],
    talkSegments: readonly TalkSegment[],
  ): Promise<void> {
    const rotationRepo = em.getRepository(ChannelVoiceRotationSchema);
    const rows = await rotationRepo.find({ channelId });
    const bySpeaker = new Map(rows.map((row) => [row.speaker, row] as const));
    const now = new Date();

    for (let index = 0; index < talkSpecs.length; index += 1) {
      const cast = talkSpecs[index].voiceCast;
      const segment = talkSegments[index];
      if (!cast) continue;
      for (const assignment of cast.assignments) {
        em.persist(
          new SegmentVoiceCast(
            segment.id,
            assignment.speaker,
            assignment.voiceId,
            cast.voiceCatalogVersion,
            undefined,
            now,
          ),
        );
      }
      for (const assignment of cast.assignments) {
        if (!assignment.rotating) continue;
        let row = bySpeaker.get(assignment.speaker);
        if (!row) {
          row = new ChannelVoiceRotation(
            channelId,
            assignment.speaker,
            assignment.voiceId,
            cast.voiceCatalogVersion,
            undefined,
            now,
          );
          bySpeaker.set(assignment.speaker, row);
          em.persist(row);
        } else {
          row.lastVoiceId = assignment.voiceId;
          row.voiceCatalogVersion = cast.voiceCatalogVersion;
          row.updatedAt = now;
        }
      }
    }
  }

  private buildSegment(spec: BlockSegmentSpec): Segment {
    switch (spec.kind) {
      case 'talk': {
        const talk = new TalkSegment(
          spec.slotId,
          'ready',
          undefined,
          undefined,
          spec.slotKind,
        );
        talk.script = spec.script ?? null;
        return talk;
      }
      case 'music':
        return new MusicSegment(spec.title, spec.artist);
      case 'break_liner':
        return new BreakLinerSegment();
      case 'jingle':
        return new JingleSegment();
    }
  }

  /**
   * One run per station, decided by the claim rather than by this process. The run
   * is detached from the request that noticed, so it gets its own MikroORM context.
   */
  async bufferAhead(channelId: string): Promise<void> {
    return RequestContext.create(this.em, async () => {
      const lease = await ClaimLease.take(this.bufferClaimStore(), channelId, {
        capMs: BUFFER_CAP_MS,
        tickMs: BUFFER_CLAIM_TICK_MS,
        leaseMs: BUFFER_CLAIM_LEASE_MS,
      });
      if (!lease) {
        this.logger.debug(
          { channelId },
          'another instance is buffering this station, standing aside',
        );
        return;
      }

      try {
        lease.start((reason) => {
          this.logger.warn(
            { channelId, reason },
            'buffering lost its claim, letting the run wind down',
          );
        });
        await this.run(channelId, lease);
      } finally {
        await lease.stop();
      }
    });
  }

  private bufferClaimStore(): ClaimStore {
    return {
      take: (channelId, token, staleBefore) =>
        this.channelRepo.nativeUpdate(
          {
            id: channelId,
            $or: [
              { bufferClaimId: null },
              { bufferClaimedAt: { $lt: staleBefore } },
            ],
          },
          { bufferClaimId: token, bufferClaimedAt: new Date() },
        ),
      renew: (channelId, token, at) =>
        this.channelRepo.nativeUpdate(
          { id: channelId, bufferClaimId: token },
          { bufferClaimedAt: at },
        ),
      release: async (channelId, token) => {
        await this.channelRepo.nativeUpdate(
          { id: channelId, bufferClaimId: token },
          { bufferClaimId: null, bufferClaimedAt: null },
        );
      },
    };
  }

  /**
   * The generator. Reads the runway *after* the claim, so a run that starts late
   * does not pay for work the station no longer needs, then lets the slot filler
   * produce the talk block and appends it with its break in one write.
   */
  private async run(channelId: string, lease: ClaimLease): Promise<void> {
    const runway = await this.computeRunwaySeconds(channelId);
    if (runway >= RUNWAY_LOW_WATER_SECONDS) {
      this.logger.debug(
        { channelId, runway },
        'the queue filled up while the claim was taken, run stands down',
      );
      return;
    }

    const fill = await this.slotFiller.fillBlock(channelId, lease);
    const specs = [...fill.specs];
    if (specs.length === 0) return;

    specs.push(
      ...(await this.drawBreak(
        channelId,
        specs[specs.length - 1].kind,
        'break',
      )),
    );
    await this.appendBlock(channelId, lease.token, specs);
  }

  /**
   * The station id that hands the show back. A missing jingle pool costs the
   * transition its announcement, never the conversations behind it.
   */
  private async drawJingle(
    channelId: string,
  ): Promise<BlockSegmentSpec | null> {
    try {
      const jingle = await this.mediaService.getRandomJingle();
      return {
        kind: 'jingle',
        audioUrl: jingle.filePath,
        durationSeconds: jingle.durationSeconds,
      };
    } catch (err) {
      this.logger.warn(
        { channelId, err: err instanceof Error ? err.message : String(err) },
        'no jingle to hand the show back, the block opens without one',
      );
      return null;
    }
  }

  /**
   * Draws the media for a break. A missing pool costs the break a piece, never the
   * conversations: the block is appended either way.
   */
  private async drawBreak(
    channelId: string,
    previousKind: BlockSegmentSpec['kind'] | null,
    kind: BreakKind,
  ): Promise<BlockSegmentSpec[]> {
    const shape = breakShape(previousKind, kind);
    const specs: BlockSegmentSpec[] = [];

    for (const item of shape) {
      try {
        if (item === 'break_liner') {
          const breakLiner = await this.mediaService.getRandomBreakLiner();
          specs.push({
            kind: 'break_liner',
            audioUrl: breakLiner.filePath,
            durationSeconds: breakLiner.durationSeconds,
          });
        } else {
          const music = await this.mediaService.getRandomMusic();
          specs.push({
            kind: 'music',
            title: music.title,
            artist: music.artist,
            audioUrl: music.filePath,
            durationSeconds: music.durationSeconds,
          });
        }
      } catch (err) {
        this.logger.warn(
          {
            channelId,
            item,
            err: err instanceof Error ? err.message : String(err),
          },
          'a break pool is empty, leaving that part of the break out',
        );
      }
    }
    return specs;
  }

  /**
   * Minutes of airtime left from this moment: the rest of what is playing now plus
   * everything queued behind it. One function, called by the trigger, the run's gate
   * and the watchdog, because two implementations drift silently.
   */
  public async computeRunwaySeconds(channelId: string): Promise<number> {
    const channel = await this.channelRepo.findOne({ id: channelId });
    if (!channel) return 0;

    const current = channel.currentSegmentId
      ? await this.segmentRepo.findOne({ id: channel.currentSegmentId })
      : await this.segmentRepo.findOne(
          { channelId, playOrder: { $gte: channel.currentPlayOrder ?? 1 } },
          { orderBy: { playOrder: 'ASC' } },
        );

    const ahead = await this.segmentRepo.find(
      { channelId, playOrder: { $gt: current?.playOrder ?? 0 } },
      { orderBy: { playOrder: 'ASC' } },
    );
    const aheadSeconds = ahead.reduce(
      (total, segment) => total + playableSeconds(segment.durationSeconds),
      0,
    );
    if (!current) return aheadSeconds;

    const startedAt = channel.playheadStartedAt?.getTime() ?? Date.now();
    const elapsed = Math.max(0, (Date.now() - startedAt) / 1000);
    return (
      Math.max(0, playableSeconds(current.durationSeconds) - elapsed) +
      aheadSeconds
    );
  }

  /**
   * The watchdog. Only it ever writes filler, and for one reason: the station is
   * about to go quiet. It is awaited by the request that noticed, so the manifest
   * that request returns already has the filler in it.
   */
  public async ensureFiller(channelId: string): Promise<void> {
    // One transaction: the runway is read under the station lock and the filler is
    // written before that lock is released, so two instances that both noticed an
    // empty station cannot both fill it. The second one takes the lock, sees the
    // rows the first one wrote, and finds nothing left to do.
    await this.em.transactional(async (em) => {
      const channelRepo = em.getRepository(ChannelSchema);
      const station = await channelRepo.findOne(
        { id: channelId },
        { lockMode: LockMode.PESSIMISTIC_WRITE },
      );
      if (!station) return;

      const runway = await this.computeRunwaySeconds(channelId);
      if (runway >= FILLER_RUNWAY_SECONDS) return;

      const tail = await em
        .getRepository(SegmentSchema)
        .findOne({ channelId }, { orderBy: { playOrder: 'DESC' } });
      this.logger.warn(
        {
          channelId,
          runwaySeconds: Math.round(runway),
          deficitSeconds: Math.round(FILLER_RUNWAY_SECONDS - runway),
        },
        'the station was about to run out of airtime, filling the gap',
      );

      // No claim: the watchdog has to work while a run is still generating.
      const specs = await this.drawBreak(
        channelId,
        tail?.type ?? null,
        'filler',
      );
      await this.appendBlockIn(em, channelId, null, specs);
    });
  }
}
