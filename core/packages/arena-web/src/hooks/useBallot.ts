import {
  postV1RoundsRoundIdBallots,
  useGetV1RoundsRoundIdSeatProgress,
  type VoterBallotSubmissionChoice,
} from '@poppy/api-client';
import { useMutation } from '@tanstack/react-query';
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
    mutationFn: (vars: { roundId: string; ballot: BallotInput }) =>
      submitBallotRequest(vars.roundId, vars.ballot),
  });
}

/** GET /v1/rounds/{roundId}/seat/progress with the voter token. */
export function useSeatProgress(roundId: string) {
  return useGetV1RoundsRoundIdSeatProgress(roundId, {
    request: { headers: authHeader() },
  });
}
