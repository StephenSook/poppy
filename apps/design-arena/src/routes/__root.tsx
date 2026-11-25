import { createRootRoute } from '@tanstack/react-router';
import { arenaConfig } from '../../arena.config.ts';

export function RootComponent() {
  return (
    <div>
      <main>
        <h1>{arenaConfig.heading}</h1>
        <p role="status">{arenaConfig.statusLine}</p>
      </main>
      <footer>
        <span>poppy</span>
      </footer>
    </div>
  );
}

export const Route = createRootRoute({ component: RootComponent });
