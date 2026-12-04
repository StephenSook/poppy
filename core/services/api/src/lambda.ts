/** AWS Lambda entry, behind an API Gateway HTTP API. The pool is created once per container. */
import { handle } from 'hono/aws-lambda';
import { createApp } from './app.ts';
import { depsFromEnv } from './config.ts';

export const handler = handle(createApp(depsFromEnv()));
