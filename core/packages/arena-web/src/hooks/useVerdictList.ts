import { useGetV1Verdicts, type GetV1VerdictsParams } from '@poppy/api-client';

/** GET /v1/verdicts, with an optional cursor. A public route, so no auth header. */
export function useVerdictList(params?: GetV1VerdictsParams): ReturnType<typeof useGetV1Verdicts> {
  return useGetV1Verdicts(params);
}
