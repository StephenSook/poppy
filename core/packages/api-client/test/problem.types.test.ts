import { describe, expectTypeOf, it } from 'vitest';
import type { ApiConfigError, ApiNonProblemError, ApiProblemError, ErrorType } from '../src/index.ts';

type Problem = ApiProblemError['problem'];

describe('ApiProblemError problem members', () => {
  it('has the six base members with the contract types', () => {
    expectTypeOf<Problem['type']>().toExtend<string>();
    expectTypeOf<'/v1/problems/validation-error'>().toExtend<Problem['type']>();
    expectTypeOf<Problem['title']>().toBeString();
    expectTypeOf<Problem['status']>().toExtend<number>();
    expectTypeOf<422>().toExtend<Problem['status']>();
    expectTypeOf<Problem['detail']>().toBeString();
    expectTypeOf<Problem['instance']>().toBeString();
    expectTypeOf<Problem['requestId']>().toBeString();
  });

  it('carries the HTTP status on the error itself', () => {
    expectTypeOf<ApiProblemError['status']>().toBeNumber();
  });
});

describe('ApiNonProblemError', () => {
  it('carries only status and contentType', () => {
    expectTypeOf<ApiNonProblemError['status']>().toBeNumber();
    expectTypeOf<ApiNonProblemError['contentType']>().toEqualTypeOf<string | null>();
    expectTypeOf<ApiNonProblemError>().not.toHaveProperty('problem');
    expectTypeOf<ApiNonProblemError>().not.toHaveProperty('requestId');
  });
});

describe('ErrorType', () => {
  it('is the union of the three classes', () => {
    expectTypeOf<ErrorType>().toEqualTypeOf<ApiProblemError | ApiNonProblemError | ApiConfigError>();
    expectTypeOf<ErrorType<{ a: 1 }>>().toEqualTypeOf<ApiProblemError | ApiNonProblemError | ApiConfigError>();
  });

  it('is a runtime no-op so the file always counts as a test', () => {
    // The assertions above are checked by `tsc --noEmit`; this keeps vitest from reporting no tests.
    expectTypeOf<ErrorType>().not.toBeAny();
  });
});
