// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  JUDGE_SESSION_TOKEN_KEY,
  SESSION_ROLE_KEY,
  SESSION_TOKEN_KEY,
  authHeader,
  clearJudgeSessionToken,
  clearSessionToken,
  getJudgeSessionToken,
  getSessionRole,
  getSessionToken,
  judgeAuthHeader,
  sessionKeyTag,
  setJudgeSessionToken,
  setSessionRole,
  setSessionToken,
  storeRedeemedSession,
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

describe('separate judge and voter sessions', () => {
  it('keeps the judge token in its own key, apart from the voter token', () => {
    expect(JUDGE_SESSION_TOKEN_KEY).toBe('poppy.judgeSessionToken');
    expect(JUDGE_SESSION_TOKEN_KEY).not.toBe(SESSION_TOKEN_KEY);
    setSessionToken('voter-tok');
    setJudgeSessionToken('judge-tok');
    expect(getSessionToken()).toBe('voter-tok');
    expect(getJudgeSessionToken()).toBe('judge-tok');
    expect(authHeader()).toEqual({ Authorization: 'Bearer voter-tok' });
    expect(judgeAuthHeader()).toEqual({ Authorization: 'Bearer judge-tok' });
    expect(localStorage.length).toBe(0);
  });

  it('clears each session without touching the other', () => {
    setSessionToken('voter-tok');
    setSessionRole('voter');
    setJudgeSessionToken('judge-tok');
    clearJudgeSessionToken();
    expect(getJudgeSessionToken()).toBeNull();
    expect(judgeAuthHeader()).toEqual({});
    expect(getSessionToken()).toBe('voter-tok');
    expect(getSessionRole()).toBe('voter');
    setJudgeSessionToken('judge-tok');
    clearSessionToken();
    expect(getSessionToken()).toBeNull();
    expect(getJudgeSessionToken()).toBe('judge-tok');
  });

  it('stores a redeemed session in the slot its role names', () => {
    setSessionToken('voter-seat');
    setSessionRole('voter');
    storeRedeemedSession({ sessionToken: 'judge-new', role: 'judge' });
    expect(getJudgeSessionToken()).toBe('judge-new');
    expect(getSessionToken()).toBe('voter-seat');
    expect(getSessionRole()).toBe('voter');
    storeRedeemedSession({ sessionToken: 'voter-new', role: 'voter' });
    expect(getSessionToken()).toBe('voter-new');
    expect(getSessionRole()).toBe('voter');
    expect(getJudgeSessionToken()).toBe('judge-new');
  });

  it('tags a session with 8 hex digits that never contain the token', () => {
    expect(sessionKeyTag(null)).toBe('none');
    const tag = sessionKeyTag('tok-0000000000000001');
    expect(tag).toMatch(/^[0-9a-f]{8}$/);
    expect(sessionKeyTag('tok-0000000000000001')).toBe(tag);
    expect(sessionKeyTag('tok-0000000000000002')).not.toBe(tag);
  });
});
