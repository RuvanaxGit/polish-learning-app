import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createDatabaseClient } from '../../server/core/db/client';
import { localDayStart } from '../../server/core/shared/local-day';
import { requireTestDatabaseUrl } from '../support/test-database';

// D-59 computes local days in Node, and PostgreSQL never receives a zone name.
// This read-only check confirms that, for common zones, the PostgreSQL answer
// would have been the same, so moving the calculation changed no result.

const client = createDatabaseClient({ url: requireTestDatabaseUrl(), poolMax: 2 });

afterAll(async () => {
  await client.close();
});

const ZONES = [
  'Europe/Warsaw',
  'Europe/Kyiv',
  'Europe/London',
  'America/New_York',
  'America/Sao_Paulo',
  'America/Santiago',
  'Asia/Tokyo',
  'Asia/Kolkata',
  'Asia/Kathmandu',
  'Australia/Sydney',
  'UTC',
];

// 2026 DST changes in those zones (EU, US, Chile, Australia), and the turn of the year.
const DATES = ['2026-03-08', '2026-03-29', '2026-04-05', '2026-09-06', '2026-10-04', '2026-10-25', '2026-11-01', '2026-12-31'];
const STEP = 15 * 60_000;
const WINDOW = 30 * 3_600_000;

type Probe = { i: number; t: string; z: string };

async function postgresDayStarts(probes: readonly Probe[]): Promise<Map<number, number>> {
  const result = await client.db.execute<{ i: number; start_ms: string }>(sql`
    select r.i, (extract(epoch from (date_trunc('day', r.t::timestamptz at time zone r.z) at time zone r.z)) * 1000)::bigint as start_ms
    from jsonb_to_recordset(${JSON.stringify(probes)}::jsonb) as r(i int, t text, z text)
  `);
  return new Map(result.rows.map(row => [Number(row.i), Number(row.start_ms)]));
}

describe('localDayStart agrees with PostgreSQL', () => {
  it('for common zones, every 15 minutes around 2026 DST changes, and at each day boundary to the millisecond', async () => {
    const probes: Probe[] = [];
    const add = (t: number, z: string) => probes.push({ i: probes.length, t: new Date(t).toISOString(), z });
    for (const z of ZONES) {
      for (const date of DATES) {
        const middle = Date.parse(`${date}T12:00:00Z`);
        for (let t = middle - WINDOW; t <= middle + WINDOW; t += STEP) {
          add(t, z);
          // The start Node computes, and the millisecond before it.
          const start = localDayStart(new Date(t), z).getTime();
          add(start, z);
          add(start - 1, z);
        }
      }
    }

    const fromPostgres = await postgresDayStarts(probes);

    expect(fromPostgres.size).toBe(probes.length);
    const mismatches = probes
      .map(probe => ({ ...probe, node: localDayStart(new Date(probe.t), probe.z).toISOString(), postgres: new Date(fromPostgres.get(probe.i) ?? Number.NaN).toISOString() }))
      .filter(row => row.node !== row.postgres);
    expect(mismatches).toEqual([]);
  });
});
