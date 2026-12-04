import { postV1RoundsRoundIdSeat, useGetV1RoundsRoundIdSeatNextPair } from '@poppy/api-client';
import { useMutation } from '@tanstack/react-query';
import { IDEMPOTENCY_KEY_HEADER } from '../lib/idempotency.ts';
import { authHeader } from '../session.ts';

/** POST /v1/rounds/{roundId}/seat with the voter token and an Idempotency-Key. */
export function claimSeatRequest(
  roundId: string,
  idempotencyKey: string,
): ReturnType<typeof postV1RoundsRoundIdSeat> {
  return postV1RoundsRoundIdSeat(
    roundId,
    {},
    { headers: { ...authHeader(), [IDEMPOTENCY_KEY_HEADER]: idempotencyKey } },
  );
}

export function useSeat() {
  return useMutation({
    mutationKey: ['claimSeat'],
    mutationFn: (vars: { roundId: string; idempotencyKey: string }) =>
      claimSeatRequest(vars.roundId, vars.idempotencyKey),
  });
}

/** GET /v1/rounds/{roundId}/seat/next-pair with the voter token. */
export function useNextPair(roundId: string) {
  return useGetV1RoundsRoundIdSeatNextPair(roundId, {
    request: { headers: authHeader() },
  });
}
