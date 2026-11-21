import { sql } from 'drizzle-orm';
import { createDatabaseClient } from '../../server/core/db/client';
import { migrateDatabase } from '../support/migrate';
import { requireTestDatabaseUrl } from '../support/test-database';

// Playwright requires a default export for global setup.
export default async function globalSetup(): Promise<void> {
  const url = requireTestDatabaseUrl();
  await migrateDatabase(url);

  // Each run starts with an empty LLM ledger, cache, and shared dictionary
  // (plan risk R-N6): otherwise fake-provider usage from earlier runs on the
  // same UTC day adds up toward the global daily budget, and cached answers
  // change which code paths a run exercises. Users and sessions are kept;
  // every test creates its own user. Only the *_test database (checked above).
  const client = createDatabaseClient({ url, poolMax: 1 });
  try {
    await client.db.execute(sql`TRUNCATE TABLE "llm_usage", "llm_cache", "content_reports", "lexeme_translations", "morph_lookup_results", "morph_lookups", "word_forms", "lexemes"`);
  }
  finally {
    await client.close();
  }
}
