import {
  getGetV1RoundsRoundIdPracticeNextPairQueryKey,
  postV1RoundsRoundIdPracticeBallots,
  useGetV1RoundsRoundIdPracticeNextPair,
} from '@poppy/api-client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { unwrap } from '../lib/unwrap.ts';
import { getJudgeSessionToken, judgeAuthHeader, sessionKeyTag } from '../session.ts';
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
    { headers: judgeAuthHeader() },
  );
}

/**
 * The next-pair query key: the generated key for the round plus a tag of the judge session, so
 * two sessions in one tab never share a cached pair. The tag never holds the token itself.
 */
export function practiceNextPairQueryKey(roundId: string, judgeToken: string | null) {
  return [...getGetV1RoundsRoundIdPracticeNextPairQueryKey(roundId), { session: sessionKeyTag(judgeToken) }] as const;
}

/**
 * Records one practice ballot. A recorded ballot marks every cached next pair for the round
 * stale without refetching, so the answered pair is never served from the cache again.
 */
export function usePracticeBallot() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ['practiceBallot'],
    mutationFn: async (vars: { roundId: string; ballot: BallotInput }) =>
      unwrap(await submitPracticeBallotRequest(vars.roundId, vars.ballot)),
    onSuccess: async (response, vars) => {
      if (!response.recorded) return;
      await queryClient.invalidateQueries({
        queryKey: getGetV1RoundsRoundIdPracticeNextPairQueryKey(vars.roundId),
        refetchType: 'none',
      });
    },
  });
}

/**
 * GET /v1/rounds/{roundId}/practice/next-pair with the judge session token. Always fetched fresh
 * on mount; never refetched on focus.
 */
export function usePracticeNextPair(roundId: string) {
  const judgeToken = getJudgeSessionToken();
  return useGetV1RoundsRoundIdPracticeNextPair(roundId, {
    request: { headers: judgeAuthHeader() },
    query: {
      queryKey: practiceNextPairQueryKey(roundId, judgeToken),
      select: unwrap,
      staleTime: 0,
      refetchOnMount: 'always',
      refetchOnWindowFocus: false,
    },
  });
}
