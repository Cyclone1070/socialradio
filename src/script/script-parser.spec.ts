import {
  ScriptParseError,
  parseOutlineOutput,
  parseStructuredJson,
  parseWriterScriptOutput,
} from './script-parser';

describe('script parsing', () => {
  it('parses a plain speaker transcript with continuations', () => {
    const { turns } = parseWriterScriptOutput(
      'Nina: First line.\nSecond line.\nCaller: Hello.\nSam: Hey.',
      { allowedSpeakers: ['Nina', 'Sam', 'Caller'], minTurns: 3 },
    );

    expect(turns).toEqual([
      { speaker: 'Nina', text: 'First line. Second line.' },
      { speaker: 'Caller', text: 'Hello.' },
      { speaker: 'Sam', text: 'Hey.' },
    ]);
  });

  it('parses fenced JSON output with turns, outline and story ids', () => {
    const raw = [
      'Here is the script you asked for:',
      '```json',
      JSON.stringify({
        outline: '# OUTLINE\n## STEP 1: Intro',
        storyIds: ['story-1'],
        turns: [
          { speaker: 'Nina', text: 'Hello there.' },
          { speaker: 'Sam', text: 'Welcome.' },
        ],
      }),
      '```',
    ].join('\n');

    const parsed = parseWriterScriptOutput(raw, {
      allowedSpeakers: ['Nina', 'Sam', 'Caller'],
      minTurns: 2,
    });

    expect(parsed.turns).toEqual([
      { speaker: 'Nina', text: 'Hello there.' },
      { speaker: 'Sam', text: 'Welcome.' },
    ]);
    expect(parsed.outline).toContain('STEP 1');
    expect(parsed.storyIds).toEqual(['story-1']);
  });

  it('parses bare JSON surrounded by prose', () => {
    const parsed = parseWriterScriptOutput(
      'Draft: ' +
        JSON.stringify({ turns: [{ speaker: 'Bob', text: 'News.' }] }) +
        ' done',
      { allowedSpeakers: ['Bob'], minTurns: 1 },
    );

    expect(parsed.turns).toEqual([{ speaker: 'Bob', text: 'News.' }]);
  });

  it('applies the supplied speaker normalizer', () => {
    const { turns } = parseWriterScriptOutput('nina: Lowercase speaker.', {
      allowedSpeakers: ['Nina'],
      normalizeSpeaker: (speaker) =>
        speaker.toLowerCase() === 'nina' ? 'Nina' : speaker,
      minTurns: 1,
    });

    expect(turns[0].speaker).toBe('Nina');
  });

  it('reports an unknown speaker with a specific error', () => {
    expect(() =>
      parseWriterScriptOutput('Dave: Wrong cast.', {
        allowedSpeakers: ['Nina', 'Sam', 'Caller'],
        minTurns: 1,
      }),
    ).toThrow('Invalid speaker encountered in script: "Dave"');
  });

  it('reports too few turns', () => {
    expect(() =>
      parseWriterScriptOutput('Nina: Only one.', {
        allowedSpeakers: ['Nina'],
        minTurns: 5,
      }),
    ).toThrow('Script generated insufficient valid turns (1)');
  });

  it('reports malformed structured output', () => {
    expect(() =>
      parseWriterScriptOutput('```json\nnot json\n```', {
        allowedSpeakers: ['Bob'],
        minTurns: 1,
      }),
    ).toThrow(ScriptParseError);
    expect(() => parseStructuredJson('not json')).toThrow(ScriptParseError);
  });

  it('rejects a turns array with invalid entries', () => {
    expect(() =>
      parseWriterScriptOutput(
        JSON.stringify({ turns: [{ speaker: 'Bob', text: 4 }] }),
        { allowedSpeakers: ['Bob'], minTurns: 1 },
      ),
    ).toThrow('invalid turns');
  });

  it('parses outline markdown from raw or JSON or a fence', () => {
    expect(parseOutlineOutput('```markdown\n# OUTLINE\n## STEP 1\n```')).toBe(
      '# OUTLINE\n## STEP 1',
    );
    expect(
      parseOutlineOutput(JSON.stringify({ outline: '# OUTLINE\nSTEP 1' })),
    ).toBe('# OUTLINE\nSTEP 1');
  });

  it('rejects an empty outline', () => {
    expect(() => parseOutlineOutput('   ')).toThrow('empty');
  });
});
