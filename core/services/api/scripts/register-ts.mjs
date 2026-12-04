// Lets plain Node run the package's TypeScript sources, which import their siblings with a
// ".js" specifier. Used only by the generate:openapi script. No dependency is added.
import { register } from 'node:module';

register('./ts-resolve-hooks.mjs', import.meta.url);
