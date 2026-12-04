// @vitest-environment jsdom
import { ApiNonProblemError, ApiProblemError, ProblemConflictRoundStateReason } from '@poppy/api-client';
import { CONFLICT_ROUND_STATE_REASONS } from '@poppy/contract';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CONFLICT_REASON_MESSAGE,
  ERROR_PANEL_TEST_IDS as IDS,
  ErrorPanel,
  NEXT_STEP_BY_TYPE,
  isNotCompleteProblem,
} from '../src/index.ts';
import { buildProblem, clientErrorFor, clientErrorForProblem } from './fixtures/problems.ts';

afterEach(() => {
  cleanup();
});

const REQUEST_ID = 'req-test-0001';

async function problemError(problem: unknown): Promise<ApiProblemError> {
  const error = await clientErrorForProblem(problem);
  if (!(error instanceof ApiProblemError)) throw new Error('fixture did not parse as a client problem');
  return error;
}

function byId(container: HTMLElement, id: string): HTMLElement | null {
  return container.querySelector(`[data-testid="${id}"]`);
}

describe('CONFLICT_REASON_MESSAGE', () => {
  it('has a non-empty message for every member of ProblemConflictRoundStateReason', () => {
    const members = Object.values(ProblemConflictRoundStateReason);
    expect(members.length).toBeGreaterThan(0);
    for (const member of members) {
      expect(CONFLICT_REASON_MESSAGE[member].trim()).not.toBe('');
    }
    expect(Object.keys(CONFLICT_REASON_MESSAGE).sort()).toStrictEqual([...members].sort());
  });

  it('covers exactly the reasons in the contract registry', () => {
    expect(Object.keys(CONFLICT_REASON_MESSAGE).sort()).toStrictEqual([...CONFLICT_ROUND_STATE_REASONS].sort());
  });
});

describe('NEXT_STEP_BY_TYPE', () => {
  it('has a non-empty next step for every type', () => {
    for (const text of Object.values(NEXT_STEP_BY_TYPE)) expect(text.trim()).not.toBe('');
  });
});

describe('isNotCompleteProblem', () => {
  it('returns false for the 404 not-found problem the server sends today', async () => {
    const error = await problemError(buildProblem('not-found', REQUEST_ID, {}));
    expect(error.status).toBe(404);
    expect(error.problem.type).toBe('/v1/problems/not-found');
    expect(isNotCompleteProblem(error.problem)).toBe(false);
  });
});

describe('ErrorPanel ghost', () => {
  it('is decorative, placed after the message, and has empty alternative text', async () => {
    const error = await problemError(buildProblem('internal-error', REQUEST_ID, {}));
    const { container } = render(<ErrorPanel error={error} onRetry={() => undefined} />);
    const ghost = byId(container, IDS.ghost);
    const message = byId(container, IDS.message);
    expect(ghost?.getAttribute('alt')).toBe('');
    expect(ghost?.getAttribute('aria-hidden')).toBe('true');
    expect(ghost?.parentElement).toBe(message?.parentElement);
    expect(message?.compareDocumentPosition(ghost as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('leaves message, next step and retry in place when the ghost is removed', async () => {
    const error = await problemError(buildProblem('unauthorized', REQUEST_ID, {}));
    const { container } = render(<ErrorPanel error={error} onRetry={() => undefined} />);
    byId(container, IDS.ghost)?.remove();
    expect(byId(container, IDS.ghost)).toBeNull();
    expect(byId(container, IDS.title)?.textContent).toBe(error.problem.title);
    expect(byId(container, IDS.detail)?.textContent).toBe(error.problem.detail);
    expect(byId(container, IDS.nextStep)?.textContent).toBe(NEXT_STEP_BY_TYPE['/v1/problems/unauthorized']);
    expect(byId(container, IDS.retry)?.tagName).toBe('BUTTON');
  });

  it('leaves the generic message and retry in place for a non-problem error when the ghost is removed', async () => {
    const error = await clientErrorFor(502, '<html>Bad Gateway</html>', 'text/html');
    expect(error).toBeInstanceOf(ApiNonProblemError);
    const { container } = render(<ErrorPanel error={error} />);
    byId(container, IDS.ghost)?.remove();
    expect(byId(container, IDS.detail)?.textContent?.trim()).not.toBe('');
    expect(byId(container, IDS.retry)?.tagName).toBe('BUTTON');
  });
});

describe('ErrorPanel problem rendering', () => {
  it('shows no retry for a problem when no handler is given', async () => {
    const error = await problemError(buildProblem('forbidden', REQUEST_ID, {}));
    const { container } = render(<ErrorPanel error={error} />);
    expect(byId(container, IDS.retry)).toBeNull();
    expect(byId(container, IDS.requestId)?.textContent).toBe(`Request id ${REQUEST_ID}`);
  });

  it('shows retryAfterSeconds for a rate-limited problem', async () => {
    const error = await problemError(buildProblem('rate-limited', REQUEST_ID, { retryAfterSeconds: 30 }));
    const { container } = render(<ErrorPanel error={error} />);
    expect(byId(container, IDS.retryAfter)?.textContent).toBe('Try again in 30 seconds.');
  });

  it('uses "poppy" in lowercase only, if at all', async () => {
    const error = await problemError(buildProblem('internal-error', REQUEST_ID, {}));
    const { container } = render(<ErrorPanel error={error} onRetry={() => undefined} />);
    for (const match of (container.textContent ?? '').match(/poppy/gi) ?? []) expect(match).toBe('poppy');
  });
});
