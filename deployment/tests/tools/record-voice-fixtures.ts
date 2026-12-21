/**
 * Records the audio the Tier 1 voice mock replays, from the explicit
 * msedge-placeholder renderer. This is not the locked Libra-TTS + OpenVoice V2
 * engine, and these recordings are test fixtures only.
 *
 * Two kinds of recording, both measured by ffprobe rather than by our own parser:
 *   - one turn per speaker, which the service's unit tests hold the frame-based
 *     duration parser to;
 *   - one whole track, which the mock answers /synthesize with, along with the
 *     length ffprobe measured for it.
 *
 * Re-recording against the placeholder renderer is just running this file
 * (it may contact the msedge speech service):
 *   npx ts-node --transpile-only deployment/tests/tools/record-voice-fixtures.ts
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  concatSpeechClips,
  encodeSpeechMp3,
  parseSpeechWav,
} from '../../../voice-service/src/speech-audio';
import { buildSpeechJob } from '../../../voice-service/src/speech-plan';
import {
  MsEdgePlaceholderRenderer,
  msedgeVoiceFor,
} from '../../../voice-service/src/providers/msedge-placeholder.renderer';
import type { Script, Turn } from '../../../voice-service/src/types';
import { testVoiceCatalog } from '../../../voice-service/src/voice-catalog.fixture';
import { createVoiceCaster } from '../../../voice-service/src/voices';

const OUT_DIR = join(__dirname, '..', '..', '..', 'voice-service', 'fixtures');

/** One short turn per speaker, so concatenating two different files is exercised. */
const TURNS: Turn[] = [
  {
    speaker: 'Sam',
    text: 'Welcome back to the show.',
    delivery: { style: 'warm' },
  },
  {
    speaker: 'Nina',
    text: 'Glad to be here tonight.',
    delivery: { style: 'warm' },
  },
];

const measureSeconds = (file: string): number => {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file],
    { encoding: 'utf8' },
  ).trim();
  const seconds = Number(out);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(
      `ffprobe could not measure ${file}: ${JSON.stringify(out)}`,
    );
  }
  return seconds;
};

async function main(): Promise<void> {
  mkdirSync(OUT_DIR, { recursive: true });

  const catalog = testVoiceCatalog();
  const script: Script = {
    slotId: 'fixture-recording',
    kind: 'call_in',
    storyIds: ['fixture-recording'],
    outline: 'Fixture recording only.',
    turns: TURNS,
  };
  const casting = createVoiceCaster(catalog).cast(script.turns);
  const job = buildSpeechJob(script, catalog, casting);
  const result = await new MsEdgePlaceholderRenderer().render(job);
  if (result.clips.length !== job.turns.length) {
    throw new Error('placeholder renderer returned the wrong number of clips');
  }

  const manifest: {
    note: string;
    turns: {
      speaker: string;
      voice: string;
      text: string;
      file: string;
      bytes: number;
      seconds: number;
    }[];
    totalSeconds: number;
  } = {
    note: 'Recorded from the explicit msedge-placeholder renderer, NOT the locked Libra-TTS + OpenVoice V2 engine, by deployment/tests/tools/record-voice-fixtures.ts. seconds is measured with ffprobe, never derived by the decoder under test.',
    turns: [],
    totalSeconds: 0,
  };

  for (const [index, plan] of job.turns.entries()) {
    if (plan.voice.kind !== 'direct') {
      throw new Error('fixture recording expects direct host voices');
    }
    const clip = result.clips.find((entry) => entry.turnId === plan.turnId);
    if (!clip) throw new Error(`missing clip for ${plan.turnId}`);
    const voice = msedgeVoiceFor(plan.voice.performer);
    const audio = await encodeSpeechMp3(parseSpeechWav(clip.audio).pcm);
    const file = `turn-${voice}.mp3`;
    writeFileSync(join(OUT_DIR, file), audio);

    const seconds = measureSeconds(join(OUT_DIR, file));
    manifest.turns.push({
      speaker: TURNS[index].speaker,
      voice,
      text: plan.text,
      file,
      bytes: audio.length,
      seconds,
    });
    manifest.totalSeconds += seconds;
    manifest.totalSeconds = Number(manifest.totalSeconds.toFixed(3));
    process.stdout.write(
      `recorded ${file}: ${audio.length} bytes, ${seconds}s\n`,
    );
  }

  writeFileSync(
    join(OUT_DIR, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );

  // The mock answers any script with this track, so the app's side of the boundary
  // is exercised end to end while the audio itself stays pregenerated.
  const track = await encodeSpeechMp3(
    concatSpeechClips(result.clips.map((clip) => clip.audio)),
  );
  writeFileSync(join(OUT_DIR, 'track.mp3'), track);
  const trackSeconds = measureSeconds(join(OUT_DIR, 'track.mp3'));
  writeFileSync(
    join(OUT_DIR, 'track.json'),
    `${JSON.stringify(
      {
        note: 'Placeholder audio replayed by the Tier 1 voice mock for any script; not locked production TTS. seconds is ffprobe, measured from track.mp3.',
        file: 'track.mp3',
        bytes: track.length,
        seconds: trackSeconds,
      },
      null,
      2,
    )}\n`,
  );

  process.stdout.write(
    `recorded track.mp3: ${track.length} bytes, ${trackSeconds}s (the mock answers /synthesize with this)\n`,
  );
}

void main();
