import type { Database } from '../../../db/client';
import type { CardLifecycle } from '../../review/index';
import type { UnitOfWork } from '../application/ports';
import { createDrizzleItemStore } from './drizzle-item-store';

/** One READ COMMITTED transaction shared by the item store and review's card functions (D-57). */
export function createDrizzleUnitOfWork(db: Database, cards: CardLifecycle): UnitOfWork {
  return {
    run: work => db.transaction(tx => work({
      items: createDrizzleItemStore(tx),
      cards: {
        create: input => cards.create(tx, input),
        suspend: input => cards.suspend(tx, input),
        resume: input => cards.resume(tx, input),
      },
    }), { isolationLevel: 'read committed' }),
  };
}
