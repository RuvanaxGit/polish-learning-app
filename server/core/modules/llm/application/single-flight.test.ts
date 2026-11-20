import { describe, expect, it } from 'vitest';
import { createSingleFlight } from './single-flight';

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('createSingleFlight', () => {
  it('runs once for concurrent callers with the same key; the rest follow', async () => {
    const flights = createSingleFlight<string>();
    const gate = deferred<string>();
    let runs = 0;
    const run = () => {
      runs += 1;
      return gate.promise;
    };
    const calls = Array.from({ length: 20 }, () => flights.join('user-1|key', run));
    expect(flights.size()).toBe(1);
    gate.resolve('done');
    const results = await Promise.all(calls);
    expect(runs).toBe(1);
    expect(results.filter(result => result.role === 'leader')).toHaveLength(1);
    expect(results.every(result => result.outcome === 'done')).toBe(true);
    expect(flights.size()).toBe(0);
  });

  it('keeps different keys (e.g. different users) independent', async () => {
    const flights = createSingleFlight<number>();
    let runs = 0;
    await Promise.all(['user-1|k', 'user-2|k', 'user-3|k'].map(key => flights.join(key, async () => ++runs)));
    expect(runs).toBe(3);
  });

  it('starts a fresh execution after the previous one finished (no stale outcome)', async () => {
    const flights = createSingleFlight<number>();
    let runs = 0;
    expect((await flights.join('k', async () => ++runs)).outcome).toBe(1);
    expect((await flights.join('k', async () => ++runs)).outcome).toBe(2);
  });

  it('removes the entry even if a run rejects (defensive; runs should not reject)', async () => {
    const flights = createSingleFlight<number>();
    await expect(flights.join('k', () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(flights.size()).toBe(0);
  });
});
