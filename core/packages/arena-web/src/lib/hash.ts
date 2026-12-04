import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

/** SHA-256 of the UTF-8 bytes of `text`, as lowercase hex. Passed to the engine as `RatingInput.hash`. */
export const sha256Hex = (text: string): string => bytesToHex(sha256(utf8ToBytes(text)));
