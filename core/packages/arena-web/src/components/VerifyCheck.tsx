import type { VerdictResponse } from '@poppy/api-client';
import { Button, textTokenPairClass } from '@poppy/ui';
import { useState } from 'react';
import { verifyVerdict, type VerifyOutcome } from '../lib/verifyVerdict.ts';

export const VERIFY_TEST_IDS = {
  button: 'verify-button',
  result: 'verify-result',
  position: 'verify-position',
  recomputedByte: 'verify-recomputed-byte',
  storedByte: 'verify-stored-byte',
} as const;

export const VERIFY_BUTTON_TEXT = 'Verify';
export const VERIFY_SAME_TEXT = 'same bytes';
export const VERIFY_DIFFERENT_TEXT = 'different';
export const VERIFY_FAILED_TEXT =
  'Verify could not run on this verdict. Nothing was compared, so this is not a match.';
/** Shown where one side has no byte at the first differing position. */
export const VERIFY_NO_BYTE_TEXT = 'none (ended)';

const secondary = textTokenPairClass('VerifyCheck', 'ink-2', 'paper');

function byteText(value: number | null): string {
  return value === null ? VERIFY_NO_BYTE_TEXT : String(value);
}

function Outcome({ outcome }: { readonly outcome: VerifyOutcome }) {
  if (outcome.kind === 'same') {
    return <p className="font-mono text-body">{VERIFY_SAME_TEXT}</p>;
  }
  if (outcome.kind === 'failed') {
    return <p className="text-body">{VERIFY_FAILED_TEXT}</p>;
  }
  const { position, a, b } = outcome.diff;
  return (
    <div className="flex flex-col gap-1">
      <p className="font-mono text-body">{VERIFY_DIFFERENT_TEXT}</p>
      <p className={`font-mono text-small ${secondary.text}`}>
        First difference at byte{' '}
        <span data-testid={VERIFY_TEST_IDS.position}>{String(position)}</span>
        {': recomputed '}
        <span data-testid={VERIFY_TEST_IDS.recomputedByte}>{byteText(a)}</span>
        {', stored '}
        <span data-testid={VERIFY_TEST_IDS.storedByte}>{byteText(b)}</span>
      </p>
    </div>
  );
}

/**
 * Recomputes the verdict in the browser from the response's recompute data and compares it byte
 * for byte with the stored text. The result is announced in a polite live region.
 */
export function VerifyCheck({ response }: { readonly response: VerdictResponse }) {
  const [outcome, setOutcome] = useState<VerifyOutcome | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button
          type="button"
          variant="secondary"
          data-testid={VERIFY_TEST_IDS.button}
          onClick={() => {
            setOutcome(verifyVerdict(response));
          }}
        >
          {VERIFY_BUTTON_TEXT}
        </Button>
      </div>
      <div aria-live="polite" data-testid={VERIFY_TEST_IDS.result}>
        {outcome === null ? null : <Outcome outcome={outcome} />}
      </div>
    </div>
  );
}
