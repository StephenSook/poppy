import { describe, expect, it } from 'vitest';
import {
  BatchStillInProgressError,
  EXIT_STILL_IN_PROGRESS,
  RUNNER_ERROR_CLASSES,
  RunnerError,
} from '../src/errors';

describe('RunnerError subclasses', () => {
  const instances = RUNNER_ERROR_CLASSES.map((Cls) => new Cls());

  it('lists one class per row of the design error table', () => {
    expect(RUNNER_ERROR_CLASSES).toHaveLength(22);
  });

  it('gives every class a non-zero exit code', () => {
    for (const error of instances) {
      expect(error).toBeInstanceOf(RunnerError);
      expect(Number.isInteger(error.exitCode)).toBe(true);
      expect(error.exitCode).toBeGreaterThan(0);
    }
  });

  it('gives every class a distinct exit code and a distinct name', () => {
    expect(new Set(instances.map((e) => e.exitCode)).size).toBe(instances.length);
    expect(new Set(instances.map((e) => e.name)).size).toBe(instances.length);
  });

  it('gives BatchStillInProgressError its own code', () => {
    const error = new BatchStillInProgressError();
    expect(error.exitCode).toBe(EXIT_STILL_IN_PROGRESS);
    const others = instances.filter((e) => e.name !== error.name);
    expect(others.every((e) => e.exitCode !== error.exitCode)).toBe(true);
  });
});
