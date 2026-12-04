// Heading-only placeholder. Task 10 replaces the body with the real Seat done screen.
export function SeatDoneScreen({ roundId }: { readonly roundId: string }) {
  return (
    <section data-round-id={roundId}>
      <h1>Seat done</h1>
    </section>
  );
}
