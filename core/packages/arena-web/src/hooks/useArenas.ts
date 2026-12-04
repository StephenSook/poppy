import { useGetV1Arenas } from '@poppy/api-client';
import { unwrap } from '../lib/unwrap.ts';

/** GET /v1/arenas. A public route, so no auth header. Data is the unwrapped success body. */
export function useArenas() {
  return useGetV1Arenas({ query: { select: unwrap } });
}
