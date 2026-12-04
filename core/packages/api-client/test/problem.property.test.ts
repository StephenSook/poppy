import { PROBLEMS, PROBLEM_NAMES, problemSchema } from '@poppy/contract';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiNonProblemError, ApiProblemError, configureApiClient, poppyFetch } from '../src/index.ts';

let fetchStub: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchStub = vi.fn();
  vi.stubGlobal('fetch', fetchStub);
  configureApiClient('https://example.test/api');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function failWith(response: Response): Promise<unknown> {
  fetchStub.mockResolvedValueOnce(response);
  try {
    await poppyFetch('/v1/anything');
  } catch (error) {
    return error;
  }
  throw new Error('poppyFetch resolved but an error was expected');
}

const requestId = fc.stringMatching(/^[A-Za-z0-9_-]{1,64}$/);
const text = fc.string({ minLength: 1, maxLength: 120 });

/** One contract problem body per name that the API declares, built then parsed with the contract. */
const validProblem = fc
  .oneof(
    fc.record({ name: fc.constant('validation-error' as const), errors: fc.array(fc.record({ detail: fc.string({ maxLength: 80 }), pointer: fc.string({ maxLength: 80 }) }), { maxLength: 4 }) }),
    fc.record({ name: fc.constant('rate-limited' as const), retryAfterSeconds: fc.nat(100000) }),
    fc.record({ name: fc.constant('unauthorized' as const) }),
    fc.record({ name: fc.constant('forbidden' as const) }),
    fc.record({ name: fc.constant('not-found' as const) }),
    fc.record({ name: fc.constant('internal-error' as const) }),
  )
  .chain((variant) =>
    fc.record({ id: requestId, detail: text }).map(({ id, detail }) => {
      const { name, ...extensions } = variant;
      const entry = PROBLEMS[name];
      const body = problemSchema(name).parse({
        type: entry.type,
        title: entry.title,
        status: entry.status,
        detail,
        instance: `urn:request:${id}`,
        requestId: id,
        ...extensions,
      });
      return { status: entry.status as number, body: body as Record<string, unknown> };
    }),
  );

const NOT_A_PROBLEM_KEYS = ['type', 'title', 'detail', 'instance', 'requestId', 'problem'] as const;

describe('Feature: web-foundation, Property 13', () => {
  it('Feature: web-foundation, Property 13: a contract problem body gives ApiProblemError with the parsed body', async () => {
    await fc.assert(
      fc.asyncProperty(validProblem, fc.constantFrom('application/problem+json', 'application/json'), async ({ status, body }, contentType) => {
        const response = new Response(JSON.stringify(body), { status, headers: { 'content-type': contentType } });
        const error = await failWith(response);
        expect(error).toBeInstanceOf(ApiProblemError);
        const err = error as ApiProblemError;
        expect(err.status).toBe(status);
        expect(err.problem).toEqual(body);
      }),
      { numRuns: 100 },
    );
  });

  it('Feature: web-foundation, Property 13: any other error body gives a bare ApiNonProblemError', async () => {
    const otherBody = fc.oneof(fc.string({ maxLength: 200 }), fc.json());
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 400, max: 599 }),
        fc.constantFrom('text/html', 'text/plain', 'application/json', 'application/problem+json'),
        otherBody,
        async (status, contentType, body) => {
          let parsedJson: unknown;
          let isJson = true;
          try {
            parsedJson = JSON.parse(body);
          } catch {
            isJson = false;
          }
          if (isJson) {
            // Oracle: the contract's own schemas must also refuse this body.
            fc.pre(PROBLEM_NAMES.every((name) => !problemSchema(name).safeParse(parsedJson).success));
          }
          const response = new Response(body, { status, headers: { 'content-type': contentType } });
          const error = await failWith(response);
          expect(error).toBeInstanceOf(ApiNonProblemError);
          const err = error as ApiNonProblemError;
          expect(err.status).toBe(status);
          expect(err.contentType).toBe(contentType);
          for (const key of NOT_A_PROBLEM_KEYS) expect(Object.hasOwn(err, key)).toBe(false);
        },
      ),
      { numRuns: 100 },
    );
  });
});
