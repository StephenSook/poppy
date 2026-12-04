import { useGetV1RoundsRoundIdVerdict } from '@poppy/api-client';
import { unwrap } from '../lib/unwrap.ts';

/** GET /v1/rounds/{roundId}/verdict. A public route, so no auth header. Data is the unwrapped body. */
export function useVerdict(roundId: string) {
  return useGetV1RoundsRoundIdVerdict(roundId, { query: { select: unwrap } });
}
