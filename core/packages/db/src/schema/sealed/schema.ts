import { pgSchema } from 'drizzle-orm/pg-core';

/** The sealed PostgreSQL schema. Only poppy_round_operation and poppy_verdict have USAGE on it. */
export const sealedSchema = pgSchema('sealed');
