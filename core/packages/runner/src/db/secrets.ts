import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { ApiKeyUnavailableError } from '../errors';

/** Environment variable read first. */
export const API_KEY_ENV_VAR = 'ANTHROPIC_API_KEY';
/** SSM SecureString read, with decryption, when the environment variable is not set. */
export const API_KEY_SSM_PARAMETER = '/poppy/anthropic-api-key';

/**
 * Where the Anthropic credential comes from. For 'sdk-default' the Runner holds no key at all:
 * the SDK client is constructed with no credential option and resolves its own default chain
 * (which includes a profile written by `ant auth login`).
 *
 * Never log or serialize this object. Log only `credentialSourceLabel(credential)`.
 */
export type ApiCredential =
  | { readonly source: 'env'; readonly apiKey: string }
  | { readonly source: 'ssm'; readonly apiKey: string }
  | { readonly source: 'sdk-default' };

/** Reads one environment variable. */
export type EnvReader = (name: string) => string | undefined;

/**
 * Reads one SSM SecureString parameter with decryption. Resolves to undefined when the
 * parameter does not exist. Throws for any other failure.
 */
export type SsmReader = (name: string) => Promise<string | undefined>;

export interface CredentialReaders {
  readonly env: EnvReader;
  readonly ssm: SsmReader;
}

const processEnvReader: EnvReader = (name) => process.env[name];

/** Error names that mean the parameter cannot exist for this caller: no parameter, no AWS credentials. */
const ABSENT_PARAMETER_ERRORS: ReadonlySet<string> = new Set([
  'ParameterNotFound',
  'CredentialsProviderError',
]);

/** The default SSM reader: GetParameter with WithDecryption: true. */
export function createSsmReader(client: SSMClient = new SSMClient({})): SsmReader {
  return async (name) => {
    try {
      const out = await client.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
      return out.Parameter?.Value;
    } catch (error) {
      if (error instanceof Error && ABSENT_PARAMETER_ERRORS.has(error.name)) {
        return undefined;
      }
      throw error;
    }
  };
}

function present(value: string | undefined): value is string {
  return value !== undefined && value !== '';
}

/**
 * Resolves the Anthropic credential (founder decision):
 *   1. ANTHROPIC_API_KEY when set;
 *   2. else the SSM SecureString /poppy/anthropic-api-key, read with decryption, when it exists;
 *   3. else no key, so the SDK uses its own default credential chain.
 *
 * Writes no log line. A failed SSM read throws ApiKeyUnavailableError with a fixed message that
 * names no value and carries no SDK error text.
 */
export async function resolveApiCredential(
  readers: CredentialReaders = { env: processEnvReader, ssm: createSsmReader() },
): Promise<ApiCredential> {
  const fromEnv = readers.env(API_KEY_ENV_VAR);
  if (present(fromEnv)) {
    return { source: 'env', apiKey: fromEnv };
  }
  let fromSsm: string | undefined;
  try {
    fromSsm = await readers.ssm(API_KEY_SSM_PARAMETER);
  } catch {
    throw new ApiKeyUnavailableError(
      `No API key is available: the SSM parameter ${API_KEY_SSM_PARAMETER} could not be read.`,
    );
  }
  if (present(fromSsm)) {
    return { source: 'ssm', apiKey: fromSsm };
  }
  return { source: 'sdk-default' };
}

/** A log-safe label for a credential. It never includes the key. */
export function credentialSourceLabel(credential: ApiCredential): string {
  switch (credential.source) {
    case 'env':
      return `credential source: environment variable ${API_KEY_ENV_VAR}`;
    case 'ssm':
      return `credential source: SSM parameter ${API_KEY_SSM_PARAMETER}`;
    case 'sdk-default':
      return 'credential source: SDK default credential chain';
  }
}
