import { describe, expect, it } from 'vitest';
import { allowedTestDatabaseHosts, assertTestDatabaseIdentity, databaseNameOf, requireTestDatabaseUrl } from './test-database';

// Guards of destructive test setup (TRUNCATE): the configured URL and the live
// connection must both be the *_test database. All URLs here are synthetic.

const TEST_URL = 'postgresql://app:synthetic@localhost:5432/slowko_test';
const DEV_URL = 'postgresql://app:synthetic@localhost:5432/slowko';

describe('requireTestDatabaseUrl', () => {
  it('accepts a *_test database that differs from DATABASE_URL', () => {
    expect(requireTestDatabaseUrl({ TEST_DATABASE_URL: TEST_URL, DATABASE_URL: DEV_URL })).toBe(TEST_URL);
  });

  it.each([
    ['missing', {}],
    ['not a URL', { TEST_DATABASE_URL: 'not a url' }],
    ['no _test suffix', { TEST_DATABASE_URL: DEV_URL }],
    ['same URL as DATABASE_URL', { TEST_DATABASE_URL: TEST_URL, DATABASE_URL: TEST_URL }],
    ['same database name under another host spelling', { TEST_DATABASE_URL: TEST_URL, DATABASE_URL: 'postgresql://app:synthetic@127.0.0.1:5432/slowko_test' }],
  ])('rejects %s', (_label, env) => {
    expect(() => requireTestDatabaseUrl(env)).toThrow();
  });
});

describe('approved test database hosts (step 3.10)', () => {
  const at = (host: string) => `postgresql://app:synthetic@${host}:5432/slowko_test`;

  it('accepts loopback hosts only by default', () => {
    for (const host of ['localhost', '127.0.0.1', '[::1]', 'LOCALHOST']) {
      expect(requireTestDatabaseUrl({ TEST_DATABASE_URL: at(host) })).toBe(at(host));
    }
    for (const host of ['db', 'db.example.com', '10.0.0.5', 'localhost.evil.example']) {
      expect(() => requireTestDatabaseUrl({ TEST_DATABASE_URL: at(host) })).toThrow(/local test database host/);
    }
  });

  it('accepts a remote host only when it is named exactly in TEST_DATABASE_ALLOWED_HOSTS', () => {
    expect(requireTestDatabaseUrl({ TEST_DATABASE_URL: at('db'), TEST_DATABASE_ALLOWED_HOSTS: 'db, postgres' })).toBe(at('db'));
    expect(() => requireTestDatabaseUrl({ TEST_DATABASE_URL: at('db2'), TEST_DATABASE_ALLOWED_HOSTS: 'db' })).toThrow(/local test database host/);
    expect(allowedTestDatabaseHosts({})).toEqual(['localhost', '127.0.0.1', '[::1]']);
  });

  it('rejects wildcards and malformed entries instead of widening the allowlist', () => {
    for (const entry of ['*', '*.example.com', 'db:5432', 'db host']) {
      expect(() => allowedTestDatabaseHosts({ TEST_DATABASE_ALLOWED_HOSTS: entry })).toThrow(/exact host names/);
    }
  });

  it('keeps the *_test name rule for allowed hosts too', () => {
    expect(() => requireTestDatabaseUrl({ TEST_DATABASE_URL: 'postgresql://app:synthetic@db:5432/slowko', TEST_DATABASE_ALLOWED_HOSTS: 'db' })).toThrow(/_test/);
  });
});

describe('assertTestDatabaseIdentity (live connection)', () => {
  const env = { TEST_DATABASE_URL: TEST_URL, DATABASE_URL: DEV_URL };

  it('passes only for the configured test database', () => {
    expect(() => assertTestDatabaseIdentity('slowko_test', env)).not.toThrow();
  });

  it.each(['slowko', 'postgres', 'other_test', ''])('refuses to touch "%s"', (current) => {
    expect(() => assertTestDatabaseIdentity(current, env)).toThrow(/Refusing to modify database/);
  });

  it('refuses when the configuration itself is unsafe', () => {
    expect(() => assertTestDatabaseIdentity('slowko', { TEST_DATABASE_URL: DEV_URL })).toThrow();
  });

  it('never prints the connection URL (it contains a password)', () => {
    try {
      assertTestDatabaseIdentity('slowko', env);
    }
    catch (error) {
      expect(String(error)).not.toContain('synthetic');
    }
  });

  it('parses database names', () => {
    expect(databaseNameOf(TEST_URL)).toBe('slowko_test');
    expect(databaseNameOf('postgresql://localhost')).toBeNull();
  });
});
