import { describe, expect, it } from 'vitest';
import {
  MAX_LOG_LINE_LENGTH,
  UnsafeLogError,
  assertSafeLogText,
  logError,
  logInfo,
} from '../src/logging';

function collector(): { lines: string[]; write(line: string): void } {
  const lines: string[] = [];
  return {
    lines,
    write(line: string): void {
      lines.push(line);
    },
  };
}

describe('log helpers', () => {
  it('writes a plain status line', () => {
    const sink = collector();
    logInfo('step 0 batch ended, 3 requests', sink);
    logError('database was busy', sink);
    expect(sink.lines).toEqual(['step 0 batch ended, 3 requests', 'error: database was busy']);
  });

  it('rejects a key-shaped string', () => {
    const sink = collector();
    expect(() => logInfo('using sk-ant-api03-abcdefghijklmnop', sink)).toThrow(UnsafeLogError);
    expect(() => logError('AKIAABCDEFGHIJKLMNOP', sink)).toThrow(UnsafeLogError);
    expect(sink.lines).toEqual([]);
  });

  it('rejects a database-URL-shaped string', () => {
    const sink = collector();
    expect(() => logInfo('connect postgres://user:pw@host:5432/db', sink)).toThrow(UnsafeLogError);
    expect(() => logInfo('postgresql://host/db', sink)).toThrow(UnsafeLogError);
    expect(sink.lines).toEqual([]);
  });

  it('rejects multi-line and over-long text that may be a body', () => {
    expect(() => assertSafeLogText('line one\nline two')).toThrow(UnsafeLogError);
    expect(() => assertSafeLogText('x'.repeat(MAX_LOG_LINE_LENGTH + 1))).toThrow(UnsafeLogError);
    expect(() => assertSafeLogText('x'.repeat(MAX_LOG_LINE_LENGTH))).not.toThrow();
  });

  it('does not echo the refused text in its error message', () => {
    try {
      assertSafeLogText('sk-ant-api03-abcdefghijklmnop');
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).not.toContain('abcdefghijklmnop');
    }
  });
});
