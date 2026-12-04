// @vitest-environment jsdom
import { ApiNonProblemError, ApiProblemError } from '@poppy/api-client';
import { CONFLICT_ROUND_STATE_REASONS } from '@poppy/contract';
import { cleanup, fireEvent, render } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CONFLICT_REASON_MESSAGE,
  ERROR_PANEL_TEST_IDS as IDS,
  ErrorPanel,
  NEXT_STEP_BY_TYPE,
  NON_PROBLEM_MESSAGE,
} from '../src/index.ts';
import { buildProblem, clientErrorFor, clientErrorForProblem, contractProblemArb } from './fixtures/problems.ts';

afterEach(() => {
  cleanup();
});

function byId(container: HTMLElement, id: string): HTMLElement | null {
  return container.querySelector(`[data-testid="${id}"]`);
}

describe('Feature: vote-ui, Property 22: Error_Panel renders without throwing for any contract-valid problem, and every conflict reason maps to a message', () => {
  // **Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 9.3**
  it('Feature: vote-ui, Property 22: renders any contract-valid problem with its title, detail, request id and next step', async () => {
    await fc.assert(
      fc.asyncProperty(contractProblemArb, async (problem) => {
        const error = await clientErrorForProblem(problem);
        const { container, unmount } = render(<ErrorPanel error={error} onRetry={() => undefined} />);
        try {
          expect(byId(container, IDS.panel)).not.toBeNull();
          if (!(error instanceof ApiProblemError)) {
            // A contract problem no client route declares: the client reports it as a non-problem.
            expect(byId(container, IDS.detail)?.textContent).toBe(NON_PROBLEM_MESSAGE);
            return;
          }
          const p = error.problem;
          expect(byId(container, IDS.title)?.textContent).toBe(p.title);
          expect(byId(container, IDS.detail)?.textContent).toBe(p.detail);
          expect(byId(container, IDS.requestId)?.textContent).toBe(`Request id ${p.requestId}`);
          const nextStep = NEXT_STEP_BY_TYPE[p.type];
          expect(nextStep.length).toBeGreaterThan(0);
          expect(byId(container, IDS.nextStep)?.textContent).toBe(nextStep);
          if (p.type === '/v1/problems/validation-error') {
            const items = [...container.querySelectorAll(`[data-testid="${IDS.validationErrors}"] li`)];
            expect(items.map((li) => li.textContent)).toStrictEqual(p.errors.map((e) => e.detail));
          }
          if (p.type === '/v1/problems/rate-limited') {
            expect(byId(container, IDS.retryAfter)?.textContent).toBe(
              `Try again in ${p.retryAfterSeconds} seconds.`,
            );
          }
          if (p.type === '/v1/problems/conflict-round-state') {
            const message = CONFLICT_REASON_MESSAGE[p.reason];
            expect(message.length).toBeGreaterThan(0);
            expect(byId(container, IDS.reason)?.textContent).toBe(message);
          }
        } finally {
          unmount();
        }
      }),
      { numRuns: 100 },
    );
  });

  it('Feature: vote-ui, Property 22: every conflict reason in the contract renders its mapped message', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...CONFLICT_ROUND_STATE_REASONS),
        fc.constantFrom('SeatError', 'ConflictError'),
        fc.string({ minLength: 1, maxLength: 128 }),
        async (reason, engineCode, requestId) => {
          const problem = buildProblem('conflict-round-state', requestId, { engineCode, reason }, reason);
          const error = await clientErrorForProblem(problem);
          expect(error).toBeInstanceOf(ApiProblemError);
          const { container, unmount } = render(<ErrorPanel error={error} />);
          try {
            const message = CONFLICT_REASON_MESSAGE[reason];
            expect(message.trim().length).toBeGreaterThan(0);
            expect(byId(container, IDS.reason)?.textContent).toBe(message);
          } finally {
            unmount();
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});

const nonProblemBodyArb = fc.oneof(
  fc.constant(''),
  fc.string({ maxLength: 200 }),
  fc.constant('<html><body><h1>502 Bad Gateway</h1></body></html>'),
  fc.json({ maxDepth: 2 }),
);

describe('Feature: vote-ui, Property 23: Non-problem responses never throw and always offer retry', () => {
  // **Validates: Requirements 7.6, 9.3**
  it('Feature: vote-ui, Property 23: any non-problem error response renders a generic message and a working retry', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 400, max: 599 }),
        nonProblemBodyArb,
        fc.constantFrom('text/html', 'application/json', 'text/plain', null),
        fc.boolean(),
        async (status, body, contentType, withHandler) => {
          const error = await clientErrorFor(status, body, contentType);
          fc.pre(error instanceof ApiNonProblemError);
          const onRetry = vi.fn();
          const { container, unmount } = render(
            withHandler ? <ErrorPanel error={error} onRetry={onRetry} /> : <ErrorPanel error={error} />,
          );
          try {
            expect(byId(container, IDS.detail)?.textContent).toBe(NON_PROBLEM_MESSAGE);
            expect(byId(container, IDS.title)).toBeNull();
            expect(byId(container, IDS.requestId)).toBeNull();
            const retry = byId(container, IDS.retry);
            expect(retry).not.toBeNull();
            expect(retry?.tagName).toBe('BUTTON');
            expect(retry?.textContent?.trim().length).toBeGreaterThan(0);
            if (withHandler && retry !== null) {
              fireEvent.click(retry);
              expect(onRetry).toHaveBeenCalledTimes(1);
            }
          } finally {
            unmount();
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
