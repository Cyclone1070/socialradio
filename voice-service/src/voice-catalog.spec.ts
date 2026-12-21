import { testVoiceCatalog } from './voice-catalog.fixture';
import {
  loadVoiceCatalog,
  parseVoiceCatalog,
  voiceProfileFor,
} from './voice-catalog';
import fs from 'node:fs';
import path from 'node:path';

type AssignmentDraft = {
  kind: string;
  voiceId?: string;
  pool?: string[];
};
type VoiceDraft = {
  id: string;
  recipe: Record<string, unknown>;
  defaultDelivery?: unknown;
};
type CatalogDraft = {
  version: string;
  assignments: Record<string, AssignmentDraft>;
  voices: VoiceDraft[];
};

const draft = (): CatalogDraft =>
  JSON.parse(JSON.stringify(testVoiceCatalog())) as CatalogDraft;

describe('voice catalogue validation', () => {
  it('accepts a complete catalogue with fixed hosts and a rotating caller pool', () => {
    const catalog = testVoiceCatalog();
    expect(catalog.version).toBe('test-catalog-v1');
    expect(voiceProfileFor(catalog, 'host-nina').recipe).toEqual({
      kind: 'direct',
      performer: 'nina',
    });
    expect(catalog.assignments.Caller).toEqual({
      kind: 'rotating',
      pool: ['caller-one', 'caller-two', 'caller-three'],
    });
  });

  it('rejects an assignment to a voice that is not defined', () => {
    const catalog = draft();
    catalog.assignments.Nina.voiceId = 'not-a-voice';
    expect(() => parseVoiceCatalog(catalog)).toThrow(/unknown voice id/);
  });

  it('rejects duplicate voice ids', () => {
    const catalog = draft();
    catalog.voices[1].id = catalog.voices[0].id;
    expect(() => parseVoiceCatalog(catalog)).toThrow(/duplicate voice id/);
  });

  it('rejects a derived voice whose performer and target are the same', () => {
    const catalog = draft();
    catalog.voices[3].recipe = {
      ...catalog.voices[3].recipe,
      target: 'nina',
    };
    expect(() => parseVoiceCatalog(catalog)).toThrow(
      /performer different from its target/,
    );
  });

  it('rejects an unreferenced voice and a repeated rotation entry', () => {
    const unused = draft();
    unused.voices.push({
      id: 'nobody',
      recipe: { kind: 'direct', performer: 'jon' },
    });
    expect(() => parseVoiceCatalog(unused)).toThrow(/no assignment/);

    const repeated = draft();
    repeated.assignments.Caller.pool?.push('caller-one');
    expect(() => parseVoiceCatalog(repeated)).toThrow(/must not repeat/);
  });

  it('rejects a tau other than the locked 0.3 and a malformed reference hash', () => {
    const tau = draft();
    tau.voices[3].recipe = { ...tau.voices[3].recipe, tau: 0.4 };
    expect(() => parseVoiceCatalog(tau)).toThrow();

    const hash = draft();
    const reference = hash.voices[3].recipe.reference as { sha256: string };
    reference.sha256 = 'not-a-hash';
    expect(() => parseVoiceCatalog(hash)).toThrow();
  });

  it('rejects a reference id that could escape the reference directory and an unknown FX chain', () => {
    const traversal = draft();
    const reference = traversal.voices[3].recipe.reference as { id: string };
    reference.id = '../nina';
    expect(() => parseVoiceCatalog(traversal)).toThrow(/safe file name/);

    const fx = draft();
    fx.voices[3].recipe = {
      ...fx.voices[3].recipe,
      fxChain: 'remote-compression',
    };
    expect(() => parseVoiceCatalog(fx)).toThrow();
  });

  it('fails clear lookup for an unknown voice id', () => {
    expect(() => voiceProfileFor(testVoiceCatalog(), 'missing')).toThrow(
      /not in the catalogue/,
    );
  });
});

describe('loadVoiceCatalog', () => {
  it('reads and validates a JSON catalogue file', () => {
    const filePath = path.join(__dirname, 'voice-catalog.test-input.json');
    fs.writeFileSync(filePath, JSON.stringify(testVoiceCatalog()));
    try {
      expect(loadVoiceCatalog(filePath).version).toBe('test-catalog-v1');
    } finally {
      fs.rmSync(filePath, { force: true });
    }
  });
});
