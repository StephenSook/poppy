import { OutputIntegrityError } from '../errors';

const HASH_RE = /^[0-9a-f]{64}$/;

/** Content-addressed storage key: `outputs/<hash>.txt`. Rejects anything but 64 lowercase hex. */
export function deriveOutputKey(hash: string): string {
  if (!HASH_RE.test(hash)) {
    throw new OutputIntegrityError('An output hash must be 64 lowercase hex characters.');
  }
  return `outputs/${hash}.txt`;
}
