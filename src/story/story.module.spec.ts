import 'reflect-metadata';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import { ContentModule } from '../content/content.module';
import { DecisionsModule } from '../infrastructure/decisions/decisions.module';
import {
  StoryItemSchema,
  StoryMatchSchema,
  StorySchema,
} from '../infrastructure/database/schemas/story.schema';
import { StoryContract } from './story.contract';
import { StoryModule } from './story.module';
import { StoryService } from './story.service';
import { StoryPrepService } from './story-prep.service';
import { StoryGateService } from './story-gate.service';
import {
  DEFAULT_STORY_PICK_RNG,
  STORY_PICK_RNG,
  StoryPickerService,
} from './story-picker.service';
import { StoryCleanupService } from './story-cleanup.service';
import { StoryMatchService } from './story-match.service';

const metadata = (key: string): unknown[] =>
  (Reflect.getMetadata(key, StoryModule) as unknown[] | undefined) ?? [];

describe('StoryModule', () => {
  it('imports content and decisions and registers the story schemas', () => {
    const imports = metadata(MODULE_METADATA.IMPORTS);

    expect(imports).toEqual(
      expect.arrayContaining([ContentModule, DecisionsModule]),
    );
    const registeredTokens = imports
      .filter(
        (entry): entry is { providers: Array<{ provide: unknown }> } =>
          typeof entry === 'object' && entry !== null && 'providers' in entry,
      )
      .flatMap((entry) => entry.providers.map((provider) => provider.provide));
    expect(registeredTokens).toEqual(
      expect.arrayContaining([
        getRepositoryToken(StorySchema),
        getRepositoryToken(StoryItemSchema),
        getRepositoryToken(StoryMatchSchema),
      ]),
    );
  });

  it('provides the story services, contract alias, pick RNG and exports', () => {
    const providers = metadata(MODULE_METADATA.PROVIDERS);
    const exportsList = metadata(MODULE_METADATA.EXPORTS);

    expect(providers).toEqual(
      expect.arrayContaining([
        StoryMatchService,
        StoryPrepService,
        StoryGateService,
        StoryPickerService,
        StoryCleanupService,
        StoryService,
      ]),
    );
    expect(providers).toEqual(
      expect.arrayContaining([
        { provide: StoryContract, useClass: StoryService },
        { provide: STORY_PICK_RNG, useValue: DEFAULT_STORY_PICK_RNG },
      ]),
    );
    expect(exportsList).toEqual(
      expect.arrayContaining([
        StoryContract,
        StoryService,
        StoryCleanupService,
      ]),
    );
  });
});
