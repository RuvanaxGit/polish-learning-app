import { sql } from 'drizzle-orm';
import type { Database } from '../../server/core/db/client';
import { assertTestDatabaseIdentity } from './test-database';

/** Throws unless `db` is connected to the configured *_test database (checked on the server). */
export async function assertConnectedToTestDatabase(db: Database): Promise<void> {
  const result = await db.execute<{ name: string }>(sql`SELECT current_database() AS name`);
  assertTestDatabaseIdentity(result.rows[0]?.name ?? '');
}

/** Empties all tables between tests. Only ever runs against the *_test database. */
export async function resetDatabase(db: Database): Promise<void> {
  await assertConnectedToTestDatabase(db);
  await db.execute(sql`TRUNCATE TABLE "user", "verification", "allowed_emails", "llm_usage", "llm_cache", "content_reports", "lexeme_translations", "morph_lookup_results", "morph_lookups", "word_forms", "lexemes" RESTART IDENTITY CASCADE`);
}

/**
 * Empties the LLM ledger, cache, and shared dictionary (E2E global setup,
 * plan risk R-N6). Users and sessions are kept.
 */
export async function resetLlmAndDictionaryTables(db: Database): Promise<void> {
  await assertConnectedToTestDatabase(db);
  await db.execute(sql`TRUNCATE TABLE "llm_usage", "llm_cache", "content_reports", "lexeme_translations", "morph_lookup_results", "morph_lookups", "word_forms", "lexemes"`);
}
