// Heading-only placeholder. Task 11 replaces the body with list and detail modes.
// No roundId means list mode; a roundId means detail mode.
export function VerdictScreen({ roundId }: { readonly roundId?: string }) {
  return (
    <section {...(roundId === undefined ? {} : { 'data-round-id': roundId })}>
      <h1>{roundId === undefined ? 'Verdicts' : 'Verdict'}</h1>
    </section>
  );
}
