import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { PROBLEMS, problemDetail, toProblem, type ProblemBody, type ProblemName } from '@poppy/contract';

/**
 * A problem a handler decided on. The error handler turns it into an RFC 9457 body. `reason`
 * picks a fixed detail template; no request data reaches the body.
 */
export class ProblemError extends Error {
  readonly problem: ProblemName;
  readonly reason: string | undefined;
  /** A fixed plain-text detail that replaces the template. Must be a literal, never request data. */
  readonly detail: string | undefined;
  readonly extensions: Readonly<Record<string, unknown>>;
  readonly headers: Readonly<Record<string, string>>;

  constructor(
    problem: ProblemName,
    options: {
      reason?: string;
      detail?: string;
      extensions?: Record<string, unknown>;
      headers?: Record<string, string>;
    } = {},
  ) {
    super(problem);
    this.name = 'ProblemError';
    this.problem = problem;
    this.reason = options.reason;
    this.detail = options.detail;
    this.extensions = options.extensions ?? {};
    this.headers = options.headers ?? {};
  }
}

/** An engine error to map with the contract's toProblem table. */
export class EngineProblem extends Error {
  readonly engineError: unknown;
  readonly routeId: string | undefined;

  constructor(engineError: unknown, routeId?: string) {
    super('engine error');
    this.name = 'EngineProblem';
    this.engineError = engineError;
    this.routeId = routeId;
  }
}

export function problemBody(
  name: ProblemName,
  requestId: string,
  reason?: string,
  extensions: Readonly<Record<string, unknown>> = {},
  detail?: string,
): ProblemBody {
  const entry = PROBLEMS[name];
  return {
    type: entry.type,
    title: entry.title,
    status: entry.status,
    detail: detail ?? problemDetail(name, reason),
    instance: `urn:request:${requestId}`,
    requestId,
    ...extensions,
  };
}

export function sendProblem(c: Context, body: ProblemBody, headers: Readonly<Record<string, string>> = {}): Response {
  return new Response(JSON.stringify(body), {
    status: body.status,
    headers: { 'Content-Type': 'application/problem+json', 'X-Request-Id': body.requestId, ...headers },
  });
}

export function conflict(reason: string, engineCode: 'SeatError' | 'ConflictError' = 'SeatError'): ProblemError {
  return new ProblemError('conflict-round-state', { reason, extensions: { engineCode, reason } });
}

export function notFound(): ProblemError {
  return new ProblemError('not-found');
}

/** Maps any thrown value to a problem body. Unknown errors become internal-error and are logged by code only. */
export function problemFromError(error: unknown, requestId: string): { body: ProblemBody; headers: Record<string, string> } {
  if (error instanceof ProblemError) {
    return {
      body: problemBody(error.problem, requestId, error.reason, error.extensions, error.detail),
      headers: { ...error.headers },
    };
  }
  if (error instanceof EngineProblem) {
    const mapped = toProblem(
      error.engineError,
      error.routeId === undefined ? { requestId } : { requestId, routeId: error.routeId },
    );
    if (mapped.name === 'internal-error') {
      console.error(JSON.stringify({ level: 'error', requestId, engine: mapped.log }));
    }
    return { body: mapped.body, headers: {} };
  }
  if (error instanceof HTTPException && error.status === 400) {
    // Hono raises this for a body that is not valid JSON.
    return {
      body: problemBody('validation-error', requestId, undefined, {
        errors: [{ detail: 'The request body is not valid JSON.', pointer: '#/body' }],
      }),
      headers: {},
    };
  }
  const kind = error instanceof Error ? error.name : typeof error;
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  console.error(JSON.stringify({ level: 'error', requestId, kind, code: typeof code === 'string' ? code : undefined }));
  return { body: problemBody('internal-error', requestId), headers: {} };
}
