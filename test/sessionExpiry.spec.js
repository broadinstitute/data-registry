import { describe, it, expect } from 'vitest';
import { loginRedirectPath, sessionExpiryRedirect } from '../utils/sessionExpiry.js';

describe('sessionExpiryRedirect', () => {
  it('returns login URL with encoded redirect and expired flag on 401', () => {
    const err = { response: { status: 401 } };
    expect(sessionExpiryRedirect(err, '/hcm/login', '/hcm/ma'))
      .toBe('/hcm/login?redirect=%2Fhcm%2Fma&expired=1');
  });

  it('ignores non-401 responses (permission errors must not redirect)', () => {
    expect(sessionExpiryRedirect({ response: { status: 403 } }, '/hcm/login', '/hcm/ma'))
      .toBeNull();
    expect(sessionExpiryRedirect({ response: { status: 500 } }, '/hcm/login', '/hcm/ma'))
      .toBeNull();
  });

  it('ignores network errors without a response and nullish errors', () => {
    expect(sessionExpiryRedirect(new Error('Network Error'), '/hcm/login', '/hcm/ma'))
      .toBeNull();
    expect(sessionExpiryRedirect(undefined, '/hcm/login', '/hcm/ma')).toBeNull();
  });

  it('defaults the redirect target to / when currentPath is empty', () => {
    expect(sessionExpiryRedirect({ response: { status: 401 } }, '/sgc/login', ''))
      .toBe('/sgc/login?redirect=%2F&expired=1');
  });
});

describe('loginRedirectPath', () => {
  it('appends expired=1 when a token existed before the failed check', () => {
    expect(loginRedirectPath('/hcm/login', '/hcm/ma', true))
      .toBe('/hcm/login?redirect=%2Fhcm%2Fma&expired=1');
  });

  it('omits the expired flag when no token existed (never logged in)', () => {
    expect(loginRedirectPath('/sgc/login', '/sgc', false))
      .toBe('/sgc/login?redirect=%2Fsgc');
  });

  it('defaults the redirect target to / when targetPath is empty', () => {
    expect(loginRedirectPath('/hcm/login', '', true))
      .toBe('/hcm/login?redirect=%2F&expired=1');
  });

  // This pins only the encoding. What makes a shared forest link survive login is the two SGC
  // call sites passing the full path: middleware/auth.global.js (to.fullPath) and
  // composables/useSGCAxios.js (pathname + search). Vitest does not cover those; the browser
  // harness and manual QA do.
  it('round-trips a full path with a query through the redirect param', () => {
    const target = '/sgc/forest?variant=6:31274954:T:A&run=a&run=b&open=a';
    const url = loginRedirectPath('/sgc/login', target, false);
    expect(new URL(url, 'https://x').searchParams.get('redirect')).toBe(target);
  });
});
