import { Test } from '@nestjs/testing';
import { LlmModule } from './llm.module';
import { LlmService } from './llm.service';

describe('LlmModule', () => {
  it('provides the plain provider wrapper for slice modules', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [LlmModule],
    }).compile();

    expect(moduleRef.get(LlmService)).toBeInstanceOf(LlmService);
  });
});
