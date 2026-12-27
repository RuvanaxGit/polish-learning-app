import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createDatabaseClient } from '../../server/core/db/client';
import { assertConnectedToTestDatabase, assertOnlyFakeModelUsage, resetDatabase, resetLlmAndDictionaryTables } from '../support/reset-database';
import { requireTestDatabaseUrl } from '../support/test-database';

// Destructive test setup checks the LIVE connection before truncating
// (step 3.9). A connection to any other database on the same server, here the
// `postgres` maintenance database (never the development database), must be
// refused before a single statement changes anything.

const testUrl = requireTestDatabaseUrl();
const otherUrl = new URL(testUrl);
otherUrl.pathname = '/postgres';

const testClient = createDatabaseClient({ url: testUrl, poolMax: 1 });
const otherClient = createDatabaseClient({ url: otherUrl.toString(), poolMax: 1 });

afterAll(async () => {
  await testClient.close();
  await otherClient.close();
});

describe('destructive test setup', () => {
  it('accepts the configured test database', async () => {
    await expect(assertConnectedToTestDatabase(testClient.db)).resolves.toBeUndefined();
  });

  it('refuses to truncate through a connection to another database', async () => {
    await expect(resetDatabase(otherClient.db)).rejects.toThrow(/Refusing to modify database "postgres"/);
    await expect(resetLlmAndDictionaryTables(otherClient.db)).rejects.toThrow(/Refusing to modify database "postgres"/);
    // The E2E ledger check (D-61) reads only the guarded test database too.
    await expect(assertOnlyFakeModelUsage(otherClient.db)).rejects.toThrow(/Refusing to modify database "postgres"/);
    // Nothing ran there: the check happens before any TRUNCATE.
    const result = await otherClient.db.execute<{ name: string }>(sql`SELECT current_database() AS name`);
    expect(result.rows[0]?.name).toBe('postgres');
  });
});
