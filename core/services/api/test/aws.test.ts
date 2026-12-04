/** Deployed wiring: DSQL tokens per connection, the S3 output store, and the env choices. No network. */
import type { GetObjectCommand } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { depsFromEnv } from '../src/config.ts';
import { dsqlPoolConfig } from '../src/db.ts';
import { sha256Hex } from '../src/deps.ts';
import {
  DirectoryOutputStore,
  NoOutputStore,
  OutputIntegrityError,
  OutputMissingError,
  S3OutputStore,
  type S3Like,
} from '../src/outputs.ts';

const DSQL_ENV = { DSQL_ENDPOINT: 'abc.dsql.us-east-1.on.aws', DSQL_USER: 'admin', AWS_REGION: 'us-east-1' };

function fakeS3(objects: Record<string, string>): S3Like & { keys: string[] } {
  const keys: string[] = [];
  return {
    keys,
    send(command: GetObjectCommand) {
      const key = command.input.Key ?? '';
      keys.push(`${command.input.Bucket}/${key}`);
      const text = objects[key];
      if (text === undefined) {
        return Promise.reject(new Error('NoSuchKey'));
      }
      return Promise.resolve({ Body: { transformToString: () => Promise.resolve(text) } });
    },
  };
}

describe('database choice', () => {
  it('uses DSQL with a token function when DSQL_ENDPOINT is set, even if DATABASE_URL is also set', () => {
    const pool = depsFromEnv({ ...DSQL_ENV, DATABASE_URL: 'postgres://x' }).pool;
    const options = pool.options;
    expect(options.host).toBe(DSQL_ENV.DSQL_ENDPOINT);
    expect(options.port).toBe(5432);
    expect(options.database).toBe('postgres');
    expect(options.user).toBe('admin');
    expect(options.ssl).toBe(true);
    expect(typeof options.password).toBe('function');
  });

  it('uses DATABASE_URL when DSQL_ENDPOINT is not set', () => {
    const url = 'postgres://u:p@localhost:5432/db';
    const pool = depsFromEnv({ DATABASE_URL: url }).pool;
    expect(pool.options.connectionString).toBe(url);
    expect(pool.options.host).toBeUndefined();
    expect(typeof pool.options.password).not.toBe('function');
  });

  it('refuses to start with neither, and without a region for DSQL', () => {
    expect(() => depsFromEnv({})).toThrow('DATABASE_URL is not set.');
    expect(() => depsFromEnv({ DSQL_ENDPOINT: DSQL_ENV.DSQL_ENDPOINT })).toThrow('AWS_REGION is not set.');
  });

  it('asks for a fresh token for each new connection', async () => {
    let calls = 0;
    const config = dsqlPoolConfig(
      { endpoint: DSQL_ENV.DSQL_ENDPOINT, user: 'admin', region: 'us-east-1' },
      () => Promise.resolve(`token-${String(++calls)}`),
    );
    const password = config.password as () => Promise<string>;
    expect(await password()).toBe('token-1');
    expect(await password()).toBe('token-2');
    expect(calls).toBe(2);
  });
});

describe('output store choice', () => {
  const base = { DATABASE_URL: 'postgres://u:p@localhost:5432/db' };

  it('picks S3 when OUTPUT_BUCKET is set, even if OUTPUT_DIR is also set', () => {
    expect(depsFromEnv({ ...base, OUTPUT_BUCKET: 'b', OUTPUT_DIR: '/tmp/x' }).outputs).toBeInstanceOf(S3OutputStore);
  });

  it('picks the directory store when only OUTPUT_DIR is set', () => {
    const dir = process.platform === 'win32' ? 'C:\\outputs' : '/outputs';
    expect(depsFromEnv({ ...base, OUTPUT_DIR: dir }).outputs).toBeInstanceOf(DirectoryOutputStore);
  });

  it('picks the no-output store otherwise', () => {
    expect(depsFromEnv(base).outputs).toBeInstanceOf(NoOutputStore);
  });
});

describe('S3OutputStore', () => {
  const text = 'a stored output';
  const ref = { runId: 'run-1', key: 'runs/run-1.txt', hash: sha256Hex(text) };

  it('returns the text for a matching hash, reading the named key from the bucket', async () => {
    const client = fakeS3({ [ref.key]: text });
    await expect(new S3OutputStore('bucket-a', client).read(ref)).resolves.toBe(text);
    expect(client.keys).toEqual(['bucket-a/runs/run-1.txt']);
  });

  it('refuses an edited output', async () => {
    const store = new S3OutputStore('bucket-a', fakeS3({ [ref.key]: `${text} edited` }));
    await expect(store.read(ref)).rejects.toBeInstanceOf(OutputIntegrityError);
  });

  it('refuses a missing object', async () => {
    const store = new S3OutputStore('bucket-a', fakeS3({}));
    await expect(store.read(ref)).rejects.toBeInstanceOf(OutputMissingError);
  });
});
