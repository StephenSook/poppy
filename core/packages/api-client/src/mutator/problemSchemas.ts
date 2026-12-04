// Lists the generated problem schemas. These are Orval exports, not hand-written schemas.
// The list is derived from src/generated/zod.ts: every export whose name ends in a 4xx or 5xx
// status followed by "Response". A new route or status shows up here when the client is regenerated.
import * as generated from '../generated/zod.ts';

type Digit = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9';
type ProblemKey = Extract<keyof typeof generated, `${string}${'4' | '5'}${Digit}${Digit}Response`>;
type ProblemSchema = (typeof generated)[ProblemKey];

/** An exported schema name for an error response: starts upper case, ends in 4xx or 5xx then Response. */
export const PROBLEM_SCHEMA_NAME = /^[A-Z][A-Za-z0-9]*[45]\d{2}Response$/;

export const PROBLEM_SCHEMAS: readonly ProblemSchema[] = Object.entries(generated)
  .filter(([name]) => PROBLEM_SCHEMA_NAME.test(name))
  .map(([, schema]) => schema as ProblemSchema);

/** The same names as PROBLEM_SCHEMAS, in the same order. */
export const PROBLEM_SCHEMA_NAMES: readonly string[] = Object.keys(generated).filter((name) =>
  PROBLEM_SCHEMA_NAME.test(name),
);

export type ParsedProblem = ReturnType<ProblemSchema['parse']>;
