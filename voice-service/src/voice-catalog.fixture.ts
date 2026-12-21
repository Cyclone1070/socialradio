import { parseVoiceCatalog, type VoiceCatalogSnapshot } from './voice-catalog';

/**
 * Small valid catalogue for contract tests. It is parsed through the real
 * schema, so a test can never get a fixture that production loading rejects.
 */
export function testVoiceCatalog(): VoiceCatalogSnapshot {
  return parseVoiceCatalog({
    version: 'test-catalog-v1',
    assignments: {
      Nina: { kind: 'fixed', voiceId: 'host-nina' },
      Sam: { kind: 'fixed', voiceId: 'host-sam' },
      Bob: { kind: 'fixed', voiceId: 'host-bob' },
      Caller: {
        kind: 'rotating',
        pool: ['caller-one', 'caller-two', 'caller-three'],
      },
    },
    voices: [
      { id: 'host-nina', recipe: { kind: 'direct', performer: 'nina' } },
      { id: 'host-sam', recipe: { kind: 'direct', performer: 'sam' } },
      { id: 'host-bob', recipe: { kind: 'direct', performer: 'bob' } },
      {
        id: 'caller-one',
        recipe: {
          kind: 'derived',
          performer: 'nina',
          target: 'sofia',
          reference: { id: 'reference-sofia', sha256: 'a'.repeat(64) },
          fxChain: 'telephone-band',
          tau: 0.3,
        },
        defaultDelivery: { style: 'warm' },
      },
      {
        id: 'caller-two',
        recipe: {
          kind: 'derived',
          performer: 'sam',
          target: 'aliya',
          reference: { id: 'reference-aliya', sha256: 'b'.repeat(64) },
          fxChain: 'guest-room',
          tau: 0.3,
        },
        defaultDelivery: { style: 'cheerful', pace: 'slow' },
      },
      {
        id: 'caller-three',
        recipe: {
          kind: 'derived',
          performer: 'nina',
          target: 'maya',
          reference: { id: 'reference-maya', sha256: 'c'.repeat(64) },
          fxChain: 'guest-room',
          tau: 0.3,
        },
      },
    ],
  });
}
