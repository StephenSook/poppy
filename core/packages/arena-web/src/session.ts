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

/** The one sessionStorage key that holds the session role. */
export const SESSION_ROLE_KEY = 'poppy.sessionRole';

/** Mirrors the wire role of a redeem response. */
export type SessionRole = 'voter' | 'judge';

/** Stores the role beside the token, in sessionStorage only. */
export function setSessionRole(role: SessionRole): void {
  sessionStorage.setItem(SESSION_ROLE_KEY, role);
}

/** Returns the stored role, or null when absent or unreadable. Callers treat null as voter. */
export function getSessionRole(): SessionRole | null {
  const value = sessionStorage.getItem(SESSION_ROLE_KEY);
  return value === 'voter' || value === 'judge' ? value : null;
}

/** Removes the token and the role together. */
export function clearSessionToken(): void {
  sessionStorage.removeItem(SESSION_TOKEN_KEY);
  sessionStorage.removeItem(SESSION_ROLE_KEY);
}

/** Request headers for voter routes. Empty when there is no token. Read at call time. */
export function authHeader(): Record<string, string> {
  const token = getSessionToken();
  return token === null ? {} : { Authorization: `Bearer ${token}` };
}
