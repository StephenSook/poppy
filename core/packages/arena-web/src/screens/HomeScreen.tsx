import type { ArenaConfig } from '../arenaConfig.ts';

// Heading-only placeholder. Task 5 replaces the body with the real Home screen.
export function HomeScreen({ config }: { readonly config: ArenaConfig }) {
  return (
    <section>
      <h1>{config.heading}</h1>
      <p role="status">{config.statusLine}</p>
    </section>
  );
}
