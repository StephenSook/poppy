import { Button, textTokenPairClass } from '@poppy/ui';
import { Link } from '@tanstack/react-router';
import type { ArenaConfig } from '../arenaConfig.ts';
import { ErrorPanel } from '../components/ErrorPanel.tsx';
import { GhostMark } from '../components/GhostMark.tsx';
import { useArenas } from '../hooks/useArenas.ts';
import { useHeadingFocus } from '../hooks/useHeadingFocus.ts';
import { useStatus } from '../hooks/useStatus.ts';
import { arenaMatchesConfig } from '../lib/arenaFilter.ts';
import { HEADING_FOCUS_CLASS } from '../lib/focusClass.ts';
import { rowLabel } from '../lib/rowLabel.ts';
import { formatStatusLine } from '../lib/statusLine.ts';

export const HOME_TEST_IDS = {
  screen: 'home-screen',
  list: 'home-arena-list',
  item: 'home-arena',
  seeded: 'home-arena-seeded',
  join: 'home-arena-join',
  empty: 'home-empty',
  inviteLink: 'home-invite-link',
  verdictsLink: 'home-verdicts-link',
  band: 'home-band',
  status: 'home-status',
  index: 'home-arena-index',
  emptyGhost: 'home-empty-ghost',
} as const;

export const HOME_EMPTY_TEXT = 'No round is open right now.';
export const HOME_LIGHTS_OUT = 'Lights out';

const secondary = textTokenPairClass('HomeScreen', 'ink-2', 'paper');
const body = textTokenPairClass('HomeScreen', 'ink', 'paper');

/** Everything the voter needs to start: the arenas with an open round, an invite link and results. */
export function HomeScreen({ config }: { readonly config: ArenaConfig }) {
  const headingRef = useHeadingFocus();
  const query = useArenas();
  const arenas = query.data?.arenas ?? null;
  const visible = arenas === null ? null : arenas.filter((item) => arenaMatchesConfig(item, config));

  const status = useStatus();
  const statusLine = status.data === undefined ? null : formatStatusLine(status.data);

  return (
    <section data-testid={HOME_TEST_IDS.screen} className={`flex flex-col gap-6 ${body.className}`}>
      <div
        data-testid={HOME_TEST_IDS.band}
        className="sticky top-0 z-10 flex flex-wrap items-baseline gap-x-6 gap-y-1 border-b-[3px] border-ink bg-paper py-3"
      >
        <span className="heading text-body font-semibold lowercase">poppy</span>
        {status.isError ? (
          <ErrorPanel
            error={status.error as Parameters<typeof ErrorPanel>[0]['error']}
            onRetry={() => {
              void status.refetch();
            }}
          />
        ) : statusLine === null ? (
          <p role="status" className={`text-body ${secondary.text}`}>
            Loading
          </p>
        ) : (
          <p role="status" data-testid={HOME_TEST_IDS.status} className={`text-body ${secondary.text}`}>
            <span className={status.data?.modelBudget.usedUsd === null ? '' : 'font-mono'}>{statusLine.spendText}</span>
            {' · '}
            <span className={status.data?.runsCompleted.count === null ? '' : 'font-mono'}>{statusLine.runsText}</span>
          </p>
        )}
      </div>

      <header className="flex flex-col gap-2">
        <h1 ref={headingRef} tabIndex={-1} className={`heading text-h2 ${HEADING_FOCUS_CLASS}`}>
          {config.heading}
        </h1>
      </header>

      {query.isError ? (
        <div className="flex flex-col gap-2">
          <p className="label">{HOME_LIGHTS_OUT}</p>
          <ErrorPanel
            error={query.error as Parameters<typeof ErrorPanel>[0]['error']}
            onRetry={() => {
              void query.refetch();
            }}
          />
        </div>
      ) : visible === null ? (
        query.isPending ? (
          <p role="status" className={`text-body ${secondary.text}`}>
            Loading
          </p>
        ) : null
      ) : visible.length === 0 ? (
        <div data-testid={HOME_TEST_IDS.empty} className="flex items-start gap-4">
          <div className="flex flex-col gap-1">
            <p className="label">{HOME_LIGHTS_OUT}</p>
            <p className="text-body">{HOME_EMPTY_TEXT}</p>
          </div>
          <GhostMark testId={HOME_TEST_IDS.emptyGhost} />
        </div>
      ) : (
        <ul data-testid={HOME_TEST_IDS.list} className="flex flex-col border-t-[3px] border-ink">
          {visible.map((item, index) => (
            <li
              key={item.arenaId}
              data-testid={HOME_TEST_IDS.item}
              className="flex flex-wrap items-start gap-4 border-b-[3px] border-ink py-4"
            >
              <span data-testid={HOME_TEST_IDS.index} className="label font-mono">
                {rowLabel(index)}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <h2 className="heading text-body font-semibold">{item.name}</h2>
                <p className={`text-body ${secondary.text}`}>{item.summary}</p>
                {item.seeded ? (
                  <p data-testid={HOME_TEST_IDS.seeded} className="label">
                    seeded
                  </p>
                ) : null}
              </div>
              {item.currentRoundId === null ? null : (
                <Button asChild variant="secondary">
                  <Link to="/join" search={{ round: item.currentRoundId }} data-testid={HOME_TEST_IDS.join}>
                    Join
                  </Link>
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <nav className="flex flex-wrap items-center gap-4">
        <Button asChild variant="primary">
          <Link to="/join" data-testid={HOME_TEST_IDS.inviteLink}>
            Have an invite code?
          </Link>
        </Button>
        <Link
          to="/verdicts"
          data-testid={HOME_TEST_IDS.verdictsLink}
          className={`text-small underline ${HEADING_FOCUS_CLASS}`}
        >
          Results
        </Link>
      </nav>
    </section>
  );
}
