import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import { AudioService } from './audio.service';
import { StorageService } from '../infrastructure/storage/storage.service';
import { Script, TurnDelivery } from '../script/types/script.types';
import type {
  VoiceCast,
  VoiceSynthesisContext,
  VoiceSynthesisRequest,
} from './types/audio.types';

/**
 * The app no longer knows how speech is made. It sends the script to the voice
 * service and stores what comes back, along with the length the service measured
 * for that audio. Voices, concatenation and formats live on the other side of this
 * boundary, which is what makes the engine swappable. Every turn's writer-chosen
 * delivery (style, optional pace) travels with the script; voice, language and
 * seed are the voice service's own.
 */
describe('AudioService', () => {
  let service: AudioService;
  let fetchMock: jest.SpyInstance;

  const audio = Buffer.from([0xff, 0xf3, 0x64, 0xc4, 0x00, 0x01]);

  const mockStorageService = {
    write: jest.fn<Promise<void>, [{ key: string; content: Buffer }]>(),
  };

  const mockConfigService = {
    get: jest.fn((key: string) => {
      if (key === 'VOICE_SERVICE_URL') return 'http://voice:3002';
      if (key === 'VOICE_SERVICE_TOKEN') return 'voice-token';
      return null;
    }),
  };

  const script: Script = {
    slotId: 'slot-123',
    kind: 'call_in',
    storyIds: ['story-123', 'story-456'],
    outline: 'STEP 1: open. STEP 2: call. STEP 3: answer. STEP 4: close.',
    turns: [
      {
        speaker: 'Nina',
        text: 'Welcome to the show.',
        delivery: { style: 'warm' },
      },
      {
        speaker: 'Sam',
        text: 'Glad to be here.',
        delivery: { style: 'cheerful', pace: 'fast' },
      },
      {
        speaker: 'Caller',
        text: 'Hello from the road.',
        delivery: { style: 'excited', pace: 'slow' },
      },
      {
        speaker: 'Nina',
        text: 'Tell us more.',
        delivery: { style: 'wry' },
      },
      {
        speaker: 'Sam',
        text: 'Thanks for listening.',
        delivery: { style: 'tender' },
      },
    ],
  };

  const defaultVoiceCast: VoiceCast = {
    voiceCatalogVersion: 'sha256:catalog-1',
    assignments: [
      { speaker: 'Nina', voiceId: 'host-nina', rotating: false },
      { speaker: 'Sam', voiceId: 'host-sam', rotating: false },
      { speaker: 'Caller', voiceId: 'caller-one', rotating: true },
    ],
  };
  const context: VoiceSynthesisContext = {
    channelId: 'channel-1',
    rotationHints: [
      {
        speaker: 'Caller',
        afterVoiceId: 'caller-three',
        afterVoiceCatalogVersion: 'sha256:old-catalog',
      },
    ],
    deadlineAtEpochMs: Date.now() + 60_000,
  };

  const respondWith = (init: {
    ok: boolean;
    status?: number;
    duration?: string | null;
    voiceCast?: VoiceCast | null;
    body?: Buffer;
  }): void => {
    const headers = new Headers();
    if (init.duration !== undefined && init.duration !== null) {
      headers.set('x-duration-seconds', init.duration);
    }
    if (init.voiceCast !== null) {
      headers.set(
        'x-voice-cast',
        JSON.stringify(init.voiceCast ?? defaultVoiceCast),
      );
    }
    fetchMock.mockResolvedValue({
      ok: init.ok,
      status: init.status ?? 200,
      headers,
      arrayBuffer: () =>
        Promise.resolve(new Uint8Array(init.body ?? audio).buffer),
    });
  };

  const sentBody = (): VoiceSynthesisRequest => {
    const firstCall = fetchMock.mock.calls[0] as [string, { body: string }];
    return JSON.parse(firstCall[1].body) as VoiceSynthesisRequest;
  };

  beforeEach(async () => {
    fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
    } as Response);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AudioService,
        { provide: StorageService, useValue: mockStorageService },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<AudioService>(AudioService);
    jest.clearAllMocks();
    mockStorageService.write.mockResolvedValue(undefined);
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  it('sends the script to the voice service and stores the audio it answers with', async () => {
    respondWith({ ok: true, duration: '4.632' });

    const result = await service.synthesizeScript(
      script,
      'audio/talk-x.mp3',
      context,
    );

    expect(fetchMock).toHaveBeenCalledWith(
      'http://voice:3002/synthesize',
      expect.objectContaining({
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer voice-token',
        },
        body: JSON.stringify({
          script,
          channelId: context.channelId,
          rotationHints: context.rotationHints,
          deadlineAtEpochMs: context.deadlineAtEpochMs,
        }),
        signal: expect.any(AbortSignal) as AbortSignal,
      }),
    );
    expect(mockStorageService.write).toHaveBeenCalledTimes(1);
    const [written] = mockStorageService.write.mock.calls[0];
    expect(written.key).toBe('audio/talk-x.mp3');
    expect(written.content).toEqual(audio);
    expect(result).toEqual({
      filePath: 'audio/talk-x.mp3',
      // The service measured this from the audio it produced; the app only records
      // it, so the queue advances by the truth rather than by an estimate.
      durationSeconds: 4.632,
      storyIds: ['story-123', 'story-456'],
      voiceCast: defaultVoiceCast,
    });
  });

  it("sends every turn's required style and optional pace on the wire", async () => {
    respondWith({ ok: true, duration: '4.632' });

    await service.synthesizeScript(script, 'audio/talk-x.mp3', context);

    const body = sentBody();
    expect(body.script.turns.map((turn) => turn.delivery)).toEqual([
      { style: 'warm' },
      { style: 'cheerful', pace: 'fast' },
      { style: 'excited', pace: 'slow' },
      { style: 'wry' },
      { style: 'tender' },
    ]);
  });

  it('sends no voice, language or seed: those belong to the voice service', async () => {
    respondWith({ ok: true, duration: '4.632' });

    await service.synthesizeScript(script, 'audio/talk-x.mp3', context);

    const body = sentBody();
    expect(body.script).not.toHaveProperty('voice');
    expect(body).not.toHaveProperty('language');
    expect(body).not.toHaveProperty('seed');
    for (const turn of script.turns) {
      expect(turn.delivery).not.toHaveProperty('voice');
      expect(turn.delivery).not.toHaveProperty('language');
      expect(turn.delivery).not.toHaveProperty('seed');
    }
  });

  it('requires a style on every delivery at the type level', () => {
    // @ts-expect-error style is required, so pace cannot stand alone
    const delivery: TurnDelivery = { pace: 'slow' };

    expect(delivery.pace).toBe('slow');
  });

  it('records the speaker-keyed voice cast and catalogue version', async () => {
    respondWith({ ok: true, duration: '4.632' });

    const result = await service.synthesizeScript(
      script,
      'audio/talk-x.mp3',
      context,
    );

    expect(result.voiceCast).toEqual(defaultVoiceCast);
  });

  it('rejects a missing or invalid voice cast instead of storing an unproven track', async () => {
    respondWith({ ok: true, duration: '4.632', voiceCast: null });
    await expect(
      service.synthesizeScript(script, 'audio/talk-x.mp3', context),
    ).rejects.toThrow(/voice cast/);
  });

  it('fails at construction without a VOICE_SERVICE_TOKEN', async () => {
    await expect(
      Test.createTestingModule({
        providers: [
          AudioService,
          { provide: StorageService, useValue: mockStorageService },
          { provide: ConfigService, useValue: { get: () => null } },
        ],
      }).compile(),
    ).rejects.toThrow(/VOICE_SERVICE_TOKEN/);
  });

  it('fails loudly when the voice service answers with an error', async () => {
    respondWith({ ok: false, status: 502 });

    await expect(
      service.synthesizeScript(script, 'audio/talk-x.mp3', context),
    ).rejects.toThrow(/502/);
    expect(mockStorageService.write).not.toHaveBeenCalled();
  });

  it('fails loudly rather than storing audio with an unusable length', async () => {
    respondWith({ ok: true, duration: 'not-a-number' });

    await expect(
      service.synthesizeScript(script, 'audio/talk-x.mp3', context),
    ).rejects.toThrow(/duration/i);
    expect(mockStorageService.write).not.toHaveBeenCalled();
  });

  it('fails loudly when the voice service reports no duration at all', async () => {
    respondWith({ ok: true });

    await expect(
      service.synthesizeScript(script, 'audio/talk-x.mp3', context),
    ).rejects.toThrow(/duration/i);
    expect(mockStorageService.write).not.toHaveBeenCalled();
  });

  it('refuses to guess an address when the voice service is not configured', async () => {
    mockConfigService.get.mockReturnValueOnce(null);

    await expect(
      service.synthesizeScript(script, 'audio/talk-x.mp3', context),
    ).rejects.toThrow(/VOICE_SERVICE_URL/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('logs the story ids it synthesized rather than a legacy post id', async () => {
    respondWith({ ok: true, duration: '4.632' });
    const logInfo = jest
      .spyOn(PinoLogger.prototype, 'info')
      .mockImplementation(() => undefined);

    try {
      await service.synthesizeScript(script, 'audio/talk-x.mp3', context);

      expect(logInfo).toHaveBeenCalledWith(
        expect.objectContaining({ storyIds: ['story-123', 'story-456'] }),
        expect.any(String),
      );
      const payload = logInfo.mock.calls[0][0] as Record<string, unknown>;
      expect(payload).not.toHaveProperty('postId');
    } finally {
      logInfo.mockRestore();
    }
  });
});
