/** The one sessionStorage key that holds the voter session token. */
export const SESSION_TOKEN_KEY = 'poppy.sessionToken';

/** Stores the token in sessionStorage only. Never localStorage, never a cookie. */
export function setSessionToken(token: string): void {
  sessionStorage.setItem(SESSION_TOKEN_KEY, token);
}

/** Returns the stored token, or null when there is none. */
export function getSessionToken(): string | null {
  return sessionStorage.getItem(SESSION_TOKEN_KEY);
}

export function clearSessionToken(): void {
  sessionStorage.removeItem(SESSION_TOKEN_KEY);
}

/** Request headers for voter routes. Empty when there is no token. Read at call time. */
export function authHeader(): Record<string, string> {
  const token = getSessionToken();
  return token === null ? {} : { Authorization: `Bearer ${token}` };
}
