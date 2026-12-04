import { ApiProblemError, type ApiNonProblemError, type VerdictResponse } from '@poppy/api-client';
import { parseRatingVerdict } from '@poppy/engine/browser';
import { Button, textTokenPairClass } from '@poppy/ui';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { ErrorPanel } from '../components/ErrorPanel.tsx';
import { GhostMark } from '../components/GhostMark.tsx';
import { VerdictBlock } from '../components/VerdictBlock.tsx';
import { VerifyCheck } from '../components/VerifyCheck.tsx';
import { useHeadingFocus } from '../hooks/useHeadingFocus.ts';
import { useVerdict } from '../hooks/useVerdict.ts';
import { useVerdictList } from '../hooks/useVerdictList.ts';
import { isNotCompleteProblem, type ClientProblem } from '../lib/errorMapping.ts';
import { HEADING_FOCUS_CLASS } from '../lib/focusClass.ts';
import { verdictAsOf } from '../lib/verdictAsOf.ts';

export const VERDICT_SCREEN_TEST_IDS = {
  screen: 'verdict-screen',
  list: 'verdict-list',
  item: 'verdict-list-item',
  itemLink: 'verdict-list-link',
  empty: 'verdict-empty',
  loadMore: 'verdict-load-more',
  detail: 'verdict-detail',
  notComplete: 'verdict-not-complete',
  unreadable: 'verdict-unreadable',
  emptyGhost: 'verdict-empty-ghost',
} as const;

export const VERDICT_EMPTY_TEXT = 'No verdicts are out yet.';
export const VERDICT_LIGHTS_OUT = 'Lights out';
export const VERDICT_NOT_COMPLETE_TEXT = 'not enough votes yet';
export const VERDICT_UNREADABLE_TEXT = 'This verdict could not be read.';
export const VERDICT_LOAD_MORE_TEXT = 'Load more';

const secondary = textTokenPairClass('VerdictScreen', 'ink-2', 'paper');
const body = textTokenPairClass('VerdictScreen', 'ink', 'paper');

type ScreenError = ApiProblemError | ApiNonProblemError;

export interface VerdictScreenProps {
  /** No roundId means list mode. A roundId means detail mode. */
  readonly roundId?: string;
  /**
   * Decides whether a 404 means "not complete". It defaults to the real seam. A test can pass its
   * own to cover the branch the seam does not take today.
   */
  readonly isNotComplete?: (problem: ClientProblem) => boolean;
}

/**
 * One page of the list. The first page has no cursor. "Load more" appears exactly when the page's
 * nextCursor is not null, and mounts the next page with that cursor, one request per page.
 */
function VerdictListPage({ cursor, first }: { readonly cursor: string | undefined; readonly first: boolean }) {
  const [more, setMore] = useState(false);
  const query = useVerdictList(cursor === undefined ? undefined : { cursor });

  if (query.isError) {
    return (
      <div className="flex flex-col gap-2">
        <p className="label">{VERDICT_LIGHTS_OUT}</p>
        <ErrorPanel
          error={query.error as ScreenError}
          onRetry={() => {
            void query.refetch();
          }}
        />
      </div>
    );
  }
  if (query.data === undefined) {
    return (
      <p role="status" className={`text-body ${secondary.text}`}>
        Loading
      </p>
    );
  }

  const { items, nextCursor } = query.data;
  return (
    <>
      {first && items.length === 0 && nextCursor === null ? (
        <div data-testid={VERDICT_SCREEN_TEST_IDS.empty} className="flex items-start gap-4">
          <div className="flex flex-col gap-1">
            <p className="label">{VERDICT_LIGHTS_OUT}</p>
            <p className="text-body">{VERDICT_EMPTY_TEXT}</p>
          </div>
          <GhostMark testId={VERDICT_SCREEN_TEST_IDS.emptyGhost} />
        </div>
      ) : (
        <ul data-testid={VERDICT_SCREEN_TEST_IDS.list} className="flex flex-col">
          {items.map((item) => (
            <li
              key={`${item.arenaId}/${item.roundId}`}
              data-testid={VERDICT_SCREEN_TEST_IDS.item}
              className="flex flex-wrap items-center justify-between gap-4 border-b border-hairline py-3"
            >
              <span className="font-mono text-small">{`${item.arenaId} / ${item.roundId}`}</span>
              <Link
                to="/verdicts/$roundId"
                params={{ roundId: item.roundId }}
                data-testid={VERDICT_SCREEN_TEST_IDS.itemLink}
                className={`text-small underline ${HEADING_FOCUS_CLASS}`}
              >
                View verdict
              </Link>
            </li>
          ))}
        </ul>
      )}
      {nextCursor === null ? null : more ? (
        <VerdictListPage cursor={nextCursor} first={false} />
      ) : (
        <div>
          <Button
            type="button"
            variant="secondary"
            data-testid={VERDICT_SCREEN_TEST_IDS.loadMore}
            onClick={() => {
              setMore(true);
            }}
          >
            {VERDICT_LOAD_MORE_TEXT}
          </Button>
        </div>
      )}
    </>
  );
}

function VerdictDetail({
  roundId,
  isNotComplete,
}: {
  readonly roundId: string;
  readonly isNotComplete: (problem: ClientProblem) => boolean;
}) {
  const query = useVerdict(roundId);

  if (query.isError) {
    const error = query.error as ScreenError;
    if (error instanceof ApiProblemError && error.status === 404 && isNotComplete(error.problem)) {
      return (
        <p data-testid={VERDICT_SCREEN_TEST_IDS.notComplete} role="status" className="text-body">
          {VERDICT_NOT_COMPLETE_TEXT}
        </p>
      );
    }
    return (
      <div className="flex flex-col gap-2">
        <p className="label">{VERDICT_LIGHTS_OUT}</p>
        <ErrorPanel
          error={error}
          onRetry={() => {
            void query.refetch();
          }}
        />
      </div>
    );
  }
  if (query.data === undefined) {
    return (
      <p role="status" className={`text-body ${secondary.text}`}>
        Loading
      </p>
    );
  }

  const response: VerdictResponse = query.data;
  const parsed = parseRatingVerdict(new TextEncoder().encode(response.ratingVerdictText));
  if (!parsed.ok) {
    return (
      <p data-testid={VERDICT_SCREEN_TEST_IDS.unreadable} role="status" className="text-body">
        {VERDICT_UNREADABLE_TEXT}
      </p>
    );
  }
  const verdict = parsed.value;
  const asOf = verdictAsOf(response);
  return (
    <div data-testid={VERDICT_SCREEN_TEST_IDS.detail} className="flex flex-col gap-4">
      <p className={`font-mono text-small ${secondary.text}`}>{`${response.arenaId} / ${response.roundId}`}</p>
      {verdict.workflows.map((entry) => (
        <VerdictBlock key={entry.workflowId} entry={entry} plan={verdict.plan} asOf={asOf} />
      ))}
      <VerifyCheck response={response} />
    </div>
  );
}

/** Results: a list of rounds with a verdict, and the verdict for one round. */
export function VerdictScreen({ roundId, isNotComplete = isNotCompleteProblem }: VerdictScreenProps) {
  // Focus the heading on mount and when the screen switches between the list and one verdict.
  const headingRef = useHeadingFocus(roundId ?? '');
  return (
    <section
      data-testid={VERDICT_SCREEN_TEST_IDS.screen}
      {...(roundId === undefined ? {} : { 'data-round-id': roundId })}
      className={`flex flex-col gap-6 ${body.className}`}
    >
      <h1 ref={headingRef} tabIndex={-1} className={`heading text-h2 ${HEADING_FOCUS_CLASS}`}>
        {roundId === undefined ? 'Verdicts' : 'Verdict'}
      </h1>
      {roundId === undefined ? (
        <VerdictListPage cursor={undefined} first />
      ) : (
        <VerdictDetail roundId={roundId} isNotComplete={isNotComplete} />
      )}
    </section>
  );
}
