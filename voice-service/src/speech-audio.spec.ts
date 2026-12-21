import { measureMp3Seconds } from './mp3';
import {
  canonicalSpeechWav,
  concatSpeechClips,
  decodeMp3ToSpeechWav,
  encodeSpeechMp3,
  parseSpeechWav,
} from './speech-audio';

function tonePcm(samples = 24000): Buffer {
  const pcm = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    pcm.writeInt16LE(
      Math.round(Math.sin((2 * Math.PI * 440 * i) / 24000) * 3000),
      i * 2,
    );
  }
  return pcm;
}

describe('canonical speech WAV', () => {
  it('round-trips mono 24 kHz PCM16 samples', () => {
    const pcm = tonePcm(240);
    const wav = canonicalSpeechWav(pcm);
    expect(parseSpeechWav(wav).sampleCount).toBe(240);
    expect(parseSpeechWav(wav).pcm.equals(pcm)).toBe(true);
  });

  it('rejects a WAV at another sample rate, a stereo WAV and a broken header', () => {
    const wrongRate = canonicalSpeechWav(tonePcm(24));
    wrongRate.writeUInt32LE(16000, 24);
    expect(() => parseSpeechWav(wrongRate)).toThrow(/24000 Hz/);

    const stereo = canonicalSpeechWav(tonePcm(24));
    stereo.writeUInt16LE(2, 22);
    expect(() => parseSpeechWav(stereo)).toThrow(/mono/);

    expect(() => parseSpeechWav(Buffer.from('not a wav'))).toThrow(/WAV/);
  });

  it('concatenates validated clips in caller order', () => {
    const a = canonicalSpeechWav(tonePcm(10));
    const b = canonicalSpeechWav(tonePcm(20));
    expect(
      parseSpeechWav(canonicalSpeechWav(concatSpeechClips([a, b]))).sampleCount,
    ).toBe(30);
  });
});

describe('speech MP3 encoding', () => {
  it('turns canonical PCM into a measured MP3 track', async () => {
    const mp3 = await encodeSpeechMp3(tonePcm());
    expect(mp3.length).toBeGreaterThan(0);
    expect(measureMp3Seconds(mp3)).toBeGreaterThan(0.9);
  });

  it('decodes the placeholder MP3 into canonical 24 kHz mono WAV', async () => {
    const mp3 = await encodeSpeechMp3(tonePcm(4800));
    const wav = await decodeMp3ToSpeechWav(mp3);
    const parsed = parseSpeechWav(wav);
    expect(parsed.sampleCount).toBeGreaterThan(0);
  });
});
