import { createDatabaseClient } from '../../server/core/db/client';
import { migrateDatabase } from '../support/migrate';
import { resetDatabase } from '../support/reset-database';
import { requireTestDatabaseUrl } from '../support/test-database';

// Vitest calls the named `setup` export once before the integration project runs.
export async function setup(): Promise<void> {
  await migrateDatabase(requireTestDatabaseUrl());
}

// And `teardown` once after it, also when tests failed. Some integration tests
// seed ledger rows with real model names on purpose; the shared test database
// is left empty so they are never mistaken for real usage by the E2E ledger
// check (D-61), which refuses to start on non-fake rows.
export async function teardown(): Promise<void> {
  const client = createDatabaseClient({ url: requireTestDatabaseUrl(), poolMax: 1 });
  try {
    await resetDatabase(client.db);
  }
  finally {
    await client.close();
  }
}
