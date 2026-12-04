/**
 * One RunnerError subclass per refusal reason. Each has a fixed, distinct, non-zero exit code.
 * Messages never carry a prompt, task body, key or connection string. Callers pass only
 * identifiers, counts and JSON pointers.
 */
export abstract class RunnerError extends Error {
  readonly exitCode: number;

  protected constructor(name: string, exitCode: number, message: string) {
    super(message);
    this.name = name;
    this.exitCode = exitCode;
  }
}

/** Exit code of BatchStillInProgressError: the work is not finished, not failed (EX_TEMPFAIL). */
export const EXIT_STILL_IN_PROGRESS = 75;

export class CliUsageError extends RunnerError {
  constructor(message = 'Invalid command or option. Run with no arguments for usage.') {
    super('CliUsageError', 2, message);
  }
}

export class ManifestPathError extends RunnerError {
  constructor(message = 'A manifest, task, definition, state or output path is inside the repo.') {
    super('ManifestPathError', 10, message);
  }
}

export class ManifestValidationError extends RunnerError {
  constructor(message = 'The manifest or definition has invalid fields.') {
    super('ManifestValidationError', 11, message);
  }
}

export class HarnessMismatchError extends RunnerError {
  constructor(message = 'The computed harness reference differs from the stored one.') {
    super('HarnessMismatchError', 12, message);
  }
}

export class MissingReferenceError extends RunnerError {
  constructor(message = 'A workflow version or task named by the manifest is missing.') {
    super('MissingReferenceError', 13, message);
  }
}

export class CommitmentMismatchError extends RunnerError {
  constructor(message = 'A task text does not match its stored commitment.') {
    super('CommitmentMismatchError', 14, message);
  }
}

export class EnvelopeMismatchError extends RunnerError {
  constructor(message = 'The envelope fields or model do not match the runner contract.') {
    super('EnvelopeMismatchError', 15, message);
  }
}

export class EnvelopeMissingError extends RunnerError {
  constructor(message = 'No envelope matches the manifest.') {
    super('EnvelopeMissingError', 16, message);
  }
}

export class ApiKeyUnavailableError extends RunnerError {
  constructor(message = 'No API key is available.') {
    super('ApiKeyUnavailableError', 17, message);
  }
}

export class DirectModeOverflowError extends RunnerError {
  constructor(message = 'Direct mode accepts at most 2 run requests.') {
    super('DirectModeOverflowError', 18, message);
  }
}

export class BudgetExceededError extends RunnerError {
  constructor(message = 'The reservation would exceed the budget cap.') {
    super('BudgetExceededError', 19, message);
  }
}

export class MissingEnvironmentError extends RunnerError {
  constructor(message = 'RUNNER_ENVIRONMENT is not set.') {
    super('MissingEnvironmentError', 20, message);
  }
}

export class UnpricedResponseError extends RunnerError {
  constructor(message = 'The response cannot be priced from the rate table.') {
    super('UnpricedResponseError', 21, message);
  }
}

export class OutputIntegrityError extends RunnerError {
  constructor(message = 'A stored output does not match its hash.') {
    super('OutputIntegrityError', 22, message);
  }
}

export class OutputDirUnsafeError extends RunnerError {
  constructor(message = 'OUTPUT_DIR must be an absolute path outside the repo.') {
    super('OutputDirUnsafeError', 23, message);
  }
}

export class BatchCreateFailedError extends RunnerError {
  constructor(message = 'A batch create call failed. It is not retried.') {
    super('BatchCreateFailedError', 24, message);
  }
}

export class BatchStillInProgressError extends RunnerError {
  constructor(message = 'A batch has not ended. Reservations stay open.') {
    super('BatchStillInProgressError', EXIT_STILL_IN_PROGRESS, message);
  }
}

export class UnknownBatchStateError extends RunnerError {
  constructor(message = 'A batch create was started with no recorded batch id.') {
    super('UnknownBatchStateError', 26, message);
  }
}

export class StateFileInvalidError extends RunnerError {
  constructor(message = 'The state file is missing, unreadable or invalid.') {
    super('StateFileInvalidError', 27, message);
  }
}

export class StateMismatchError extends RunnerError {
  constructor(message = 'The manifest or envelope hash differs from the state file.') {
    super('StateMismatchError', 28, message);
  }
}

export class DatabaseBusyError extends RunnerError {
  constructor(message = 'The database was busy. Reservations stay open.') {
    super('DatabaseBusyError', 29, message);
  }
}

/**
 * A paid call may have been accepted, but the runner never saw the answer. The state file says
 * "unknown, needs reconciliation", every reservation stays open and nothing is sent again.
 */
export class ReconciliationRequiredError extends RunnerError {
  constructor(message = 'A paid call is unknown and needs reconciliation. Reservations stay open.') {
    super('ReconciliationRequiredError', 31, message);
  }
}

/** Every concrete error class, for tests and for the CLI's exit-code mapping. */
export const RUNNER_ERROR_CLASSES: readonly (new (message?: string) => RunnerError)[] = [
  CliUsageError,
  ManifestPathError,
  ManifestValidationError,
  HarnessMismatchError,
  MissingReferenceError,
  CommitmentMismatchError,
  EnvelopeMismatchError,
  EnvelopeMissingError,
  ApiKeyUnavailableError,
  DirectModeOverflowError,
  BudgetExceededError,
  MissingEnvironmentError,
  UnpricedResponseError,
  OutputIntegrityError,
  OutputDirUnsafeError,
  BatchCreateFailedError,
  BatchStillInProgressError,
  UnknownBatchStateError,
  StateFileInvalidError,
  StateMismatchError,
  DatabaseBusyError,
  ReconciliationRequiredError,
];
