import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      'public/**',
      '.local/**',
      // Generated mobile-auth preview bundle (the source workspace is linted separately).
      'runtime/mobile-auth-build/**',
      // The client workspace and docs site lint with their own pinned toolchain.
      'src/client/**',
      'docs/site/**',
      // Restored Docusaurus sources retain their JSX/CommonJS build toolchain.
      'src/documentation/**',
      // Hand-written browser UX prototypes: no build step, browser globals.
      'docs/ux/**',
      // Same prototype category (desktop-layout design proof): a standalone
      // JSDOM smoke script beside its index.html, never production code.
      'docs/design/unified-application-system/**',
      // Research notes material (docs/research): captured probe/replay scripts
      // for external-system study — reference artifacts, never product code.
      'docs/research/**'
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{js,mjs,ts,tsx}'],
    languageOptions: { globals: { console: 'readonly', process: 'readonly', URL: 'readonly' } },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        // `_`-prefixed bindings and rest-sibling omission (destructuring
        // expressly to drop keys before a spread) are deliberate; both the
        // runtime and the tests rely on them.
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          ignoreRestSiblings: true
        }
      ]
    }
  },
  {
    files: ['scripts/maintenance/documentation-host.mjs'],
    languageOptions: { globals: { fetch: 'readonly', AbortSignal: 'readonly' } }
  },
  {
    // US14 operator scripts (scripts/us14): plain Node 24 scripts driving the
    // live drill over HTTP — fetch/AbortController/TextDecoder and the
    // timers are real Node runtime globals there, declared for no-undef.
    files: ['scripts/us14/**/*.mjs'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
        URL: 'readonly',
        fetch: 'readonly',
        AbortController: 'readonly',
        TextDecoder: 'readonly',
        structuredClone: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly'
      }
    }
  },
  {
    // Vendored Cordis kernel packages (P01–P05): adopted upstream source kept
    // verbatim for attribution (see runtime/ADOPTION-MAP.md) and already built
    // under relaxed tsconfig strictness. Upstream idioms (`any`, namespaces,
    // `this` aliases, empty interfaces, empty catch blocks, constant loop
    // conditions, upstream inline rule references) stay as adopted; these
    // trees are not rewritten to satisfy style rules they were never written
    // under. The import-graph boundary guard (scripts/check-boundaries.mjs)
    // still runs over them.
    files: [
      'packages/cordis/**',
      'packages/cosmokit/**',
      'packages/schemastery/**',
      'packages/cordis-plugin-loader/**',
      'packages/cordis-plugin-include/**'
    ],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-namespace': 'off',
      '@typescript-eslint/no-this-alias': 'off',
      '@typescript-eslint/no-empty-object-type': 'off',
      '@typescript-eslint/no-unsafe-function-type': 'off',
      '@typescript-eslint/no-unsafe-declaration-merging': 'off',
      '@typescript-eslint/member-delimiter-style': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      'no-empty': 'off',
      'no-constant-condition': 'off',
      'no-useless-assignment': 'off',
      'preserve-caught-error': 'off'
    }
  }
);
