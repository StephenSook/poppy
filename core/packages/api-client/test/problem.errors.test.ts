import { PROBLEMS, PROBLEM_NAMES, problemSchema, type ProblemName } from '@poppy/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiConfigError,
  ApiNonProblemError,
  ApiProblemError,
  configureApiClient,
  poppyFetch,
} from '../src/index.ts';

let fetchStub: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchStub = vi.fn();
  vi.stubGlobal('fetch', fetchStub);
  configureApiClient('https://example.test/api');
});

afterEach(() => {
  vi.unstubAllGlobals();
  try {
    configureApiClient('');
  } catch {
    // leaves the client unconfigured
  }
});

/** Builds a body for one contract problem and parses it with the contract's own Zod schema. */
function fixture<N extends ProblemName>(name: N, extra: Record<string, unknown> = {}) {
  const entry = PROBLEMS[name];
  return problemSchema(name).parse({
    type: entry.type,
    title: entry.title,
    status: entry.status,
    detail: 'The server explained what went wrong.',
    instance: 'urn:request:req-1',
    requestId: 'req-1',
    ...extra,
  });
}

async function failWith(response: Response): Promise<unknown> {
  fetchStub.mockResolvedValueOnce(response);
  try {
    await poppyFetch('/v1/anything');
  } catch (error) {
    return error;
  }
  throw new Error('poppyFetch resolved but an error was expected');
}

const PROBLEM_KEYS = ['type', 'title', 'detail', 'instance', 'requestId'] as const;

function expectBareNonProblem(error: unknown, status: number, contentType: string | null): void {
  expect(error).toBeInstanceOf(ApiNonProblemError);
  const err = error as ApiNonProblemError;
  expect(err.status).toBe(status);
  expect(err.contentType).toBe(contentType);
  for (const key of PROBLEM_KEYS) expect(Object.hasOwn(err, key)).toBe(false);
  expect(Object.hasOwn(err, 'problem')).toBe(false);
}

function problemResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/problem+json' },
  });
}

describe('poppyFetch error mapping', () => {
  it('maps a 422 validation-error to ApiProblemError and keeps errors', async () => {
    const body = fixture('validation-error', { errors: [{ detail: 'must be set', pointer: '/choice' }] });
    const error = await failWith(problemResponse(body, 422));
    expect(error).toBeInstanceOf(ApiProblemError);
    const err = error as ApiProblemError;
    expect(err.status).toBe(422);
    expect(err.problem).toEqual(body);
    expect(err.problem).toHaveProperty('errors', [{ detail: 'must be set', pointer: '/choice' }]);
  });

  it('maps a 429 rate-limited to ApiProblemError and keeps retryAfterSeconds', async () => {
    const body = fixture('rate-limited', { retryAfterSeconds: 7 });
    const error = await failWith(problemResponse(body, 429));
    expect(error).toBeInstanceOf(ApiProblemError);
    expect((error as ApiProblemError).problem).toHaveProperty('retryAfterSeconds', 7);
  });

  it('maps an unknown problem type to ApiNonProblemError', async () => {
    const body = { ...fixture('not-found'), type: '/v1/problems/made-up' };
    expectBareNonProblem(await failWith(problemResponse(body, 404)), 404, 'application/problem+json');
  });

  it('maps an HTML 502 to ApiNonProblemError with status, text/html and nothing else', async () => {
    const html = new Response('<html><body>Bad gateway</body></html>', {
      status: 502,
      headers: { 'content-type': 'text/html' },
    });
    expectBareNonProblem(await failWith(html), 502, 'text/html');
  });

  it('maps an empty 503 to ApiNonProblemError with a null content type', async () => {
    expectBareNonProblem(await failWith(new Response(null, { status: 503 })), 503, null);
  });

  it('maps JSON {} on a 500 to ApiNonProblemError', async () => {
    const response = new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } });
    expectBareNonProblem(await failWith(response), 500, 'application/json');
  });

  it('maps rate-limited with retryAfterSeconds -1 to ApiNonProblemError', async () => {
    const raw = {
      type: PROBLEMS['rate-limited'].type,
      title: PROBLEMS['rate-limited'].title,
      status: 429,
      detail: 'Slow down.',
      instance: 'urn:request:req-1',
      requestId: 'req-1',
      retryAfterSeconds: -1,
    };
    // The contract itself refuses this body, so it is not a valid problem.
    expect(problemSchema('rate-limited').safeParse(raw).success).toBe(false);
    expectBareNonProblem(await failWith(problemResponse(raw, 429)), 429, 'application/problem+json');
  });

  it('throws ApiConfigError before fetch when unconfigured, and nothing else escapes', async () => {
    try {
      configureApiClient('');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiConfigError);
    }
    fetchStub.mockClear();
    await expect(poppyFetch('/v1/anything')).rejects.toBeInstanceOf(ApiConfigError);
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it('returns parsed JSON on success', async () => {
    fetchStub.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await expect(poppyFetch('/v1/anything')).resolves.toEqual({ ok: true });
  });
});

describe('every thrown value is one of the three classes', () => {
  it('holds for each case above', async () => {
    const cases: Array<() => Promise<unknown>> = [
      () => failWith(problemResponse(fixture('internal-error'), 500)),
      () => failWith(new Response('<html></html>', { status: 502, headers: { 'content-type': 'text/html' } })),
      () => failWith(new Response(null, { status: 503 })),
    ];
    for (const run of cases) {
      const error = await run();
      const known = [ApiProblemError, ApiNonProblemError, ApiConfigError].some((c) => error instanceof c);
      expect(known).toBe(true);
    }
  });
});

// Keeps the contract name list in play so a renamed problem fails here, not silently.
describe('fixture sources', () => {
  it('uses problem names the contract still defines', () => {
    for (const name of ['validation-error', 'rate-limited', 'not-found', 'internal-error'] as const) {
      expect(PROBLEM_NAMES).toContain(name);
    }
  });
});
