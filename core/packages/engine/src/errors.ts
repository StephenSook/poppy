export const ENGINE_ERROR_CODES = [
  'PlanError',
  'ValidationError',
  'SeatError',
  'ConflictError',
  'ExclusionError',
  'VerdictGateError',
  'HeldOutError',
  'RatingInputError',
  'SeedCommitmentError',
] as const;

export type EngineErrorCode = (typeof ENGINE_ERROR_CODES)[number];

/** Every expected failure is a value with a code, a message and the values involved. */
export interface EngineError {
  code: EngineErrorCode;
  message: string;
  details: Readonly<Record<string, unknown>>;
}

export function engineError(
  code: EngineErrorCode,
  message: string,
  details: Readonly<Record<string, unknown>> = {},
): EngineError {
  return { code, message, details };
}
