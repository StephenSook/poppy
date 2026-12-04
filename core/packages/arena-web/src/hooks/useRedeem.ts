import { postV1InvitationsRedeem } from '@poppy/api-client';
import { useMutation } from '@tanstack/react-query';

/** POST /v1/invitations/redeem. The body is { invitationCode } only. No auth header. */
export function redeemRequest(invitationCode: string): ReturnType<typeof postV1InvitationsRedeem> {
  return postV1InvitationsRedeem({ invitationCode });
}

export function useRedeem() {
  return useMutation({
    mutationKey: ['redeem'],
    mutationFn: (invitationCode: string) => redeemRequest(invitationCode),
  });
}
