import { createAuth } from './auth/create-auth';
import type { Auth } from './auth/create-auth';
import type { AppConfig } from './config';
import { createDatabaseClient } from './db/client';
import type { Database } from './db/client';
import { createDatabaseHealthCheck } from './db/health';
import type { DatabaseHealth } from './db/health';
import { createDictionaryModule } from './modules/dictionary/index';
import type { DictionaryModule } from './modules/dictionary/index';
import { createIdentityModule } from './modules/identity';
import type { IdentityModule } from './modules/identity';
import { createLlmModule } from './modules/llm/index';
import type { LlmModule } from './modules/llm/index';
import { createReviewModule } from './modules/review/index';
import type { ReviewModule } from './modules/review/index';
import { createCardContentReader, createVocabularyModule } from './modules/vocabulary/index';
import type { VocabularyModule } from './modules/vocabulary/index';
import { systemClock } from './shared/clock';
import type { Clock } from './shared/clock';
import { assertTemporalAvailable } from './shared/local-day';

// Composition root (ARCHITECTURE.md section 2, principle 4). Wires adapters to
// use cases from a plain config object. Nitro builds it once per process; a
// future standalone backend would build the same container.
export type Container = Readonly<{
  config: AppConfig;
  db: Database;
  auth: Auth;
  identity: IdentityModule;
  llm: LlmModule;
  dictionary: DictionaryModule;
  review: ReviewModule;
  vocabulary: VocabularyModule;
  clock: Clock;
  checkDatabaseHealth: () => Promise<DatabaseHealth>;
  dispose: () => Promise<void>;
}>;

export function createContainer(config: AppConfig): Container {
  // Local-day logic needs native Temporal (D-59); fail at startup, not on the first review.
  assertTemporalAvailable();
  const database = createDatabaseClient(config.database);
  const identity = createIdentityModule(database.db);
  const auth = createAuth({ db: database.db, config, identity });
  const clock = systemClock;
  const llm = createLlmModule({ db: database.db, config: config.llm, clock });
  const dictionary = createDictionaryModule({ db: database.db, llm });
  const review = createReviewModule({ db: database.db, clock, settings: identity.getSettings, content: createCardContentReader(database.db) });
  const vocabulary = createVocabularyModule({ db: database.db, dictionary, cards: review.cards, history: review.listItemReviews, clock });

  return {
    config,
    db: database.db,
    auth,
    identity,
    llm,
    dictionary,
    review,
    vocabulary,
    clock,
    checkDatabaseHealth: createDatabaseHealthCheck(database.db),
    dispose: database.close,
  };
}
