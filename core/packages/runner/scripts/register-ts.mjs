// Lets plain Node run the package's TypeScript sources. Used only by the "runner" script.
// Node strips the types itself; this file only registers the resolve hook. No dependency is added.
import { register } from 'node:module';

register('./ts-resolve-hooks.mjs', import.meta.url);
