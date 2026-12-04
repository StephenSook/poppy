import { useGetV1Verdicts, type GetV1VerdictsParams } from '@poppy/api-client';
import { unwrap } from '../lib/unwrap.ts';

/** GET /v1/verdicts, with an optional cursor. A public route, so no auth header. Data is the unwrapped body. */
export function useVerdictList(params?: GetV1VerdictsParams) {
  return useGetV1Verdicts(params, { query: { select: unwrap } });
}
