import { OutputDirUnsafeError } from '../errors';
import { isInsideRepo } from '../paths';
import { DirOutputStore } from './dir-store';
import { S3OutputStore, type S3Like } from './s3-store';
import type { OutputStore } from './types';

export interface SelectOptions {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly repoRoot: string;
  /** Injected S3 client, for tests. */
  readonly s3Client?: S3Like;
}

/** DirOutputStore when OUTPUT_DIR is set, else S3OutputStore on OUTPUT_BUCKET. */
export function selectOutputStore(options: SelectOptions): OutputStore {
  const dir = options.env['OUTPUT_DIR'];
  if (dir !== undefined && dir !== '') {
    const store = new DirOutputStore(dir);
    if (isInsideRepo(dir, options.repoRoot)) {
      throw new OutputDirUnsafeError();
    }
    return store;
  }
  const bucket = options.env['OUTPUT_BUCKET'];
  if (bucket === undefined || bucket === '') {
    throw new Error('Set OUTPUT_DIR or OUTPUT_BUCKET to choose an output store.');
  }
  return options.s3Client === undefined ? new S3OutputStore(bucket) : new S3OutputStore(bucket, options.s3Client);
}
