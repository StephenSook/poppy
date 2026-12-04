import type { GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { describe, expect, it, vi } from 'vitest';
import { depsFromEnv } from '../src/config.ts';
import { resolveDatabaseUrl, type SecretsReader } from '../src/secrets.ts';

const ARN = 'arn:aws:secretsmanager:eu-west-1:000000000000:secret:example-AbCdEf';

function reader(secret: string | undefined): { client: SecretsReader; send: ReturnType<typeof vi.fn> } {
  const send = vi.fn((_command: GetSecretValueCommand) => Promise.resolve({ SecretString: secret }));
  return { client: { send }, send };
}

describe('resolveDatabaseUrl', () => {
  it('returns the environment unchanged when DATABASE_URL is set, without calling the client', async () => {
    const { client, send } = reader('postgres://unused');
    const env = { DATABASE_URL: 'postgres://already', DATABASE_URL_SECRET_ARN: ARN };
    expect(await resolveDatabaseUrl(env, client)).toBe(env);
    expect(send).not.toHaveBeenCalled();
  });

  it('returns the environment unchanged when DSQL_ENDPOINT is set, without calling the client', async () => {
    const { client, send } = reader('postgres://unused');
    const env = { DSQL_ENDPOINT: 'cluster.example', DATABASE_URL_SECRET_ARN: ARN };
    expect(await resolveDatabaseUrl(env, client)).toBe(env);
    expect(send).not.toHaveBeenCalled();
  });

  it('takes DATABASE_URL from SecretString and leaves the input untouched', async () => {
    const { client, send } = reader('postgres://user:pw@host/db');
    const env = { DATABASE_URL_SECRET_ARN: ARN };
    const resolved = await resolveDatabaseUrl(env, client);
    expect(resolved['DATABASE_URL']).toBe('postgres://user:pw@host/db');
    expect(env).toEqual({ DATABASE_URL_SECRET_ARN: ARN });
    expect(send).toHaveBeenCalledTimes(1);
    const command = send.mock.calls[0]?.[0] as GetSecretValueCommand;
    expect(command.input.SecretId).toBe(ARN);
  });

  it.each([undefined, ''])('refuses a SecretString of %j', async (secret) => {
    const { client } = reader(secret);
    const error = await resolveDatabaseUrl({ DATABASE_URL_SECRET_ARN: ARN }, client).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/SecretString/);
  });

  it('never puts the secret value in an error', async () => {
    const send = vi.fn(() => Promise.reject(new Error('denied')));
    const error = await resolveDatabaseUrl({ DATABASE_URL_SECRET_ARN: ARN }, { send }).catch((e: unknown) => e);
    expect((error as Error).message).not.toContain('postgres://');
  });

  it('leaves depsFromEnv to throw its existing error when none of the three is set', async () => {
    const { client, send } = reader('postgres://unused');
    const resolved = await resolveDatabaseUrl({}, client);
    expect(send).not.toHaveBeenCalled();
    expect(() => depsFromEnv(resolved)).toThrow('DATABASE_URL is not set.');
  });
});
