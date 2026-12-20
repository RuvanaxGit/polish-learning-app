type Env = Readonly<Record<string, string | undefined>>;

/** The database name in a postgres URL, or null if the URL can't be parsed. */
export function databaseNameOf(url: string): string | null {
  try {
    const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
    return name === '' ? null : name;
  }
  catch {
    return null;
  }
}

/** Loopback hosts: where the local Docker test database is published (docker-compose binds 127.0.0.1). */
export const LOCAL_TEST_DATABASE_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '[::1]'];

/**
 * Hosts a test database may live on: loopback only, plus hosts named exactly
 * in TEST_DATABASE_ALLOWED_HOSTS (comma-separated, e.g. `db` for a CI service
 * container or a Docker network alias). There are no wildcards: a remote host
 * is only ever allowed by naming it.
 */
export function allowedTestDatabaseHosts(env: Env = process.env): readonly string[] {
  const extra = (env.TEST_DATABASE_ALLOWED_HOSTS ?? '').split(',').map(host => host.trim().toLowerCase()).filter(host => host !== '');
  for (const host of extra) {
    if (!/^[a-z0-9.-]+$|^\[[0-9a-f:]+\]$/u.test(host)) {
      throw new Error('TEST_DATABASE_ALLOWED_HOSTS must list exact host names (no wildcards, ports, or spaces).');
    }
  }
  return [...LOCAL_TEST_DATABASE_HOSTS, ...extra];
}

/**
 * Returns TEST_DATABASE_URL after checking it cannot point at a real database:
 * an approved host, a `*_test` database name, and a different database than
 * DATABASE_URL. Integration and E2E tests write to (and truncate) this database.
 */
export function requireTestDatabaseUrl(env: Env = process.env): string {
  const url = env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('TEST_DATABASE_URL is not set. See .env.example and README.md.');
  }
  const databaseName = databaseNameOf(url);
  if (databaseName === null) {
    throw new Error('TEST_DATABASE_URL is not a valid URL.');
  }
  const host = new URL(url).hostname.toLowerCase();
  if (!allowedTestDatabaseHosts(env).includes(host)) {
    throw new Error('TEST_DATABASE_URL must point to a local test database host (localhost, 127.0.0.1, [::1]) or a host listed in TEST_DATABASE_ALLOWED_HOSTS.');
  }
  if (!databaseName.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must point to a database whose name ends with "_test".');
  }
  if (env.DATABASE_URL === url || (env.DATABASE_URL !== undefined && databaseNameOf(env.DATABASE_URL) === databaseName)) {
    throw new Error('TEST_DATABASE_URL must name a different database than DATABASE_URL.');
  }
  return url;
}

/**
 * Identity check of the LIVE connection before anything destructive
 * (TRUNCATE in test setup). The URL check above only inspects a string; this
 * one asks the server which database the connection actually uses, so a
 * connection to the development or production database can never be
 * truncated, whatever object a caller passes in. Throws unless the connected
 * database is the configured `*_test` database.
 */
export function assertTestDatabaseIdentity(currentDatabase: string, env: Env = process.env): void {
  const expected = databaseNameOf(requireTestDatabaseUrl(env));
  if (!currentDatabase.endsWith('_test') || currentDatabase !== expected) {
    throw new Error(`Refusing to modify database "${currentDatabase}": destructive test setup only runs on the configured *_test database.`);
  }
}
