import {
  postV1RoundsRoundIdPracticeBallots,
  useGetV1RoundsRoundIdPracticeNextPair,
} from '@poppy/api-client';
import { useMutation } from '@tanstack/react-query';
import { unwrap } from '../lib/unwrap.ts';
import { authHeader } from '../session.ts';
import type { BallotInput } from './useBallot.ts';

/** POST /v1/rounds/{roundId}/practice/ballots. Body is { pairId, ballotToken, choice } only. No Idempotency-Key. */
export function submitPracticeBallotRequest(
  roundId: string,
  ballot: BallotInput,
): ReturnType<typeof postV1RoundsRoundIdPracticeBallots> {
  const { pairId, ballotToken, choice } = ballot;
  return postV1RoundsRoundIdPracticeBallots(
    roundId,
    { pairId, ballotToken, choice },
    { headers: authHeader() },
  );
}

export function usePracticeBallot() {
  return useMutation({
    mutationKey: ['practiceBallot'],
    mutationFn: async (vars: { roundId: string; ballot: BallotInput }) =>
      unwrap(await submitPracticeBallotRequest(vars.roundId, vars.ballot)),
  });
}

/** GET /v1/rounds/{roundId}/practice/next-pair with the session token. */
export function usePracticeNextPair(roundId: string) {
  return useGetV1RoundsRoundIdPracticeNextPair(roundId, {
    request: { headers: authHeader() },
    query: { select: unwrap, staleTime: Infinity, refetchOnWindowFocus: false },
  });
}
