import type { VoiceCatalogSnapshot } from './voice-catalog';
import type { VoiceId } from './speech-renderer';
import { Turn, VOCAL_TAGS } from './types';

/** One request's resolved speaker -> voice assignment. */
export interface VoiceCasting {
  voiceFor: (speaker: string) => VoiceId;
  /** The rotating identit(ies) picked for this request, in speaking order. */
  callerVoiceIds: VoiceId[];
  /**
   * Advance rotation. The orchestrator calls this only after the render and its
   * validation succeed, so a failed request does not consume a caller voice.
   */
  commit: () => void;
}

/**
 * Casting is a property of voice-service, not of an app caller or a model
 * adapter. It reads the immutable voice catalogue, and has no default voice for
 * an unknown speaker.
 */
export class VoiceCaster {
  private readonly nextCallerIndexes = new Map<string, number>();

  constructor(
    private readonly catalog: VoiceCatalogSnapshot,
    startCallerIndex = 0,
  ) {
    for (const [speaker, assignment] of Object.entries(catalog.assignments)) {
      if (assignment.kind !== 'rotating') continue;
      this.nextCallerIndexes.set(
        speaker,
        normalizeIndex(startCallerIndex, assignment.pool.length),
      );
    }
  }

  cast(turns: readonly Turn[]): VoiceCasting {
    const bySpeaker = new Map<string, VoiceId>();
    const pendingIndexes = new Map<string, number>();
    const callerVoiceIds: VoiceId[] = [];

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
      const index = this.nextCallerIndexes.get(turn.speaker) ?? 0;
      const voiceId = assignment.pool[index];
      bySpeaker.set(turn.speaker, voiceId);
      callerVoiceIds.push(voiceId);
      pendingIndexes.set(
        turn.speaker,
        normalizeIndex(index + 1, assignment.pool.length),
      );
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
      commit: () => {
        for (const [speaker, index] of pendingIndexes) {
          this.nextCallerIndexes.set(speaker, index);
        }
      },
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
