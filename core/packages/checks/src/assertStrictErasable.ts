import ts from 'typescript';

/**
 * Resolves a tsconfig file with the TypeScript API (following "extends") and throws
 * unless both `strict` and `erasableSyntaxOnly` resolve to true.
 */
export function assertStrictErasable(tsconfigPath: string): void {
  const read = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
  if (read.error !== undefined) {
    throw new Error(
      `${tsconfigPath}: cannot read tsconfig: ${ts.flattenDiagnosticMessageText(read.error.messageText, '\n')}`,
    );
  }
  const configDir = ts.sys.resolvePath(tsconfigPath).replace(/[\\/][^\\/]*$/, '');
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, configDir, undefined, tsconfigPath);
  const options = parsed.options;
  const missing: string[] = [];
  if (options.strict !== true) missing.push('strict');
  if (options.erasableSyntaxOnly !== true) missing.push('erasableSyntaxOnly');
  if (missing.length > 0) {
    throw new Error(`${tsconfigPath}: must set ${missing.join(' and ')} to true`);
  }
}
