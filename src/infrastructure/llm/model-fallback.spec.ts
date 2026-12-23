import {
  ModelRoutesExhaustedError,
  runModelFallback,
  type ModelCandidate,
} from './model-fallback';

function candidate(providerId: string): ModelCandidate {
  return {
    role: 'writer',
    kind: 'language',
    providerId,
    modelId: 'm',
    model: {},
    vision: false,
  };
}

describe('runModelFallback', () => {
  it('tries candidates in order and returns the first success', async () => {
    const seen: string[] = [];
    const value = await runModelFallback(
      [candidate('a'), candidate('b')],
      (c) => {
        seen.push(c.providerId);
        return c.providerId === 'a'
          ? Promise.reject(new Error('quota'))
          : Promise.resolve(42);
      },
    );
    expect(value).toBe(42);
    expect(seen).toEqual(['a', 'b']);
  });

  it('throws one error listing every failed candidate when all routes fail', async () => {
    await expect(
      runModelFallback([candidate('a'), candidate('b')], () =>
        Promise.reject(new Error('nope')),
      ),
    ).rejects.toMatchObject({
      name: 'ModelRoutesExhaustedError',
      failures: [
        { candidate: { providerId: 'a' } },
        { candidate: { providerId: 'b' } },
      ],
    });
  });

  it('stops without trying later candidates when the error is marked terminal', async () => {
    const seen: string[] = [];
    const terminal = new Error('bad output');
    await expect(
      runModelFallback(
        [candidate('a'), candidate('b')],
        (c) => {
          seen.push(c.providerId);
          return Promise.reject(terminal);
        },
        (error) => error === terminal,
      ),
    ).rejects.toBe(terminal);
    expect(seen).toEqual(['a']);
  });

  it('reports an empty candidate list as exhausted', async () => {
    await expect(
      runModelFallback([], () => Promise.resolve(1)),
    ).rejects.toBeInstanceOf(ModelRoutesExhaustedError);
  });
});
