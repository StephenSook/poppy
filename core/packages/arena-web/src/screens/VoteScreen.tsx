// Heading-only placeholder. Task 9 replaces the body with the real Vote screen.
export function VoteScreen({ roundId }: { readonly roundId: string }) {
  return (
    <section data-round-id={roundId}>
      <h1>Vote</h1>
    </section>
  );
}
