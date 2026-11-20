import { describe, expect, it } from 'vitest';
import { canonicalJson, CanonicalJsonError } from './canonical-json';

describe('canonicalJson', () => {
  it('sorts object keys recursively and preserves array order', () => {
    const a = { z: 1, a: { y: [3, 1, 2], b: { d: true, c: null } } };
    const b = { a: { b: { c: null, d: true }, y: [3, 1, 2] }, z: 1 };
    expect(canonicalJson(a)).toBe('{"a":{"b":{"c":null,"d":true},"y":[3,1,2]},"z":1}');
    expect(canonicalJson(b)).toBe(canonicalJson(a));
    expect(canonicalJson([{ b: 1, a: 2 }, [2, 1]])).toBe('[{"a":2,"b":1},[2,1]]');
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
  });

  it('is valid standard JSON that round-trips to an equal value', () => {
    const value = { lemma: 'żółw', nested: [{ k: 'x', n: -1.5e-7 }, null, false], empty: {}, list: [] };
    const text = canonicalJson(value);
    expect(JSON.parse(text)).toEqual(value);
    expect(canonicalJson(JSON.parse(text))).toBe(text);
  });

  it('serializes primitives exactly as JSON.stringify does', () => {
    for (const value of [null, true, false, 0, 42, -3.25, 1e21, 5e-324, '', 'tekst "w" cudzysłowie\n\t\\', 'żółw', '\u0000', 'emoji 🙂', '\uD800']) {
      expect(canonicalJson(value)).toBe(JSON.stringify(value));
    }
    expect(canonicalJson(-0)).toBe('0');
  });

  it('sorts keys by UTF-16 code units (RFC 8785 order), not by locale', () => {
    expect(canonicalJson({ b: 1, B: 2, a: 3, ą: 4, 10: 5, 9: 6 })).toBe('{"10":5,"9":6,"B":2,"a":3,"b":1,"ą":4}');
  });

  it('omits object properties whose value is undefined, as JSON.stringify does', () => {
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}');
    expect(canonicalJson({ a: undefined })).toBe(canonicalJson({}));
  });

  it('accepts null-prototype objects and repeated (non-circular) references', () => {
    const bare = Object.assign(Object.create(null) as Record<string, unknown>, { b: 2, a: 1 });
    expect(canonicalJson(bare)).toBe('{"a":1,"b":2}');
    const shared = { x: 1 };
    expect(canonicalJson({ p: shared, q: [shared, shared] })).toBe('{"p":{"x":1},"q":[{"x":1},{"x":1}]}');
  });

  it('does not normalize Unicode (callers pass normalized text)', () => {
    expect(canonicalJson('ó')).not.toBe(canonicalJson('ó'));
  });

  it('rejects undefined at the top level and inside arrays', () => {
    expect(() => canonicalJson(undefined)).toThrow(CanonicalJsonError);
    expect(() => canonicalJson([1, undefined])).toThrow('undefined at $[1]');
  });

  it('rejects non-finite numbers instead of turning them into null', () => {
    expect(() => canonicalJson(Number.NaN)).toThrow(CanonicalJsonError);
    expect(() => canonicalJson({ a: Number.POSITIVE_INFINITY })).toThrow('Non-finite number at $.a');
    expect(() => canonicalJson([Number.NEGATIVE_INFINITY])).toThrow(CanonicalJsonError);
  });

  it('rejects Dates and other non-plain objects instead of calling toJSON', () => {
    expect(() => canonicalJson({ at: new Date('2026-11-20T00:00:00Z') })).toThrow('Unsupported Date at $.at');
    expect(() => canonicalJson(new Map([['a', 1]]))).toThrow('Unsupported Map at $');
    expect(() => canonicalJson(new Set([1]))).toThrow(CanonicalJsonError);
    class Point {
      x = 1;
    }
    expect(() => canonicalJson([new Point()])).toThrow('Unsupported Point at $[0]');
    expect(() => canonicalJson(new Uint8Array(2))).toThrow(CanonicalJsonError);
    expect(() => canonicalJson({ toJSON: () => 'x' })).toThrow('Unsupported function at $.toJSON');
  });

  it('rejects bigint, symbols, and functions', () => {
    expect(() => canonicalJson(1n)).toThrow('Unsupported bigint at $');
    expect(() => canonicalJson({ s: Symbol('x') })).toThrow(CanonicalJsonError);
    expect(() => canonicalJson([() => 1])).toThrow(CanonicalJsonError);
  });

  it('rejects circular references', () => {
    const loop: Record<string, unknown> = { a: 1 };
    loop.self = loop;
    expect(() => canonicalJson(loop)).toThrow('Circular reference at $.self');
    const list: unknown[] = [];
    list.push(list);
    expect(() => canonicalJson(list)).toThrow(CanonicalJsonError);
  });
});
