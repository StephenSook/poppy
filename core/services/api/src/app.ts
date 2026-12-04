/**
 * The HTTP API. Routes come only from @poppy/contract. The pipeline order follows the
 * api-contract design: request id and receive time, authentication (voter routes), strict
 * validation, handler, blinded-class guard, problem mapping.
 */
import { randomUUID } from 'node:crypto';
import { OpenAPIHono, type Hook } from '@hono/zod-openapi';
import type { Deps } from './deps.ts';
import type { AppEnv } from './env.ts';
import { problemBody, problemFromError, sendProblem } from './problem.ts';
import { registerPublicRoutes } from './routes/public.ts';
import { registerPracticeRoutes } from './routes/practice.ts';
import { registerVoterRoutes } from './routes/voter.ts';

const TARGET_POINTER: Readonly<Record<string, string>> = {
  json: '/body',
  form: '/body',
  query: '/query',
  param: '/params',
  header: '/headers',
  cookie: '/cookies',
};

/** RFC 6901 escaping of one pointer segment. */
function segment(part: PropertyKey): string {
  const text = String(part);
  if (text === 'idempotency-key') {
    return 'Idempotency-Key';
  }
  return text.replace(/~/g, '~0').replace(/\//g, '~1');
}

interface IssueLike {
  readonly path: readonly PropertyKey[];
}

/** Strict validation: any refused request part is a 422 validation-error with one pointer per issue. */
export const validationHook: Hook<unknown, AppEnv, string, unknown> = (result, c) => {
  if (result.success) {
    return undefined;
  }
  const target = (result as { target?: string }).target ?? 'json';
  const base = TARGET_POINTER[target] ?? '';
  const issues = (result.error as { issues?: readonly IssueLike[] }).issues ?? [];
  const errors = (issues.length > 0 ? issues : [{ path: [] }]).slice(0, 50).map((issue) => ({
    detail: 'The value is not valid.',
    pointer: `#${base}${issue.path.map((part) => `/${segment(part)}`).join('')}`,
  }));
  return sendProblem(c, problemBody('validation-error', c.get('requestId'), undefined, { errors }));
};

export function createApp(deps: Deps): OpenAPIHono<AppEnv> {
  const app = new OpenAPIHono<AppEnv>({ defaultHook: validationHook });

  app.use('*', async (c, next) => {
    c.set('requestId', randomUUID());
    c.set('now', deps.clock());
    await next();
    c.res.headers.set('X-Request-Id', c.get('requestId'));
  });

  app.onError((error, c) => {
    const { body, headers } = problemFromError(error, c.get('requestId'));
    return sendProblem(c, body, headers);
  });

  app.notFound((c) => sendProblem(c, problemBody('not-found', c.get('requestId'))));

  registerPublicRoutes(app, deps);
  registerVoterRoutes(app, deps);
  registerPracticeRoutes(app, deps);
  return app;
}
