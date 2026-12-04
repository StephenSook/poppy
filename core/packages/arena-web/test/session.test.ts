// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SESSION_ROLE_KEY,
  SESSION_TOKEN_KEY,
  authHeader,
  clearSessionToken,
  getSessionRole,
  getSessionToken,
  setSessionRole,
  setSessionToken,
} from '../src/index.ts';

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

describe('session token storage', () => {
  it('uses the one key poppy.sessionToken', () => {
    expect(SESSION_TOKEN_KEY).toBe('poppy.sessionToken');
    setSessionToken('tok-1');
    expect(sessionStorage.getItem('poppy.sessionToken')).toBe('tok-1');
    expect(getSessionToken()).toBe('tok-1');
  });

  it('never writes the token to localStorage or document.cookie', () => {
    setSessionToken('secret-token-value');
    expect(localStorage.length).toBe(0);
    expect(document.cookie).toBe('');
    expect(document.cookie).not.toContain('secret-token-value');
  });

  it('authHeader is empty with no token and carries a bearer token otherwise', () => {
    expect(authHeader()).toEqual({});
    setSessionToken('abc');
    expect(authHeader()).toEqual({ Authorization: 'Bearer abc' });
  });

  it('clearSessionToken removes the token', () => {
    setSessionToken('abc');
    clearSessionToken();
    expect(getSessionToken()).toBeNull();
    expect(authHeader()).toEqual({});
  });
});

describe('session role storage', () => {
  it('uses the one key poppy.sessionRole and stores no role in localStorage', () => {
    expect(SESSION_ROLE_KEY).toBe('poppy.sessionRole');
    setSessionRole('judge');
    expect(sessionStorage.getItem('poppy.sessionRole')).toBe('judge');
    expect(getSessionRole()).toBe('judge');
    expect(localStorage.length).toBe(0);
  });

  it('returns null with no role or an unreadable stored value', () => {
    expect(getSessionRole()).toBeNull();
    sessionStorage.setItem(SESSION_ROLE_KEY, 'admin');
    expect(getSessionRole()).toBeNull();
  });

  it('clearSessionToken removes the token and the role together', () => {
    setSessionToken('abc');
    setSessionRole('voter');
    clearSessionToken();
    expect(getSessionToken()).toBeNull();
    expect(getSessionRole()).toBeNull();
  });

  it('leaves authHeader unchanged by the role', () => {
    setSessionToken('abc');
    setSessionRole('judge');
    expect(authHeader()).toEqual({ Authorization: 'Bearer abc' });
  });
});
