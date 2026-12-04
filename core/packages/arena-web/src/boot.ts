import { ApiConfigError, configureApiClient } from '@poppy/api-client';

export const BOOT_ERROR_TEST_ID = 'boot-error';

/** The plain message shown in the page when the API base URL setting is missing or invalid. */
export function bootErrorMessage(error: ApiConfigError): string {
  return error.reason === 'missing'
    ? 'This app cannot start: VITE_API_BASE_URL is not set. Set it to the API address and rebuild.'
    : 'This app cannot start: VITE_API_BASE_URL is not a valid http or https address. Fix it and rebuild.';
}

/**
 * Configures the generated API client from the base URL setting. Call once, before rendering.
 * Apps pass `import.meta.env.VITE_API_BASE_URL`. Returns true when the client is configured.
 * When the setting is missing or invalid it writes a plain message into `container`, renders
 * nothing else, and returns false. There is no fallback host. Any other error is rethrown.
 */
export function bootArenaClient(rawBaseUrl: unknown, container: HTMLElement): boolean {
  try {
    configureApiClient(rawBaseUrl);
    return true;
  } catch (error) {
    if (!(error instanceof ApiConfigError)) throw error;
    const message = document.createElement('p');
    message.setAttribute('role', 'alert');
    message.setAttribute('data-testid', BOOT_ERROR_TEST_ID);
    message.textContent = bootErrorMessage(error);
    container.replaceChildren(message);
    return false;
  }
}
