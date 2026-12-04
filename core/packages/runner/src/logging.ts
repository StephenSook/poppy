/**
 * Log helpers. They refuse text shaped like a secret, a connection string, or a prompt or task
 * body, so a mistaken call fails loudly instead of leaking. Callers log identifiers, counts and
 * short fixed messages only.
 */

/** Longest single log line. Prompt and task bodies are longer than any status message. */
export const MAX_LOG_LINE_LENGTH = 300;

const KEY_SHAPES: readonly RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{8,}/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/i,
];

const DATABASE_URL_SHAPE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]*@?[^\s]*/i;
const CONNECTION_SCHEMES = /\b(postgres(ql)?|mysql|mongodb(\+srv)?|redis|dsql):\/\//i;

export class UnsafeLogError extends Error {
  constructor(reason: string) {
    super(`Refused to log: ${reason}`);
    this.name = 'UnsafeLogError';
  }
}

/** Throws UnsafeLogError when the text looks like a key, a database URL, or a body. */
export function assertSafeLogText(text: string): void {
  if (KEY_SHAPES.some((shape) => shape.test(text))) {
    throw new UnsafeLogError('key-shaped text');
  }
  if (CONNECTION_SCHEMES.test(text) && DATABASE_URL_SHAPE.test(text)) {
    throw new UnsafeLogError('database-URL-shaped text');
  }
  if (text.includes('\n') || text.length > MAX_LOG_LINE_LENGTH) {
    throw new UnsafeLogError('multi-line or long text that may be a prompt or task body');
  }
}

export interface LogSink {
  write(line: string): void;
}

const stderrSink: LogSink = {
  write(line: string): void {
    process.stderr.write(`${line}\n`);
  },
};

export function logInfo(message: string, sink: LogSink = stderrSink): void {
  assertSafeLogText(message);
  sink.write(message);
}

export function logError(message: string, sink: LogSink = stderrSink): void {
  assertSafeLogText(message);
  sink.write(`error: ${message}`);
}
