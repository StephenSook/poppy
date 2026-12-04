import type { ReactNode } from 'react';
import type { OutputKind } from '../arenaConfig.ts';
import { PANE_GRID_CLASS, PANE_GROUP_CLASS, PANE_LAYOUT_CSS } from '../lib/layout.ts';

/**
 * The sandbox value for html outputs. The empty string turns every restriction on: no scripts, no
 * same-origin access, no popups, no forms. It takes no input, so no output string can change it.
 */
export function buildSandboxAttr(): string {
  return '';
}

export interface OutputPaneProps {
  readonly kind: OutputKind;
  /** The output text: a full html document for `html`, plain text for `text`. */
  readonly output: string;
  /** One of the ids listed in the Testid_Contract, for example `vote-option-a`. */
  readonly testId: 'vote-option-a' | 'vote-option-b' | 'practice-option-a' | 'practice-option-b';
  /** Visible text label such as "Left". A position only, never identity. It is the side cue, so a side is never shown by color alone. */
  readonly label: string;
}

/**
 * One output. It takes no identity of any kind: only the output, its kind, a test id and the
 * caller's label.
 */
export function OutputPane({ kind, output, testId, label }: OutputPaneProps) {
  return (
    <figure className="m-0 flex min-w-0 max-w-full flex-col gap-2 border-2 border-hairline bg-paper">
      <figcaption className="label border-b border-hairline px-3 py-2 text-ink">{label}</figcaption>
      {kind === 'html' ? (
        <iframe
          data-testid={testId}
          title={`${label} output`}
          srcDoc={output}
          sandbox={buildSandboxAttr()}
          referrerPolicy="no-referrer"
          className="h-96 w-full border-0 bg-paper desktop:h-[70vh] desktop:min-h-[70vh]"
        />
      ) : (
        <pre
          data-testid={testId}
          className="m-0 max-h-96 overflow-auto whitespace-pre-wrap desktop:max-h-[70vh] break-words px-3 pb-3 font-sans text-body text-ink"
        >
          {output}
        </pre>
      )}
    </figure>
  );
}

/** Holds the two panes: stacked below the desktop breakpoint, side by side from it. */
export function OutputPaneGroup({ children }: { readonly children: ReactNode }) {
  return (
    <div className={PANE_GROUP_CLASS}>
      <style>{PANE_LAYOUT_CSS}</style>
      <div className={PANE_GRID_CLASS}>{children}</div>
    </div>
  );
}
