import { useGetV1RoundsRoundIdVerdict } from '@poppy/api-client';

/** GET /v1/rounds/{roundId}/verdict. A public route, so no auth header. */
export function useVerdict(roundId: string): ReturnType<typeof useGetV1RoundsRoundIdVerdict> {
  return useGetV1RoundsRoundIdVerdict(roundId);
}
