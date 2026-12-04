import { ApiProblemError } from '@poppy/api-client';
import { QueryClient } from '@tanstack/react-query';

/** Most retries for a failure that may be temporary (a network error or a 5xx answer). */
const MAX_TRANSIENT_RETRIES = 2;

/** True when the failure is a client error (status below 500) that a retry cannot change. */
function isClientError(error: unknown): boolean {
  return error instanceof ApiProblemError && error.status < 500;
}

/** Query retry rule: never retry a client error, retry anything else at most twice. */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (isClientError(error)) return false;
  return failureCount < MAX_TRANSIENT_RETRIES;
}

/** The query client both arena apps use. Mutations are never retried. */
export function createArenaQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: shouldRetryQuery },
      mutations: { retry: false },
    },
  });
}
