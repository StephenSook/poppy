/** Local server: PORT (default 8787) and DATABASE_URL from the environment. */
import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { depsFromEnv } from './config.ts';

const port = Number(process.env['PORT'] ?? '8787');
const app = createApp(depsFromEnv());
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`poppy api listening on http://localhost:${info.port}`);
});
