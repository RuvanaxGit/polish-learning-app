// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs';

// Architecture boundaries from AGENTS.md section 3, enforced with built-in rules only.
// ESLint replaces (does not merge) a rule's options when several config objects
// match a file, so each file group below gets its complete option set.

const frameworkPaths = ['h3', 'nitropack', 'nuxt', '#imports', '#app', '#shared', 'vue'].map(name => ({
  name,
  message: 'server/core must stay framework-independent (ARCHITECTURE.md section 2).',
}));
const frameworkPatterns = [
  {
    group: ['h3/*', 'nitropack/*', 'nuxt/*', '#imports/*', '#app/*', '#shared/*', 'vue/*', '@nuxt/*', '~/*', '~~/*', '@/*', '@@/*'],
    message: 'server/core must stay framework-independent. Reach shared/contracts with a relative import.',
  },
  {
    // Relative escapes from server/core into the Nitro layer or the Vue app.
    regex: '^(\\.\\./)+(app|api|middleware|utils|routes|plugins)(/|$)',
    message: 'server/core must not import from app/ or server/api|middleware|utils|routes|plugins.',
  },
];

const dbPaths = ['drizzle-orm', 'pg'].map(name => ({
  name,
  message: 'Only server/core/db and */infrastructure may import drizzle-orm or pg.',
}));
const dbPatterns = [{ group: ['drizzle-orm/*'], message: 'Only server/core/db and */infrastructure may import drizzle-orm.' }];

const openaiPaths = [{ name: 'openai', message: 'Only server/core/modules/llm/infrastructure may import the openai SDK.' }];
const openaiPatterns = [{ group: ['openai/*'], message: 'Only server/core/modules/llm/infrastructure may import the openai SDK.' }];

// The scheduling library stays behind the review module's Scheduler port (D-52).
// Restricted everywhere by default; only review/infrastructure opts out.
const fsrsPaths = [{ name: 'ts-fsrs', message: 'Only server/core/modules/review/infrastructure may import ts-fsrs (Scheduler port).' }];
const fsrsPatterns = [{ group: ['ts-fsrs/*', '@open-spaced-repetition/*'], message: 'Only server/core/modules/review/infrastructure may import ts-fsrs (Scheduler port).' }];

const crossModulePatterns = [
  {
    regex: '(^|/)modules/[^/]+/(domain|application|infrastructure)(/|$)',
    message: 'Import another module only through its index.ts.',
  },
];
// From inside server/core/modules/<a>/<layer>/..., a path like ../../<b>/domain reaches into another module.
const insideModulePatterns = [
  {
    regex: '^(\\.\\./){2,}[\\w-]+/(domain|application|infrastructure)(/|$)',
    message: 'Import another module only through its index.ts.',
  },
];

// Vocabulary reads review's tables in one documented, select-only file (D-57 item 6).
const vocabularyCardsFile = 'server/core/modules/vocabulary/infrastructure/card-read-queries.ts';
const reviewTablePatterns = [
  {
    regex: '(^|/)db/schema/review$',
    message: `Vocabulary reads review's tables only in ${vocabularyCardsFile} (D-57).`,
  },
  {
    regex: '(^|/)db/schema(/index)?$',
    importNames: ['cards', 'reviewLogs'],
    message: `Vocabulary reads review's tables only in ${vocabularyCardsFile} (D-57).`,
  },
];

/**
 * @param {{ framework?: boolean, db?: boolean, openai?: boolean, insideModule?: boolean, allowFsrs?: boolean, noReviewTables?: boolean }} restrict
 * @returns {import('eslint').Linter.RuleEntry}
 */
function restrictedImports(restrict) {
  return ['error', {
    paths: [
      ...(restrict.framework ? frameworkPaths : []),
      ...(restrict.db ? dbPaths : []),
      ...(restrict.openai ? openaiPaths : []),
      ...(restrict.allowFsrs ? [] : fsrsPaths),
    ],
    patterns: [
      ...(restrict.framework ? frameworkPatterns : []),
      ...(restrict.db ? dbPatterns : []),
      ...(restrict.openai ? openaiPatterns : []),
      ...(restrict.allowFsrs ? [] : fsrsPatterns),
      ...crossModulePatterns,
      ...(restrict.insideModule ? insideModulePatterns : []),
      ...(restrict.noReviewTables ? reviewTablePatterns : []),
    ],
  }];
}

const noDefaultExport = {
  selector: 'ExportDefaultDeclaration',
  message: 'Use named exports (AGENTS.md section 3).',
};
// Temporal.Now is a second wall clock (D-59): blocked in all server/core and shared code.
const noTemporalNow = {
  selector: 'MemberExpression[object.name=\'Temporal\'][property.name=\'Now\']',
  message: 'Use the injected Clock port, not Temporal.Now.',
};
const noWallClock = [
  { selector: 'NewExpression[callee.name=\'Date\'][arguments.length=0]', message: 'Use the injected Clock port.' },
  { selector: 'CallExpression[callee.object.name=\'Date\'][callee.property.name=\'now\']', message: 'Use the injected Clock port.' },
  noTemporalNow,
];

const testFiles = ['**/*.test.ts', '**/*.spec.ts', 'tests/**'];

export default withNuxt(
  {
    ignores: ['drizzle/**', 'playwright-report/**', 'test-results/**'],
  },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-ignore': true, 'ts-nocheck': true, 'ts-expect-error': true }],
      'vue/no-v-html': 'error',
      'vue/block-order': ['error', { order: ['template', 'script', 'style'] }],
      // Braces on every control statement, body on the next line. The stylistic
      // preset hardcodes brace-style allowSingleLine: true and does not enable curly.
      'curly': ['error', 'all'],
      '@stylistic/brace-style': ['error', 'stroustrup', { allowSingleLine: false }],
      'no-restricted-imports': restrictedImports({ db: true, openai: true }),
    },
  },
  {
    files: ['server/core/**/*.ts', 'shared/**/*.ts'],
    rules: {
      'no-restricted-syntax': ['error', noDefaultExport, noTemporalNow],
    },
  },
  {
    files: ['server/core/modules/*/domain/**/*.ts', 'server/core/modules/*/application/**/*.ts'],
    rules: {
      'no-restricted-syntax': ['error', noDefaultExport, ...noWallClock],
    },
  },
  {
    files: ['server/core/**/*.ts'],
    rules: { 'no-restricted-imports': restrictedImports({ framework: true, db: true, openai: true }) },
  },
  {
    files: ['server/core/modules/**/*.ts'],
    rules: { 'no-restricted-imports': restrictedImports({ framework: true, db: true, openai: true, insideModule: true }) },
  },
  {
    files: ['server/core/db/**/*.ts'],
    rules: { 'no-restricted-imports': restrictedImports({ framework: true, openai: true }) },
  },
  {
    files: ['server/core/modules/*/infrastructure/**/*.ts'],
    rules: { 'no-restricted-imports': restrictedImports({ framework: true, openai: true, insideModule: true }) },
  },
  {
    files: ['server/core/modules/llm/infrastructure/**/*.ts'],
    rules: { 'no-restricted-imports': restrictedImports({ framework: true, insideModule: true }) },
  },
  {
    files: ['server/core/modules/review/infrastructure/**/*.ts'],
    rules: { 'no-restricted-imports': restrictedImports({ framework: true, openai: true, insideModule: true, allowFsrs: true }) },
  },
  {
    files: ['server/core/modules/vocabulary/**/*.ts'],
    ignores: ['server/core/modules/vocabulary/infrastructure/**', '**/*.test.ts'],
    rules: { 'no-restricted-imports': restrictedImports({ framework: true, db: true, openai: true, insideModule: true, noReviewTables: true }) },
  },
  {
    files: ['server/core/modules/vocabulary/infrastructure/**/*.ts'],
    ignores: [vocabularyCardsFile, '**/*.test.ts'],
    rules: { 'no-restricted-imports': restrictedImports({ framework: true, openai: true, insideModule: true, noReviewTables: true }) },
  },
  {
    // Integration/E2E tests and tooling may talk to the database directly
    // (migrations, fixtures). Colocated unit tests keep their folder's rules.
    files: ['tests/**', 'drizzle.config.ts', 'vitest.config.ts', 'playwright.config.ts'],
    rules: { 'no-restricted-imports': restrictedImports({ openai: true }) },
  },
  {
    files: testFiles,
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-ignore': true, 'ts-nocheck': true, 'ts-expect-error': 'allow-with-description' }],
    },
  },
);
