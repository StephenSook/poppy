import { describe, expect, it } from 'vitest';
import type { Envelope } from '../../src/envelope/load';
import {
  FirstStepPreviousError,
  baselineDefinition,
  buildRenderedRequest,
  renderSystem,
  renderUser,
} from '../../src/manifest/render';

const envelope: Envelope = {
  model: 'claude-sonnet-5-5',
  effort: 'high',
  max_tokens: 777,
  output_instruction: 'Answer in 60 words.',
};

describe('renderUser', () => {
  it('replaces both placeholders', () => {
    expect(renderUser({ system: '', user: 'A {{task}} B {{previous}} C {{task}}' }, 1, 'T', 'P')).toBe(
      'A T B P C T',
    );
  });

  it('does not expand placeholders inside replaced text', () => {
    expect(renderUser({ system: '', user: '{{previous}}|{{task}}' }, 1, '{{previous}}', '{{task}}')).toBe(
      '{{task}}|{{previous}}',
    );
  });

  it('refuses {{previous}} in step 0 with its index', () => {
    expect(() => renderUser({ system: '', user: 'x {{previous}}' }, 0, 'T', undefined)).toThrow(
      FirstStepPreviousError,
    );
    expect(() => renderUser({ system: '', user: 'x {{previous}}' }, 0, 'T', undefined)).toThrow(/Step 0/);
  });

  it('renders the empty previous reply used for worst-case counting', () => {
    expect(renderUser({ system: '', user: 'a{{previous}}b' }, 2, 'T', '')).toBe('ab');
  });
});

describe('renderSystem', () => {
  it('appends the instruction after a blank line on the final step only', () => {
    expect(renderSystem({ system: 'S', user: '' }, true, 'I')).toBe('S\n\nI');
    expect(renderSystem({ system: 'S', user: '' }, false, 'I')).toBe('S');
  });

  it('uses the instruction alone when the final system text is empty', () => {
    expect(renderSystem({ system: '', user: '' }, true, 'I')).toBe('I');
  });
});

describe('buildRenderedRequest', () => {
  it('uses the envelope model, effort and max_tokens and no sampling parameter', () => {
    const req = buildRenderedRequest(envelope, { system: 'S', user: '{{task}}' }, 0, true, 'T', undefined);
    expect(req).toEqual({
      model: 'claude-sonnet-5-5',
      effort: 'high',
      maxOutputTokens: 777,
      system: 'S\n\nAnswer in 60 words.',
      messages: [{ role: 'user', content: 'T' }],
    });
    expect(Object.keys(req).sort()).toEqual(['effort', 'maxOutputTokens', 'messages', 'model', 'system']);
  });

  it('sends no system for an empty non-final system text', () => {
    const req = buildRenderedRequest(envelope, { system: '', user: '{{task}}' }, 0, false, 'T', undefined);
    expect('system' in req).toBe(false);
  });

  it('sends no system when the baseline has an empty instruction', () => {
    const req = buildRenderedRequest(
      { ...envelope, output_instruction: '' },
      baselineDefinition().steps[0]!,
      0,
      true,
      'T',
      undefined,
    );
    expect('system' in req).toBe(false);
    expect(req.messages).toEqual([{ role: 'user', content: 'T' }]);
  });
});

describe('baselineDefinition', () => {
  it('is one step passing the task alone', () => {
    expect(baselineDefinition()).toEqual({ steps: [{ system: '', user: '{{task}}' }] });
  });
});
