// Two separate sessions live side by side in one tab: the voter session (vote and seat routes)
// and the judge session (practice routes). Redeeming one never touches the other, so a judge
// code redeemed in a tab that holds a voter seat leaves that seat intact.

/** The sessionStorage key that holds the voter session token. */
export const SESSION_TOKEN_KEY = 'poppy.sessionToken';

/** Stores the voter token in sessionStorage only. Never localStorage, never a cookie. */
export function setSessionToken(token: string): void {
  sessionStorage.setItem(SESSION_TOKEN_KEY, token);
}

/** Returns the stored voter token, or null when there is none. */
export function getSessionToken(): string | null {
  return sessionStorage.getItem(SESSION_TOKEN_KEY);
}

/** The sessionStorage key that holds the role beside the voter token. */
export const SESSION_ROLE_KEY = 'poppy.sessionRole';

/** Mirrors the wire role of a redeem response. */
export type SessionRole = 'voter' | 'judge';

/** Stores the role beside the voter token, in sessionStorage only. */
export function setSessionRole(role: SessionRole): void {
  sessionStorage.setItem(SESSION_ROLE_KEY, role);
}

/** Returns the stored role, or null when absent or unreadable. Callers treat null as voter. */
export function getSessionRole(): SessionRole | null {
  const value = sessionStorage.getItem(SESSION_ROLE_KEY);
  return value === 'voter' || value === 'judge' ? value : null;
}

/** Removes the voter token and its role together. The judge session is left alone. */
export function clearSessionToken(): void {
  sessionStorage.removeItem(SESSION_TOKEN_KEY);
  sessionStorage.removeItem(SESSION_ROLE_KEY);
}

/** Request headers for voter routes. Empty when there is no voter token. Read at call time. */
export function authHeader(): Record<string, string> {
  const token = getSessionToken();
  return token === null ? {} : { Authorization: `Bearer ${token}` };
}

/** The sessionStorage key that holds the judge session token. */
export const JUDGE_SESSION_TOKEN_KEY = 'poppy.judgeSessionToken';

/** Stores the judge token in sessionStorage only. Never localStorage, never a cookie. */
export function setJudgeSessionToken(token: string): void {
  sessionStorage.setItem(JUDGE_SESSION_TOKEN_KEY, token);
}

/** Returns the stored judge token, or null when there is none. */
export function getJudgeSessionToken(): string | null {
  return sessionStorage.getItem(JUDGE_SESSION_TOKEN_KEY);
}

/** Removes the judge token. The voter session is left alone. */
export function clearJudgeSessionToken(): void {
  sessionStorage.removeItem(JUDGE_SESSION_TOKEN_KEY);
}

/** Request headers for practice routes. Empty when there is no judge token. Read at call time. */
export function judgeAuthHeader(): Record<string, string> {
  const token = getJudgeSessionToken();
  return token === null ? {} : { Authorization: `Bearer ${token}` };
}

/**
 * Stores a redeemed session in the slot its role names. A judge token goes to the judge slot; a
 * voter token goes to the voter slot with its role. The other slot is never touched.
 */
export function storeRedeemedSession(response: { sessionToken: string; role: SessionRole }): void {
  if (response.role === 'judge') {
    setJudgeSessionToken(response.sessionToken);
  } else {
    setSessionToken(response.sessionToken);
    setSessionRole('voter');
  }
}

/**
 * A short tag that tells sessions apart in a query key without holding the token. FNV-1a over
 * the token, as 8 hex digits; 'none' when there is no token.
 */
export function sessionKeyTag(token: string | null): string {
  if (token === null) return 'none';
  let hash = 0x811c9dc5;
  for (let index = 0; index < token.length; index += 1) {
    hash ^= token.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}
