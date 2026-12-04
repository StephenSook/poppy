import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { OutputIntegrityError } from '../../src/errors';
import { sha256Hex } from '../../src/hash';
import { S3OutputStore, type S3Like } from '../../src/output-store/s3-store';
import { selectOutputStore } from '../../src/output-store/select';

type Sent = PutObjectCommand | GetObjectCommand;

/** In-memory S3 stand-in that honours IfNoneMatch '*'. */
function fakeS3(initial: Record<string, string> = {}): S3Like & { sent: Sent[]; objects: Map<string, string> } {
  const objects = new Map(Object.entries(initial));
  const sent: Sent[] = [];
  return {
    sent,
    objects,
    send(command) {
      sent.push(command);
      if (command instanceof PutObjectCommand) {
        const key = command.input.Key as string;
        if (command.input.IfNoneMatch === '*' && objects.has(key)) {
          return Promise.reject(Object.assign(new Error('exists'), { name: 'PreconditionFailed', $metadata: { httpStatusCode: 412 } }));
        }
        objects.set(key, Buffer.from(command.input.Body as Uint8Array).toString('utf8'));
        return Promise.resolve({});
      }
      const value = objects.get((command as GetObjectCommand).input.Key as string);
      if (value === undefined) {
        return Promise.reject(new Error('no such key'));
      }
      return Promise.resolve({ Body: { transformToString: () => Promise.resolve(value) } });
    },
  };
}

describe('S3OutputStore', () => {
  it('sends PutObject with IfNoneMatch * and the exact bytes', async () => {
    const s3 = fakeS3();
    const text = ' héllo 😀\n';
    const hash = sha256Hex(text);
    const { key } = await new S3OutputStore('bucket', s3).write(text, hash);
    const put = s3.sent[0] as PutObjectCommand;
    expect(put.input.IfNoneMatch).toBe('*');
    expect(put.input.Bucket).toBe('bucket');
    expect(put.input.Key).toBe(`outputs/${hash}.txt`);
    expect(key).toBe(put.input.Key);
    expect(s3.objects.get(key)).toBe(text);
  });

  it('accepts an existing identical object and sends no second write', async () => {
    const hash = sha256Hex('same');
    const s3 = fakeS3({ [`outputs/${hash}.txt`]: 'same' });
    await expect(new S3OutputStore('b', s3).write('same', hash)).resolves.toEqual({ key: `outputs/${hash}.txt` });
    expect(s3.sent.filter((c) => c instanceof PutObjectCommand)).toHaveLength(1);
  });

  it('throws OutputIntegrityError for a different existing object and never overwrites', async () => {
    const hash = sha256Hex('real');
    const s3 = fakeS3({ [`outputs/${hash}.txt`]: 'other' });
    await expect(new S3OutputStore('b', s3).write('real', hash)).rejects.toBeInstanceOf(OutputIntegrityError);
    expect(s3.sent.filter((c) => c instanceof PutObjectCommand)).toHaveLength(1);
    expect(s3.objects.get(`outputs/${hash}.txt`)).toBe('other');
  });

  it('rethrows an unrelated S3 error', async () => {
    const s3: S3Like = { send: () => Promise.reject(Object.assign(new Error('denied'), { name: 'AccessDenied' })) };
    await expect(new S3OutputStore('b', s3).write('x', sha256Hex('x'))).rejects.toThrow('denied');
  });

  it('reads back and checks the hash', async () => {
    const hash = sha256Hex('x');
    const store = new S3OutputStore('b', fakeS3({ [`outputs/${hash}.txt`]: 'x' }));
    await expect(store.read({ runId: 'r', key: `outputs/${hash}.txt`, hash })).resolves.toBe('x');
    await expect(store.read({ runId: 'r', key: `outputs/${hash}.txt`, hash: sha256Hex('z') })).rejects.toBeInstanceOf(
      OutputIntegrityError,
    );
  });

  it('is selected from OUTPUT_BUCKET when OUTPUT_DIR is unset', () => {
    expect(selectOutputStore({ env: { OUTPUT_BUCKET: 'b' }, repoRoot: '/repo', s3Client: fakeS3() })).toBeInstanceOf(
      S3OutputStore,
    );
  });
});
