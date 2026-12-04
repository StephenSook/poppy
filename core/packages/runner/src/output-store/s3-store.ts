import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { OutputIntegrityError } from '../errors';
import { sha256Hex } from '../hash';
import { deriveOutputKey } from './key';
import type { OutputStore, StoredOutputRef } from './types';

/** The part of an S3 client the store uses. A test passes a small stand-in. */
export interface S3Like {
  send(command: PutObjectCommand | GetObjectCommand): Promise<{
    Body?: { transformToString(encoding?: string): Promise<string> } | undefined;
  }>;
}

function isConflict(error: unknown): boolean {
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  const status = e.$metadata?.httpStatusCode;
  return (
    status === 412 ||
    status === 409 ||
    e.name === 'PreconditionFailed' ||
    e.name === 'ConditionalRequestConflict'
  );
}

/** Writes outputs to S3 without ever overwriting an existing object. */
export class S3OutputStore implements OutputStore {
  readonly #bucket: string;
  readonly #client: S3Like;

  constructor(bucket: string, client: S3Like = new S3Client({})) {
    this.#bucket = bucket;
    this.#client = client;
  }

  async #get(key: string): Promise<string> {
    const res = await this.#client.send(new GetObjectCommand({ Bucket: this.#bucket, Key: key }));
    if (res.Body === undefined) {
      throw new OutputIntegrityError('A stored output has no body.');
    }
    return res.Body.transformToString('utf-8');
  }

  async write(text: string, hash: string): Promise<{ key: string }> {
    if (sha256Hex(text) !== hash) {
      throw new OutputIntegrityError('The text does not match the hash given for it.');
    }
    const key = deriveOutputKey(hash);
    try {
      await this.#client.send(
        new PutObjectCommand({
          Bucket: this.#bucket,
          Key: key,
          Body: Buffer.from(text, 'utf8'),
          ContentType: 'text/plain; charset=utf-8',
          IfNoneMatch: '*',
        }),
      );
    } catch (error) {
      if (!isConflict(error)) {
        throw error;
      }
      const existing = await this.#get(key).catch(() => {
        throw error;
      });
      if (sha256Hex(existing) !== hash) {
        throw new OutputIntegrityError('An object with a different content exists under this key.');
      }
    }
    return { key };
  }

  async read(ref: StoredOutputRef): Promise<string> {
    const text = await this.#get(ref.key);
    if (sha256Hex(text) !== ref.hash) {
      throw new OutputIntegrityError();
    }
    return text;
  }
}
