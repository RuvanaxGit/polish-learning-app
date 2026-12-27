import { sql } from 'drizzle-orm';
import type { Database } from '../../server/core/db/client';
import { FAKE_MODEL_PREFIX } from '../../server/core/modules/llm/index';
import { assertTestDatabaseIdentity } from './test-database';

/** Throws unless `db` is connected to the configured *_test database (checked on the server). */
export async function assertConnectedToTestDatabase(db: Database): Promise<void> {
  const result = await db.execute<{ name: string }>(sql`SELECT current_database() AS name`);
  assertTestDatabaseIdentity(result.rows[0]?.name ?? '');
}

/** Empties all tables between tests. Only ever runs against the *_test database. */
export async function resetDatabase(db: Database): Promise<void> {
  await assertConnectedToTestDatabase(db);
  await db.execute(sql`TRUNCATE TABLE "user", "verification", "allowed_emails", "review_logs", "cards", "vocabulary_items", "llm_usage", "llm_cache", "content_reports", "lexeme_translations", "morph_lookup_results", "morph_lookups", "word_forms", "lexemes" RESTART IDENTITY CASCADE`);
}

/**
 * Empties the LLM ledger, cache, and shared dictionary (E2E global setup,
 * plan risk R-N6), together with saved vocabulary, cards, and review logs,
 * which reference the dictionary. Users and sessions are kept. No CASCADE: a
 * new table that references these fails loudly until it is listed here (D-58).
 */
export async function resetLlmAndDictionaryTables(db: Database): Promise<void> {
  await assertConnectedToTestDatabase(db);
  await db.execute(sql`TRUNCATE TABLE "review_logs", "cards", "vocabulary_items", "llm_usage", "llm_cache", "content_reports", "lexeme_translations", "morph_lookup_results", "morph_lookups", "word_forms", "lexemes"`);
}

/**
 * E2E ledger check (D-61, AC-1): throws if any llm_usage row in the test
 * database names a model without the fake provider's prefix, i.e. evidence
 * that a real provider was reached. Detection only; the preventive guards
 * (D-47) stay in place. Reports model names and counts, never row contents.
 */
export async function assertOnlyFakeModelUsage(db: Database): Promise<void> {
  await assertConnectedToTestDatabase(db);
  const result = await db.execute<{ model: string; rows: string }>(sql`
    SELECT model, count(*)::text AS rows FROM llm_usage
    WHERE left(model, ${FAKE_MODEL_PREFIX.length}) <> ${FAKE_MODEL_PREFIX}
    GROUP BY model ORDER BY model`);
  if (result.rows.length > 0) {
    const found = result.rows.map(row => `${row.model} (${row.rows})`).join(', ');
    throw new Error(`llm_usage in the test database has rows for non-fake models: ${found}. A real LLM provider may have been called. Investigate before clearing them.`);
  }
}
