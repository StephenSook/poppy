import {
  postV1RoundsRoundIdBallots,
  useGetV1RoundsRoundIdSeatProgress,
  type VoterBallotSubmissionChoice,
} from '@poppy/api-client';
import { useMutation } from '@tanstack/react-query';
import { unwrap } from '../lib/unwrap.ts';
import { authHeader } from '../session.ts';

export interface BallotInput {
  pairId: string;
  ballotToken: string;
  choice: VoterBallotSubmissionChoice;
}

/** POST /v1/rounds/{roundId}/ballots. Body is { pairId, ballotToken, choice } only. No Idempotency-Key. */
export function submitBallotRequest(
  roundId: string,
  ballot: BallotInput,
): ReturnType<typeof postV1RoundsRoundIdBallots> {
  const { pairId, ballotToken, choice } = ballot;
  return postV1RoundsRoundIdBallots(
    roundId,
    { pairId, ballotToken, choice },
    { headers: authHeader() },
  );
}

export function useBallot() {
  return useMutation({
    mutationKey: ['ballot'],
    mutationFn: async (vars: { roundId: string; ballot: BallotInput }) =>
      unwrap(await submitBallotRequest(vars.roundId, vars.ballot)),
  });
}

/** GET /v1/rounds/{roundId}/seat/progress with the voter token. */
export function useSeatProgress(roundId: string, options: { readonly enabled?: boolean } = {}) {
  return useGetV1RoundsRoundIdSeatProgress(roundId, {
    request: { headers: authHeader() },
    query: { select: unwrap, enabled: options.enabled ?? true },
  });
}
