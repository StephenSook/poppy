import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import {
  API_KEY_ENV_VAR,
  API_KEY_SSM_PARAMETER,
  createSsmReader,
  credentialSourceLabel,
  resolveApiCredential,
  type EnvReader,
  type SsmReader,
} from '../../src/db/secrets';
import { ApiKeyUnavailableError } from '../../src/errors';

// Obviously fake sentinel values. They are never real credentials.
const ENV_SENTINEL = 'sentinel-env-value-0000';
const SSM_SENTINEL = 'sentinel-ssm-value-1111';

function envReader(values: Record<string, string>): { read: EnvReader; names: string[] } {
  const names: string[] = [];
  return {
    names,
    read: (name) => {
      names.push(name);
      return values[name];
    },
  };
}

function ssmReader(result: () => Promise<string | undefined>): { read: SsmReader; names: string[] } {
  const names: string[] = [];
  return {
    names,
    read: async (name) => {
      names.push(name);
      return result();
    },
  };
}

/** Captures every console and stdio write so a test can assert no credential was logged. */
function captureOutput(): () => string {
  const written: string[] = [];
  const record = (...args: unknown[]): void => {
    written.push(args.map(String).join(' '));
  };
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation(record);
  }
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    record(chunk);
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    record(chunk);
    return true;
  });
  return () => written.join('\n');
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('resolveApiCredential', () => {
  it('uses ANTHROPIC_API_KEY when set and never reads SSM', async () => {
    const output = captureOutput();
    const env = envReader({ [API_KEY_ENV_VAR]: ENV_SENTINEL });
    const ssm = ssmReader(async () => SSM_SENTINEL);

    const credential = await resolveApiCredential({ env: env.read, ssm: ssm.read });

    expect(credential).toEqual({ source: 'env', apiKey: ENV_SENTINEL });
    expect(env.names).toEqual([API_KEY_ENV_VAR]);
    expect(ssm.names).toEqual([]);
    expect(output()).toBe('');
  });

  it('falls back to the SSM parameter when the environment variable is unset or empty', async () => {
    const output = captureOutput();
    for (const values of [{}, { [API_KEY_ENV_VAR]: '' }]) {
      const ssm = ssmReader(async () => SSM_SENTINEL);
      const credential = await resolveApiCredential({ env: envReader(values).read, ssm: ssm.read });
      expect(credential).toEqual({ source: 'ssm', apiKey: SSM_SENTINEL });
      expect(ssm.names).toEqual([API_KEY_SSM_PARAMETER]);
    }
    expect(output()).toBe('');
  });

  it('holds no key at all when neither source has one, so the SDK default chain is used', async () => {
    const output = captureOutput();
    for (const ssmValue of [undefined, '']) {
      const credential = await resolveApiCredential({
        env: envReader({}).read,
        ssm: ssmReader(async () => ssmValue).read,
      });
      expect(credential).toEqual({ source: 'sdk-default' });
      expect(credential).not.toHaveProperty('apiKey');
    }
    expect(output()).toBe('');
  });

  it('throws ApiKeyUnavailableError without echoing anything when SSM cannot be read', async () => {
    const output = captureOutput();
    const error = await resolveApiCredential({
      env: envReader({}).read,
      ssm: ssmReader(async () => {
        throw new Error(`AccessDenied ${SSM_SENTINEL}`);
      }).read,
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiKeyUnavailableError);
    expect((error as Error).message).not.toContain(SSM_SENTINEL);
    expect((error as Error).message).not.toContain('AccessDenied');
    expect((error as Error).cause).toBeUndefined();
    expect(output()).toBe('');
  });
});

describe('credentialSourceLabel', () => {
  it('names the source and never the key', () => {
    const env = credentialSourceLabel({ source: 'env', apiKey: ENV_SENTINEL });
    const ssm = credentialSourceLabel({ source: 'ssm', apiKey: SSM_SENTINEL });
    expect(env).toContain(API_KEY_ENV_VAR);
    expect(env).not.toContain(ENV_SENTINEL);
    expect(ssm).toContain(API_KEY_SSM_PARAMETER);
    expect(ssm).not.toContain(SSM_SENTINEL);
    expect(credentialSourceLabel({ source: 'sdk-default' })).toContain('default');
  });
});

describe('createSsmReader', () => {
  /** Stub SSM client: records each command and answers from a script. No network call. */
  function stubClient(answer: () => Promise<unknown>): { client: SSMClient; inputs: unknown[] } {
    const inputs: unknown[] = [];
    const client = {
      send: async (command: GetParameterCommand) => {
        inputs.push(command.input);
        return answer();
      },
    } as unknown as SSMClient;
    return { client, inputs };
  }

  function named(name: string): Error {
    const error = new Error('stub');
    error.name = name;
    return error;
  }

  it('reads the parameter with WithDecryption: true', async () => {
    const stub = stubClient(async () => ({ Parameter: { Value: SSM_SENTINEL } }));
    expect(await createSsmReader(stub.client)(API_KEY_SSM_PARAMETER)).toBe(SSM_SENTINEL);
    expect(stub.inputs).toEqual([{ Name: API_KEY_SSM_PARAMETER, WithDecryption: true }]);
  });

  it('treats a missing parameter or missing AWS credentials as no parameter', async () => {
    for (const name of ['ParameterNotFound', 'CredentialsProviderError']) {
      const stub = stubClient(async () => {
        throw named(name);
      });
      expect(await createSsmReader(stub.client)(API_KEY_SSM_PARAMETER)).toBeUndefined();
    }
  });

  it('rethrows any other SSM failure', async () => {
    const stub = stubClient(async () => {
      throw named('AccessDeniedException');
    });
    await expect(createSsmReader(stub.client)(API_KEY_SSM_PARAMETER)).rejects.toThrow('stub');
  });
});
