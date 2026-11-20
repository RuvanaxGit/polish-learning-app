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
import { systemClock } from './shared/clock';
import type { Clock } from './shared/clock';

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
  clock: Clock;
  checkDatabaseHealth: () => Promise<DatabaseHealth>;
  dispose: () => Promise<void>;
}>;

export function createContainer(config: AppConfig): Container {
  const database = createDatabaseClient(config.database);
  const identity = createIdentityModule(database.db);
  const auth = createAuth({ db: database.db, config, identity });
  const clock = systemClock;
  const llm = createLlmModule({ db: database.db, config: config.llm, clock });
  const dictionary = createDictionaryModule({ db: database.db, llm });

  return {
    config,
    db: database.db,
    auth,
    identity,
    llm,
    dictionary,
    clock,
    checkDatabaseHealth: createDatabaseHealthCheck(database.db),
    dispose: database.close,
  };
}
