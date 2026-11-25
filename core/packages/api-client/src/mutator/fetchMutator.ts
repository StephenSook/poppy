// Erasable syntax only: declared fields assigned in the constructor, no parameter properties.
// No import from @poppy/contract.

/** The base URL setting is missing, empty or not an absolute http(s) URL. Thrown before any fetch. */
export class ApiConfigError extends Error {
  readonly setting: string;
  readonly reason: 'missing' | 'invalid';
  constructor(setting: string, reason: 'missing' | 'invalid') {
    super(`API client configuration error: "${setting}" is ${reason}`);
    this.name = 'ApiConfigError';
    this.setting = setting;
    this.reason = reason;
  }
}

/** What Orval's generated hooks surface on the rejection path. Widened in task 7.4. */
export type ErrorType<_Body = unknown> = ApiConfigError;

/**
 * Validates the base URL once. Accepts only an absolute http or https URL with no query, no
 * fragment and no credentials. Anything else throws ApiConfigError('baseUrl', ...).
 */
export function parseBaseUrl(raw: unknown): URL {
  if (typeof raw !== 'string' || raw.trim() === '') throw new ApiConfigError('baseUrl', 'missing');
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new ApiConfigError('baseUrl', 'invalid');
  }
  const okScheme = url.protocol === 'http:' || url.protocol === 'https:';
  if (!okScheme || url.search !== '' || url.hash !== '' || url.username !== '' || url.password !== '') {
    throw new ApiConfigError('baseUrl', 'invalid');
  }
  return url;
}

/**
 * Joins a validated base URL to a request path (which may carry a query string). The result has
 * exactly one "/" between the base path and the request path, whatever slashes either side has.
 */
export function joinUrl(base: URL, requestPath: string): string {
  const cut = requestPath.search(/[?#]/);
  const pathPart = cut === -1 ? requestPath : requestPath.slice(0, cut);
  const rest = cut === -1 ? '' : requestPath.slice(cut);
  const basePath = base.pathname.replace(/\/+$/, '');
  const reqPath = pathPart.replace(/^\/+/, '');
  return `${base.origin}${basePath}/${reqPath}${rest}`;
}

let baseUrl: URL | undefined;

/** Called once at app start. A failed call leaves the client unconfigured. */
export function configureApiClient(raw: unknown): void {
  baseUrl = undefined;
  baseUrl = parseBaseUrl(raw);
}

export async function poppyFetch<T>(url: string, init?: RequestInit): Promise<T> {
  if (baseUrl === undefined) throw new ApiConfigError('baseUrl', 'missing');
  const response = await fetch(joinUrl(baseUrl, url), init);
  return (await response.json()) as T;
}
