import { ApiProblemError, type ApiNonProblemError } from '@poppy/api-client';
import { Button, THEME_TOKENS, textTokenPairClass } from '@poppy/ui';
import {
  CONFLICT_REASON_MESSAGE,
  NEXT_STEP_BY_TYPE,
  NON_PROBLEM_MESSAGE,
  type ClientProblem,
} from '../lib/errorMapping.ts';

export const ERROR_PANEL_TEST_IDS = {
  panel: 'error-panel',
  message: 'error-panel-message',
  title: 'error-panel-title',
  detail: 'error-panel-detail',
  nextStep: 'error-panel-next-step',
  reason: 'error-panel-reason',
  validationErrors: 'error-panel-validation-errors',
  retryAfter: 'error-panel-retry-after',
  requestId: 'error-panel-request-id',
  retry: 'error-panel-retry',
  ghost: 'error-panel-ghost',
} as const;

export interface ErrorPanelProps {
  readonly error: ApiProblemError | ApiNonProblemError;
  /**
   * Called by the retry control. A problem response shows retry only when this is given. A
   * non-problem response always shows retry; without this handler it reloads the page.
   */
  readonly onRetry?: () => void;
}

const panelColors = textTokenPairClass('ErrorPanel', 'ink', 'paper');
const secondaryColors = textTokenPairClass('ErrorPanel', 'ink-2', 'paper');
const captionColors = textTokenPairClass('ErrorPanel', 'ink-3', 'paper');

// A small decorative ghost. Colors come from the @poppy/ui tokens.
const GHOST_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 56">` +
  `<path d="M4 24a20 20 0 0 1 40 0v28l-6.67-5-6.66 5L24 47l-6.67 5-6.66-5L4 52z" ` +
  `fill="${THEME_TOKENS['--color-paper']}" stroke="${THEME_TOKENS['--color-ink-3']}" stroke-width="2.5" stroke-linejoin="round"/>` +
  `<circle cx="17" cy="24" r="3" fill="${THEME_TOKENS['--color-ink-3']}"/>` +
  `<circle cx="31" cy="24" r="3" fill="${THEME_TOKENS['--color-ink-3']}"/>` +
  `</svg>`;
const GHOST_SRC = `data:image/svg+xml,${encodeURIComponent(GHOST_SVG)}`;

function reloadPage(): void {
  window.location.reload();
}

function ProblemDetails({ problem }: { readonly problem: ClientProblem }) {
  return (
    <>
      <h2 data-testid={ERROR_PANEL_TEST_IDS.title} className="heading text-body font-semibold">
        {problem.title}
      </h2>
      <p data-testid={ERROR_PANEL_TEST_IDS.detail} className="text-body">
        {problem.detail}
      </p>
      {problem.type === '/v1/problems/conflict-round-state' ? (
        <p data-testid={ERROR_PANEL_TEST_IDS.reason} className="text-body">
          {CONFLICT_REASON_MESSAGE[problem.reason]}
        </p>
      ) : null}
      {problem.type === '/v1/problems/validation-error' && problem.errors.length > 0 ? (
        <ul data-testid={ERROR_PANEL_TEST_IDS.validationErrors} className="list-disc pl-6 text-small">
          {problem.errors.map((item, index) => (
            <li key={index}>{item.detail}</li>
          ))}
        </ul>
      ) : null}
      {problem.type === '/v1/problems/rate-limited' ? (
        <p data-testid={ERROR_PANEL_TEST_IDS.retryAfter} className="text-body">
          Try again in <span className="font-mono">{problem.retryAfterSeconds}</span> seconds.
        </p>
      ) : null}
      <p data-testid={ERROR_PANEL_TEST_IDS.nextStep} className={`text-body ${secondaryColors.text}`}>
        {NEXT_STEP_BY_TYPE[problem.type]}
      </p>
    </>
  );
}

/**
 * Renders an API error in plain words. The message, next step and retry control sit in their own
 * element; the ghost is a sibling after it, decorative only, so removing it changes nothing else.
 */
export function ErrorPanel({ error, onRetry }: ErrorPanelProps) {
  const problem = error instanceof ApiProblemError ? error.problem : null;
  const retry = problem === null ? (onRetry ?? reloadPage) : onRetry;
  return (
    <section
      role="alert"
      data-testid={ERROR_PANEL_TEST_IDS.panel}
      className={`flex items-start gap-4 border border-hairline p-4 ${panelColors.className}`}
    >
      <div data-testid={ERROR_PANEL_TEST_IDS.message} className="flex min-w-0 flex-1 flex-col gap-2">
        {problem === null ? (
          <p data-testid={ERROR_PANEL_TEST_IDS.detail} className="text-body">
            {NON_PROBLEM_MESSAGE}
          </p>
        ) : (
          <ProblemDetails problem={problem} />
        )}
        {retry === undefined ? null : (
          <div>
            <Button type="button" variant="secondary" data-testid={ERROR_PANEL_TEST_IDS.retry} onClick={retry}>
              Try again
            </Button>
          </div>
        )}
        {problem === null ? null : (
          <p data-testid={ERROR_PANEL_TEST_IDS.requestId} className={`label ${captionColors.text}`}>
            Request id <span className="font-mono">{problem.requestId}</span>
          </p>
        )}
      </div>
      <img
        data-testid={ERROR_PANEL_TEST_IDS.ghost}
        src={GHOST_SRC}
        alt=""
        aria-hidden="true"
        width={40}
        height={48}
        className="shrink-0"
      />
    </section>
  );
}
