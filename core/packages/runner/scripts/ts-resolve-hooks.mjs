// Resolve hook for relative imports that have no file as written:
// - "./x.js" maps to "./x.ts" beside it;
// - "./x" (no extension) maps to "./x.ts".
// Every other specifier, and every relative one that resolves as written, is left alone.
export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    const relative = specifier.startsWith('./') || specifier.startsWith('../');
    if (!relative || error?.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    if (specifier.endsWith('.js')) return nextResolve(specifier.slice(0, -3) + '.ts', context);
    if (!/\.[cm]?[jt]s$/.test(specifier)) return nextResolve(specifier + '.ts', context);
    throw error;
  }
}
