import { createDatabaseClient } from '../../server/core/db/client';
import { assertOnlyFakeModelUsage } from '../support/reset-database';
import { requireTestDatabaseUrl } from '../support/test-database';

// Playwright requires a default export for global teardown. It runs after all
// tests, also when some failed, and a throw here fails the run (D-61, AC-1).
// Detection only: the environment and startup guards (D-47) prevent real calls.
export default async function globalTeardown(): Promise<void> {
  const client = createDatabaseClient({ url: requireTestDatabaseUrl(), poolMax: 1 });
  try {
    await assertOnlyFakeModelUsage(client.db);
  }
  finally {
    await client.close();
  }
}
