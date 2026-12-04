import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

/** The one call this module makes, so a test can pass a stub and never reach the network. */
export interface SecretsReader {
  send(command: GetSecretValueCommand): Promise<{ SecretString?: string | undefined }>;
}

function set(value: string | undefined): value is string {
  return value !== undefined && value.length > 0;
}

/**
 * Returns an environment in which DATABASE_URL is filled in. If DATABASE_URL or DSQL_ENDPOINT is
 * already set, the environment is returned unchanged. Otherwise, if DATABASE_URL_SECRET_ARN is
 * set, the secret's SecretString becomes DATABASE_URL in a copy. The input is never modified, and
 * neither the URL nor the secret value is logged or put in an error.
 */
export async function resolveDatabaseUrl(
  env: NodeJS.ProcessEnv,
  client: SecretsReader = new SecretsManagerClient({}),
): Promise<NodeJS.ProcessEnv> {
  if (set(env['DATABASE_URL']) || set(env['DSQL_ENDPOINT'])) {
    return env;
  }
  const arn = env['DATABASE_URL_SECRET_ARN'];
  if (!set(arn)) {
    return env;
  }
  const result = await client.send(new GetSecretValueCommand({ SecretId: arn }));
  if (!set(result.SecretString)) {
    throw new Error('The database URL secret has no SecretString or it is empty.');
  }
  return { ...env, DATABASE_URL: result.SecretString };
}
