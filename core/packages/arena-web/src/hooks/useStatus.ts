import { useGetV1Status } from '@poppy/api-client';
import { unwrap } from '../lib/unwrap.ts';

/** GET /v1/status. A public route, so no auth header. Data is the unwrapped success body. */
export function useStatus() {
  return useGetV1Status({ query: { select: unwrap } });
}
