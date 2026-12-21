import type { VoiceCatalogSnapshot } from './voice-catalog';
import type { VoiceId } from './speech-renderer';
import { Turn, VOCAL_TAGS } from './types';

/**
 * One request's resolved speaker -> voice assignment.
 *
 * A rotating slot is reserved during cast(), so concurrent requests cannot be
 * handed the same caller voice while an earlier render is still awaiting the
 * GPU. commit() keeps it; abort() returns it only when no later request has
 * committed past it.
 */
export interface VoiceCasting {
  voiceFor: (speaker: string) => VoiceId;
  /** The rotating identity(ies) picked for this request, in speaking order. */
  callerVoiceIds: VoiceId[];
  commit: () => void;
  abort: () => void;
}

interface RotatingCursor {
  nextIndex: number;
  inFlight: Set<number>;
  commits: number;
}

interface Allocation {
  cursor: RotatingCursor;
  index: number;
  commitsAtCast: number;
}

/**
 * Casting is a property of voice-service, not of an app caller or a model
 * adapter. It reads the loaded voice catalogue, and has no default voice for
 * an unknown speaker.
 */
export class VoiceCaster {
  private readonly rotating = new Map<string, RotatingCursor>();

  constructor(
    private readonly catalog: VoiceCatalogSnapshot,
    startCallerIndex = 0,
  ) {
    for (const [speaker, assignment] of Object.entries(catalog.assignments)) {
      if (assignment.kind !== 'rotating') continue;
      this.rotating.set(speaker, {
        nextIndex: normalizeIndex(startCallerIndex, assignment.pool.length),
        inFlight: new Set(),
        commits: 0,
      });
    }
  }

  cast(turns: readonly Turn[]): VoiceCasting {
    const bySpeaker = new Map<string, VoiceId>();
    const allocations = new Map<string, Allocation>();
    const callerVoiceIds: VoiceId[] = [];

    const finish = (keep: boolean): void => {
      for (const { cursor, index, commitsAtCast } of allocations.values()) {
        if (!cursor.inFlight.delete(index)) continue;
        if (keep) {
          cursor.commits += 1;
        } else if (
          cursor.inFlight.size === 0 &&
          cursor.commits === commitsAtCast
        ) {
          // For the ordinary sequential failure, recycle the slot. After a
          // concurrent commit, rewinding would repeat an already used voice.
          cursor.nextIndex = index;
        }
      }
    };

    try {
      for (const turn of turns) {
        if (bySpeaker.has(turn.speaker)) continue;
        const assignment = this.catalog.assignments[turn.speaker];
        if (!assignment) {
          throw new Error(
            `Speaker "${turn.speaker}" has no voice assignment in the catalogue`,
          );
        }
        if (assignment.kind === 'fixed') {
          bySpeaker.set(turn.speaker, assignment.voiceId);
          continue;
        }

        const cursor = this.rotating.get(turn.speaker);
        if (!cursor)
          throw new Error(`Missing rotating cursor for ${turn.speaker}`);
        if (cursor.inFlight.size >= assignment.pool.length) {
          throw new Error(
            `Every caller voice for "${turn.speaker}" is already in flight`,
          );
        }
        let index = cursor.nextIndex;
        while (cursor.inFlight.has(index)) {
          index = (index + 1) % assignment.pool.length;
        }
        const voiceId = assignment.pool[index];
        bySpeaker.set(turn.speaker, voiceId);
        callerVoiceIds.push(voiceId);
        cursor.inFlight.add(index);
        cursor.nextIndex = (index + 1) % assignment.pool.length;
        allocations.set(turn.speaker, {
          cursor,
          index,
          commitsAtCast: cursor.commits,
        });
      }
    } catch (error) {
      finish(false);
      throw error;
    }

    return {
      voiceFor: (speaker) => {
        const voiceId = bySpeaker.get(speaker);
        if (!voiceId) {
          throw new Error(`Speaker "${speaker}" was not cast in this request`);
        }
        return voiceId;
      },
      callerVoiceIds,
      commit: () => finish(true),
      abort: () => finish(false),
    };
  }
}

function normalizeIndex(index: number, size: number): number {
  return ((index % size) + size) % size;
}

export const createVoiceCaster = (
  catalog: VoiceCatalogSnapshot,
  startCallerIndex = 0,
): VoiceCaster => new VoiceCaster(catalog, startCallerIndex);

const VOCAL_TAG_SET: ReadonlySet<string> = new Set(VOCAL_TAGS);
const ANGLE_RUN = /<[^<>\r\n]*>/g;

/**
 * The placeholder msedge voice cannot perform Libra vocal tags. Remove only the
 * official tag literals; an arbitrary angle-bracket run is not ours to eat.
 */
export const stripVocalTags = (text: string): string =>
  text.replace(ANGLE_RUN, (raw) => (VOCAL_TAG_SET.has(raw) ? '' : raw));

/** Stage directions and vocal tags are for a reader, not a listener. */
export const cleanSpokenText = (text: string): string =>
  stripVocalTags(text)
    .replace(/\[.*?\]/g, '')
    .replace(/\(.*?\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
