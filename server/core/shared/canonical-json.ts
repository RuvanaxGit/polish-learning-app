/**
 * Deterministic JSON for cache keys (ARCHITECTURE 9.3): the same logical value
 * always produces the same string. Output is plain standard JSON (RFC 8259),
 * produced with JSON.stringify for every primitive; only the key order is
 * changed.
 *
 * Rules:
 * - Object keys are sorted recursively by UTF-16 code units (the default
 *   string sort, the same order as RFC 8785). Array order is preserved.
 * - null, booleans, strings, and finite numbers serialize exactly as
 *   JSON.stringify does (so -0 becomes 0, 1e21 stays 1e+21).
 * - An object property whose value is `undefined` is omitted, as in
 *   JSON.stringify: `{ a: undefined }` and `{}` are the same key.
 * - Rejected with CanonicalJsonError instead of being converted silently:
 *   `undefined` at the top level or inside an array, NaN and ±Infinity, bigint,
 *   symbols, functions, Dates (convert explicitly, e.g. toISOString()), class
 *   instances, Maps, Sets, and other non-plain objects, and circular references.
 *
 * Strings are not Unicode-normalized here: callers pass already-normalized
 * text (server/core/shared/text.ts), so "ó" (NFC) and "ó" (NFD) stay different.
 */
export class CanonicalJsonError extends Error {
  override readonly name = 'CanonicalJsonError';
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

function describe(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (typeof value !== 'object') {
    return typeof value;
  }
  const constructorName = (Object.getPrototypeOf(value) as { constructor?: { name?: string } } | null)?.constructor?.name;
  return constructorName ?? 'object';
}

function serialize(value: unknown, path: string, ancestors: Set<object>): string {
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return JSON.stringify(value);
    case 'number':
      if (!Number.isFinite(value)) {
        throw new CanonicalJsonError(`Non-finite number at ${path}`);
      }
      return JSON.stringify(value);
    case 'object': {
      if (value === null) {
        return 'null';
      }
      if (ancestors.has(value)) {
        throw new CanonicalJsonError(`Circular reference at ${path}`);
      }
      ancestors.add(value);
      try {
        if (Array.isArray(value)) {
          return `[${value.map((element: unknown, index) => {
            if (element === undefined) {
              throw new CanonicalJsonError(`undefined at ${path}[${index}]`);
            }
            return serialize(element, `${path}[${index}]`, ancestors);
          }).join(',')}]`;
        }
        if (!isPlainObject(value)) {
          throw new CanonicalJsonError(`Unsupported ${describe(value)} at ${path}`);
        }
        const members = Object.keys(value)
          .sort()
          .filter(key => value[key] !== undefined)
          .map(key => `${JSON.stringify(key)}:${serialize(value[key], `${path}.${key}`, ancestors)}`);
        return `{${members.join(',')}}`;
      }
      finally {
        ancestors.delete(value);
      }
    }
    default:
      throw new CanonicalJsonError(`Unsupported ${describe(value)} at ${path}`);
  }
}

/** Serializes a JSON-compatible value with recursively sorted object keys. */
export function canonicalJson(value: unknown): string {
  if (value === undefined) {
    throw new CanonicalJsonError('undefined at $');
  }
  return serialize(value, '$', new Set());
}
