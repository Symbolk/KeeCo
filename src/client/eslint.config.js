import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import { structuredFeedback, contentLoading } from './feedback-lint.mjs';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      '**/node_modules/**',
      '**/.docusaurus/**',
      '**/.worktree/**',
      '**/.worktrees/**'
    ]
  },
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    ignores: ['**/components/basic/QRCode.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'antd',
              importNames: ['Button', 'QRCode'],
              message: 'Use the shared component from @keeco/components/basic.'
            }
          ],
          patterns: [
            {
              group: ['antd/*/button', 'antd/*/button/**'],
              message: 'Use Button from @keeco/components/basic.'
            },
            {
              group: ['antd/*/qr-code', 'antd/*/qr-code/**', '@rc-component/qrcode'],
              message: 'Use QRCode from @keeco/components/basic for the shared KeeCo QR standard.'
            }
          ]
        }
      ]
    }
  },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.tsx'],
    ignores: [
      '**/components/basic/ContentState.tsx',
      '**/components/basic/StatusNotice.tsx',
      '**/*.test.tsx'
    ],
    plugins: {
      keeco: {
        rules: { 'structured-feedback': structuredFeedback, 'content-loading': contentLoading }
      }
    },
    rules: { 'keeco/structured-feedback': 'error', 'keeco/content-loading': 'error' }
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: {
      ecmaVersion: 2023,
      globals: {
        ...globals.node
      }
    },
    rules: {
      '@typescript-eslint/no-require-imports': 'off'
    }
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node
      }
    }
  },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2023,
      globals: {
        ...globals.browser,
        ...globals.node
      }
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
      // Same convention the root config documents: `_`-prefixed bindings and
      // rest-sibling omission (destructuring expressly to drop keys before a
      // spread) are deliberate; client code relies on them too.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          ignoreRestSiblings: true
        }
      ]
    }
  }
);
