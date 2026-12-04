import { Button, textTokenPairClass } from '@poppy/ui';
import { Link } from '@tanstack/react-router';
import type { ArenaConfig } from '../arenaConfig.ts';
import { ErrorPanel } from '../components/ErrorPanel.tsx';
import { useArenas } from '../hooks/useArenas.ts';
import { useHeadingFocus } from '../hooks/useHeadingFocus.ts';
import { arenaMatchesConfig } from '../lib/arenaFilter.ts';

export const HOME_TEST_IDS = {
  screen: 'home-screen',
  list: 'home-arena-list',
  item: 'home-arena',
  seeded: 'home-arena-seeded',
  join: 'home-arena-join',
  empty: 'home-empty',
  inviteLink: 'home-invite-link',
  verdictsLink: 'home-verdicts-link',
} as const;

export const HOME_EMPTY_TEXT = 'No round is open right now.';
export const HOME_LIGHTS_OUT = 'Lights out';

const secondary = textTokenPairClass('HomeScreen', 'ink-2', 'paper');
const body = textTokenPairClass('HomeScreen', 'ink', 'paper');
const focusClass = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-poppy';

/** Everything the voter needs to start: the arenas with an open round, an invite link and results. */
export function HomeScreen({ config }: { readonly config: ArenaConfig }) {
  const headingRef = useHeadingFocus();
  const query = useArenas();
  const arenas = query.data?.arenas ?? null;
  const visible = arenas === null ? null : arenas.filter((item) => arenaMatchesConfig(item, config));

  return (
    <section data-testid={HOME_TEST_IDS.screen} className={`flex flex-col gap-6 ${body.className}`}>
      <header className="flex flex-col gap-2">
        <h1 ref={headingRef} tabIndex={-1} className="heading text-h2">
          {config.heading}
        </h1>
        <p role="status" className={`text-body ${secondary.text}`}>
          {config.statusLine}
        </p>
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
        <div data-testid={HOME_TEST_IDS.empty} className="flex flex-col gap-1">
          <p className="label">{HOME_LIGHTS_OUT}</p>
          <p className="text-body">{HOME_EMPTY_TEXT}</p>
        </div>
      ) : (
        <ul data-testid={HOME_TEST_IDS.list} className="flex flex-col border-t border-hairline">
          {visible.map((item) => (
            <li
              key={item.arenaId}
              data-testid={HOME_TEST_IDS.item}
              className="flex flex-wrap items-start justify-between gap-4 border-b border-hairline py-4"
            >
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
        <Button asChild>
          <Link to="/join" data-testid={HOME_TEST_IDS.inviteLink}>
            Have an invite code?
          </Link>
        </Button>
        <Link
          to="/verdicts"
          data-testid={HOME_TEST_IDS.verdictsLink}
          className={`text-small underline ${focusClass}`}
        >
          Results
        </Link>
      </nav>
    </section>
  );
}
