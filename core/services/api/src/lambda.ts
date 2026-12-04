/** AWS Lambda entry, behind an API Gateway HTTP API. The pool is created once per container. */
import { handle } from 'hono/aws-lambda';
import { createApp } from './app.ts';
import { depsFromEnv } from './config.ts';
import { resolveDatabaseUrl } from './secrets.ts';

// The database URL is read from Secrets Manager once at cold start and kept only in memory.
const environment = await resolveDatabaseUrl(process.env);

export const handler = handle(createApp(depsFromEnv(environment)));
