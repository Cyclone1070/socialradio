import type { VoiceCatalogSnapshot } from './voice-catalog';
import type {
  VoiceCast,
  VoiceCastAssignment,
  VoiceId,
  VoiceRotationHint,
} from './speech-renderer';
import { Turn, VOCAL_TAGS } from './types';

/** One script's resolved cast plus a lookup convenience for the planner. */
export interface VoiceCasting extends VoiceCast {
  voiceFor: (speaker: string) => VoiceId;
}

/**
 * Stateless catalogue resolution. A rotating speaker starts after the supplied
 * committed predecessor, or at the pool head when there is no predecessor. The
 * caller's channel-owned rotation row is persisted only by the app's append
 * transaction; this function never mutates state.
 */
export class VoiceCaster {
  constructor(private readonly catalog: VoiceCatalogSnapshot) {}

  cast(
    turns: readonly Turn[],
    hints: readonly VoiceRotationHint[] = [],
  ): VoiceCasting {
    const bySpeaker = new Map<string, VoiceId>();
    const assignments: VoiceCastAssignment[] = [];
    const seenHints = new Set<string>();

    for (const hint of hints) {
      if (seenHints.has(hint.speaker)) {
        throw new Error(`Duplicate rotation hint for "${hint.speaker}"`);
      }
      seenHints.add(hint.speaker);
      if (
        (hint.afterVoiceId === null) !==
        (hint.afterVoiceCatalogVersion === null)
      ) {
        throw new Error(
          `Rotation hint for "${hint.speaker}" must have both predecessor voice and catalogue version, or neither`,
        );
      }
    }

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
        assignments.push({
          speaker: turn.speaker,
          voiceId: assignment.voiceId,
          rotating: false,
        });
        continue;
      }

      const hint = hints.find((entry) => entry.speaker === turn.speaker);
      let poolIndex = 0;
      if (hint?.afterVoiceId) {
        const previousIndex = assignment.pool.indexOf(hint.afterVoiceId);
        if (previousIndex >= 0) {
          poolIndex = (previousIndex + 1) % assignment.pool.length;
        }
      }
      const voiceId = assignment.pool[poolIndex];
      bySpeaker.set(turn.speaker, voiceId);
      assignments.push({ speaker: turn.speaker, voiceId, rotating: true });
    }

    return {
      voiceCatalogVersion: this.catalog.version,
      assignments,
      voiceFor: (speaker) => {
        const voiceId = bySpeaker.get(speaker);
        if (!voiceId) {
          throw new Error(`Speaker "${speaker}" was not cast in this request`);
        }
        return voiceId;
      },
    };
  }
}

export const createVoiceCaster = (catalog: VoiceCatalogSnapshot): VoiceCaster =>
  new VoiceCaster(catalog);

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
