import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Pool } from 'pg';

// Runs the blocks of docs/operations.sql exactly as written: blocks are parsed
// from their `-- @block` markers, and psql variables (:'name') become bound
// parameters. Only for the *_test database (callers connect with
// requireTestDatabaseUrl).

export type OperationsBlock = Readonly<{ name: string; statements: readonly string[] }>;

export function parseOperationsSql(text: string = readFileSync(resolve(import.meta.dirname, '../../docs/operations.sql'), 'utf8')): OperationsBlock[] {
  const blocks: { name: string; lines: string[] }[] = [];
  let current: { name: string; lines: string[] } | null = null;
  for (const line of text.split(/\r?\n/u)) {
    const marker = /^-- @block (\S+)$/u.exec(line);
    if (marker?.[1]) {
      current = { name: marker[1], lines: [] };
      blocks.push(current);
    }
    else if (/^-- =+$/u.test(line)) {
      current = null;
    }
    else if (current && !line.startsWith('--')) {
      current.lines.push(line);
    }
  }
  return blocks.map(block => ({
    name: block.name,
    statements: block.lines.join('\n').split(/;\s*(?:\n|$)/u).map(statement => statement.trim()).filter(statement => statement !== ''),
  }));
}

export function createOperationsRunner(pool: Pool) {
  const blocks = new Map(parseOperationsSql().map(block => [block.name, block]));
  const executed = new Set<string>();

  /** Runs one block on one connection (so BEGIN/COMMIT apply); returns the rows of its last data statement. */
  async function run(name: string, variables: Readonly<Record<string, string>> = {}): Promise<Record<string, unknown>[]> {
    const block = blocks.get(name);
    if (!block) {
      throw new Error(`no block ${name} in docs/operations.sql`);
    }
    executed.add(name);
    const connection = await pool.connect();
    let rows: Record<string, unknown>[] = [];
    try {
      for (const statement of block.statements) {
        const names: string[] = [];
        const text = statement.replace(/:'(\w+)'/gu, (_match, variable: string) => {
          if (!(variable in variables)) {
            throw new Error(`block ${name} needs :'${variable}'`);
          }
          if (!names.includes(variable)) {
            names.push(variable);
          }
          return `$${names.indexOf(variable) + 1}`;
        });
        const result = await connection.query(text, names.map(variable => variables[variable]));
        if (!/^(BEGIN|COMMIT)$/u.test(statement)) {
          rows = result.rows as Record<string, unknown>[];
        }
      }
    }
    catch (error) {
      await connection.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
    finally {
      connection.release();
    }
    return rows;
  }

  return { blocks, executed, run };
}
